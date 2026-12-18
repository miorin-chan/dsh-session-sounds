import { existsSync } from 'node:fs'
import {
  DEFAULTS, MAX_BYTES, SCENES, SYSTEM_SOUNDS, clips, isScene, soundId,
  type Scene, type Sound, type SoundSettings,
} from '../lib/sounds.js'
import { SoundError, forgetClip, importClip, soundPath } from './audio.js'

interface Options {
  directory: string
  read(scene: Scene): Sound
  save(scene: Scene, sound: Sound): Promise<void>
  play(path: string, signal: AbortSignal): Promise<boolean>
}

export function createSettings({ directory, read, save, play }: Options) {
  const systems = SYSTEM_SOUNDS.filter(sound => existsSync(soundPath(directory, sound)!))
  const assigned = () => ({
    completed: read('completed'), question: read('question'), review: read('review'), approval: read('approval'),
  })
  function available(sound: Sound): boolean {
    return typeof sound === 'object' ? !!soundPath(directory, sound) : sound === 'mute' || systems.includes(sound)
  }
  function snapshot(): SoundSettings {
    const selected = assigned()
    return { selected, systems, missing: SCENES.filter(scene => !available(selected[scene])) }
  }

  // Keep the previous clip live until persistence succeeds. An import that loses a
  // race with disposal or fails to save must not strand its new file either.
  let saving = false
  async function change(scene: Scene, select: () => Sound | Promise<Sound>, signal: AbortSignal) {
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
    if (input.action === 'list') return snapshot()
    if (!('scene' in input) || !isScene(input.scene)) throw new SoundError('saveFailed')
    const scene = input.scene
    if (input.action === 'preview') {
      const path = soundPath(directory, read(scene))
      if (!path) throw new SoundError('missing')
      if (!await play(path, signal)) throw new SoundError('playFailed')
      return snapshot()
    }
    if (input.action === 'set' && 'sound' in input) {
      const id = input.sound === 'default' ? DEFAULTS[scene] : input.sound
      const options: Sound[] = ['mute', ...systems, ...clips(assigned())]
      const choice = options.find(sound => soundId(sound) === id)
      if (choice === undefined || !available(choice)) throw new SoundError('missing')
      return change(scene, () => choice, signal)
    }
    throw new SoundError('saveFailed')
  }

  function upload(scene: Scene, name: string, bytes: Buffer, signal: AbortSignal) {
    return change(scene, () => importClip(directory, name, bytes, signal), signal)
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
    if (!settings) throw new SoundError('unsupported')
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
    const code = error instanceof SoundError ? error.code : 'saveFailed'
    return Response.json({ error: code }, { headers, status: code === 'tooLarge' ? 413 : 400 })
  }
}
