import {
  MAX_BYTES, SCENES, clips, isScene, soundId,
  type Scene, type Sound, type SoundSettings,
} from '../lib/sounds.js'
import { SoundError, forgetClip, importClip, soundPath } from './audio.js'
import type { DesktopAudio } from './system.js'

interface Options {
  directory: string
  audio: DesktopAudio
  read(scene: Scene): Sound
  pathFor(scene: Scene): string | undefined
  save(scene: Scene, sound: Sound | undefined): Promise<void>
  play(path: string, signal: AbortSignal): Promise<boolean>
}

export function createSettings({ directory, audio, read, pathFor, save, play }: Options) {
  const wavOnly = audio.platform !== 'darwin'
  const assigned = () => ({
    completed: read('completed'), subagent: read('subagent'), question: read('question'),
    review: read('review'), approval: read('approval'),
  })
  function available(sound: Sound): boolean {
    return sound === 'mute' || !!soundPath(directory, audio, sound)
  }
  function snapshot(): SoundSettings {
    const selected = assigned()
    const fallback = SCENES.filter(scene => selected[scene] !== audio.resolve(scene, selected[scene]))
    const { systems, defaults } = audio
    for (const scene of fallback) selected[scene] = defaults[scene]
    return { selected, systems, defaults, wavOnly, fallback, missing: SCENES.filter(scene => !available(selected[scene])) }
  }

  // Keep the previous clip live until persistence succeeds. An import that loses a
  // race with disposal or fails to save must not strand its new file either.
  let saving = false
  async function change(scene: Scene, select: () => Sound | undefined | Promise<Sound>, signal: AbortSignal) {
    if (saving) throw new SoundError('saveFailed')
    saving = true
    const previous = read(scene)
    let next: Sound | undefined
    try {
      next = await select()
      signal.throwIfAborted()
      await save(scene, next)
    } finally {
      const kept = clips(assigned())
      for (const sound of [previous, next]) {
        if (typeof sound === 'object' && !kept.some(file => file.id === sound.id)) await forgetClip(directory, sound)
      }
      saving = false
    }
    return snapshot()
  }

  async function execute(input: unknown, signal: AbortSignal): Promise<SoundSettings> {
    signal.throwIfAborted()
    if (typeof input !== 'object' || input === null || !('action' in input)) throw new SoundError('saveFailed')
    if (input.action === 'list') {
      audio.refresh()
      return snapshot()
    }
    if (!('scene' in input) || !isScene(input.scene)) throw new SoundError('saveFailed')
    const scene = input.scene
    if (input.action === 'preview') {
      const path = pathFor(scene)
      if (!path) throw new SoundError('missing')
      if (!await play(path, signal)) throw new SoundError('playFailed')
      return snapshot()
    }
    if (input.action === 'set' && 'sound' in input) {
      if (input.sound === 'default') return change(scene, () => undefined, signal)
      audio.refresh()
      const options: Sound[] = ['mute', ...audio.systems, ...clips(assigned())]
      const choice = options.find(sound => soundId(sound) === input.sound)
      if (choice === undefined || !available(choice)) throw new SoundError('missing')
      return change(scene, () => choice, signal)
    }
    throw new SoundError('saveFailed')
  }

  function upload(scene: Scene, name: string, bytes: Buffer, signal: AbortSignal) {
    return change(scene, () => importClip(directory, name, bytes, signal, wavOnly), signal)
  }
  return { execute, upload }
}

/** Bound streamed requests even when the carrier omits Content-Length. */
async function readBytes(request: Request, limit: number): Promise<Buffer> {
  const reader = request.body?.getReader()
  if (!reader) throw new SoundError('invalidAudio')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    if (Number(request.headers.get('content-length')) > limit) throw new SoundError('tooLarge')
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return Buffer.concat(chunks, size)
      size += value.length
      if (size > limit) throw new SoundError('tooLarge')
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export type Settings = ReturnType<typeof createSettings>

export async function respond(request: Request, settings: Settings | undefined, lifetime: AbortSignal): Promise<Response> {
  const headers = { 'Cache-Control': 'no-store' }
  const signal = AbortSignal.any([request.signal, lifetime])
  try {
    request.signal.throwIfAborted()
    if (!settings) {
      const desktop = process.versions.electron && ['win32', 'linux'].includes(process.platform)
      throw new SoundError(desktop ? 'noPlayer' : 'unsupported')
    }
    const type = request.headers.get('content-type')?.split(';')[0]
    if (request.method === 'POST' && type === 'application/octet-stream') {
      const scene = request.headers.get('x-sound-scene')
      if (!isScene(scene)) throw new SoundError('saveFailed')
      const name = decodeURIComponent(request.headers.get('x-sound-name') ?? '')
      const bytes = await readBytes(request, MAX_BYTES)
      return Response.json(await settings.upload(scene, name, bytes, signal), { headers })
    }
    let input: unknown = { action: 'list' }
    if (request.method !== 'GET') {
      if (request.method !== 'POST' || type !== 'application/json') throw new SoundError('saveFailed')
      input = JSON.parse((await readBytes(request, 4096)).toString('utf8'))
    }
    return Response.json(await settings.execute(input, signal), { headers })
  } catch (error) {
    // A quick stop can disconnect the client while the command body is still being read.
    if (request.signal.aborted) return new Response(null, { status: 204, headers })
    const code = error instanceof SoundError ? error.code : 'saveFailed'
    return Response.json({ error: code }, { headers, status: code === 'tooLarge' ? 413 : 400 })
  }
}
