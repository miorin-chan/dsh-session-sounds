import childProcess from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import {
  CLIP_ID, FILE_NAME, MAX_BYTES, MAX_SECONDS, isClip,
  type Clip, type Sound, type SoundErrorCode,
} from '../lib/sounds.js'
import { playbackCommand, type DesktopAudio } from './system.js'

export class SoundError extends Error {
  constructor(readonly code: SoundErrorCode) { super(code) }
}

function isDirectory(directory: string): boolean {
  try { return lstatSync(directory).isDirectory() } catch { return false }
}

/** Only host-issued identifiers can name managed files. Original names are display text. */
export function soundPath(directory: string, audio: DesktopAudio, sound: Sound): string | undefined {
  if (typeof sound === 'string') return audio.file(sound)
  if (!isClip(sound) || !isDirectory(directory)) return undefined
  const path = join(directory, `${sound.id}.wav`)
  try { return lstatSync(path).isFile() ? path : undefined } catch { return undefined }
}

export async function forgetClip(directory: string, clip: Clip): Promise<void> {
  if (CLIP_ID.test(clip.id) && isDirectory(directory)) {
    await unlink(join(directory, `${clip.id}.wav`)).catch(() => {})
  }
}

// Core Audio identifies the container independently of the user-supplied extension.
const formats: Record<string, string[]> = {
  '.mp3': ['MPG3'], '.m4a': ['m4af', 'mp4f'], '.wav': ['WAVE'], '.aiff': ['AIFF', 'AIFC'], '.aif': ['AIFF', 'AIFC'],
}

function checkAudio(xml: string, path: string) {
  const type = /<file_type>'([^']+)'<\/file_type>/.exec(xml)?.[1]
  const duration = Number(/<duration units="sec">([\d.]+)<\/duration>/.exec(xml)?.[1])
  if (!type || !formats[extname(path)]?.includes(type) || !(duration > 0)) throw new SoundError('invalidAudio')
  if (duration > MAX_SECONDS) throw new SoundError('tooLong')
}

/** Rebuild a plain PCM WAV from the sample data, discarding metadata and extra chunks. */
function pcmWav(bytes: Buffer) {
  const invalid = new SoundError('invalidAudio')
  if (bytes.toString('latin1', 0, 4) !== 'RIFF' || bytes.toString('latin1', 8, 12) !== 'WAVE'
    || bytes.readUInt32LE(4) !== bytes.length - 8) throw invalid
  let format: Buffer | undefined, samples: Buffer | undefined
  for (let offset = 12; offset < bytes.length;) {
    if (offset + 8 > bytes.length) throw invalid
    const tag = bytes.toString('latin1', offset, offset + 4)
    const size = bytes.readUInt32LE(offset + 4)
    const end = offset + 8 + size
    if (end > bytes.length) throw invalid
    if (tag === 'fmt ') {
      if (format || size < 16) throw invalid
      format = bytes.subarray(offset + 8, offset + 24)
    } else if (tag === 'data') {
      if (samples) throw invalid
      samples = bytes.subarray(offset + 8, end)
    }
    offset = end + (size % 2)
  }
  if (!format || !samples?.length || format.readUInt16LE(0) !== 1) throw invalid
  const channels = format.readUInt16LE(2), rate = format.readUInt32LE(4), bits = format.readUInt16LE(14)
  const frame = channels * bits / 8
  if (![1, 2].includes(channels) || ![8, 16].includes(bits) || rate < 8000 || rate > 192000
    || format.readUInt16LE(12) !== frame || format.readUInt32LE(8) !== rate * frame || samples.length % frame) throw invalid
  if (samples.length > MAX_SECONDS * rate * frame) throw new SoundError('tooLong')
  const wav = Buffer.alloc(44 + samples.length + samples.length % 2)
  wav.write('RIFF')
  wav.writeUInt32LE(wav.length - 8, 4)
  wav.write('WAVEfmt ', 8)
  wav.writeUInt32LE(16, 16)
  format.copy(wav, 20)
  wav.write('data', 36)
  wav.writeUInt32LE(samples.length, 40)
  samples.copy(wav, 44)
  return wav
}

async function convertMacAudio(source: string, wav: string, bytes: Buffer, signal: AbortSignal) {
  await writeFile(source, bytes, { flag: 'wx', mode: 0o600, signal })
  const run = promisify(childProcess.execFile)
  const options = { timeout: 5000, maxBuffer: 64 * 1024, signal }
  try {
    checkAudio((await run('/usr/bin/afinfo', ['-x', source], options)).stdout, source)
    await run('/usr/bin/afconvert', ['-f', 'WAVE', '-d', 'LEI16@44100', '-c', '2', source, wav], options)
    checkAudio((await run('/usr/bin/afinfo', ['-x', wav], options)).stdout, wav)
  } catch (error) {
    signal.throwIfAborted()
    throw error instanceof SoundError ? error : new SoundError('invalidAudio')
  }
}

/** Reject long inputs before decoding. Store only decoded, time-bounded PCM, never the supplied container. */
export async function importClip(directory: string, name: string, bytes: Buffer, signal: AbortSignal, wavOnly: boolean): Promise<Clip> {
  if (!FILE_NAME.test(name) || !bytes.length) throw new SoundError('invalidAudio')
  if (wavOnly && extname(name).toLowerCase() !== '.wav') throw new SoundError('invalidAudio')
  if (bytes.length > MAX_BYTES) throw new SoundError('tooLarge')
  signal.throwIfAborted()
  await mkdir(directory, { recursive: true, mode: 0o700 })
  if (!isDirectory(directory)) throw new SoundError('saveFailed')
  const staging = await mkdtemp(join(directory, '.import-'))
  try {
    const source = join(staging, 'input' + extname(name).toLowerCase())
    const wav = join(staging, 'clip.wav')
    if (wavOnly) await writeFile(wav, pcmWav(bytes), { flag: 'wx', mode: 0o600, signal })
    else await convertMacAudio(source, wav, bytes, signal)
    const id = createHash('sha256').update(bytes).digest('hex')
    await chmod(wav, 0o600)
    signal.throwIfAborted()
    await rename(wav, join(directory, `${id}.wav`))
    return { id, name }
  } finally {
    await rm(staging, { force: true, recursive: true }).catch(() => {})
  }
}

export function createPlayer(audio: DesktopAudio) {
  const active = new Map<string, AbortController>()
  let preview: AbortController | undefined
  let disposed = false
  let warned = false

  function play(path: string, request?: AbortSignal): Promise<boolean> {
    if (disposed || request?.aborted) return Promise.resolve(false)
    // The next preview can arrive before the previous request's disconnect.
    // Only automatic alerts coalesce. Explicit playback gets a fresh start.
    if (request) {
      preview?.abort()
      active.get(path)?.abort()
    } else if (active.has(path)) return Promise.resolve(false)

    const controller = new AbortController()
    const signal = request ? AbortSignal.any([request, controller.signal]) : controller.signal
    if (request) preview = controller
    active.set(path, controller)
    function release() {
      if (preview === controller) preview = undefined
      if (active.get(path) === controller) active.delete(path)
      signal.removeEventListener('abort', release)
    }
    signal.addEventListener('abort', release, { once: true })
    return new Promise<boolean>(resolve => {
      try {
        const { player, args, env } = playbackCommand(audio, path, !!request)
        childProcess.execFile(player, args, {
          // Allow for process and audio device startup even for a full-length clip.
          timeout: (MAX_SECONDS + 1) * 1000, signal, env, windowsHide: true,
        }, error => {
          release()
          if (error && !error.killed && !signal.aborted && !disposed && !warned) {
            warned = true
            console.warn('[dsh-session-sounds] Could not play the alert.', error.code)
          }
          resolve(!error || signal.aborted)
        })
      } catch {
        release()
        resolve(false)
      }
    })
  }

  function dispose() {
    disposed = true
    for (const controller of active.values()) controller.abort()
    active.clear()
  }

  return { play, dispose }
}
