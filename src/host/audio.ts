import childProcess from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, rename, rm, unlink, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'
import {
  CLIP_ID, FILE_NAME, MAX_BYTES, MAX_SECONDS, isSound,
  type Clip, type Sound, type SoundErrorCode,
} from '../lib/sounds.js'

export class SoundError extends Error {
  constructor(readonly code: SoundErrorCode) { super(code) }
}

function isDirectory(directory: string): boolean {
  try { return lstatSync(directory).isDirectory() } catch { return false }
}

/** Only host-issued identifiers can name managed files. Original names are display text. */
export function soundPath(directory: string, sound: Sound): string | undefined {
  if (!isSound(sound) || sound === 'mute') return undefined
  if (typeof sound === 'string') return `/System/Library/Sounds/${sound}.aiff`
  if (!isDirectory(directory)) return undefined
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

/** Reject long inputs before decoding. Store only decoded, time-bounded PCM, never the supplied container. */
export async function importClip(directory: string, name: string, bytes: Buffer, signal: AbortSignal): Promise<Clip> {
  if (!FILE_NAME.test(name) || !bytes.length) throw new SoundError('invalidAudio')
  if (bytes.length > MAX_BYTES) throw new SoundError('tooLarge')
  signal.throwIfAborted()
  await mkdir(directory, { recursive: true, mode: 0o700 })
  if (!isDirectory(directory)) throw new SoundError('saveFailed')
  const staging = await mkdtemp(join(directory, '.import-'))
  try {
    const source = join(staging, 'input' + extname(name).toLowerCase())
    const wav = join(staging, 'clip.wav')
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
    const id = createHash('sha256').update(bytes).digest('hex')
    await chmod(wav, 0o600)
    signal.throwIfAborted()
    await rename(wav, join(directory, `${id}.wav`))
    return { id, name }
  } finally {
    await rm(staging, { force: true, recursive: true }).catch(() => {})
  }
}

export function createPlayer() {
  const active = new Map<string, childProcess.ChildProcess>()
  let disposed = false
  let warned = false

  function play(path: string, signal?: AbortSignal): Promise<boolean> {
    if (disposed || signal?.aborted || active.has(path)) return Promise.resolve(false)
    return new Promise<boolean>(resolve => {
      try {
        const player = childProcess.execFile('/usr/bin/afplay', [path], {
          // Allow for process and audio device startup even for a full-length clip.
          timeout: (MAX_SECONDS + 1) * 1000, signal,
        }, error => {
          active.delete(path)
          if (error && !error.killed && !signal?.aborted && !disposed && !warned) {
            warned = true
            console.warn('[dsh-session-sounds] Could not play the alert.', error.code)
          }
          resolve(!error)
        })
        active.set(path, player)
      } catch { resolve(false) }
    })
  }

  function dispose() {
    disposed = true
    for (const player of active.values()) player.kill()
    active.clear()
  }

  return { play, dispose }
}
