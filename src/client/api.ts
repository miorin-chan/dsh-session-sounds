import {
  ENDPOINT, ERRORS, FILE_NAME, MAX_BYTES, SCENES, SYSTEM_NAME, isScene, isClip,
  type Scene, type SoundSettings,
} from '../lib/sounds.js'

export type Operation =
  | { action: 'list' }
  | { action: 'set'; scene: Scene; sound: string }
  | { action: 'preview'; scene: Scene }
  | { action: 'import'; scene: Scene; file: File }

function isSettings(data: unknown): data is SoundSettings {
  if (typeof data !== 'object' || !data || !('selected' in data) || !('defaults' in data) || !('systems' in data)) return false
  const { selected, defaults, systems } = data
  if (!Array.isArray(systems) || !systems.every(name => typeof name === 'string' && SYSTEM_NAME.test(name))) return false
  const local = (value: unknown) => value === 'mute' || systems.includes(value)
  return typeof selected === 'object' && selected !== null && typeof defaults === 'object' && defaults !== null
    && SCENES.every(s => {
      const sound = Reflect.get(selected, s)
      return local(Reflect.get(defaults, s)) && (local(sound) || isClip(sound))
    })
    && 'wavOnly' in data && typeof data.wavOnly === 'boolean'
    && 'missing' in data && Array.isArray(data.missing) && data.missing.every(isScene)
    && 'fallback' in data && Array.isArray(data.fallback) && data.fallback.every(isScene)
}

export async function requestSettings(operation: Operation, signal: AbortSignal): Promise<SoundSettings> {
  // The desktop carrier authenticates requests when the page has a static origin.
  const carrier = (globalThis as { __DSH_TRANSPORT__?: { fetch?: typeof fetch } }).__DSH_TRANSPORT__
  const send = carrier?.fetch ?? globalThis.fetch.bind(globalThis)
  const init: RequestInit = { signal, cache: 'no-store', credentials: 'same-origin' }
  if (operation.action === 'import') {
    const { file, scene } = operation
    if (file.size > MAX_BYTES) throw new Error('tooLarge')
    if (!file.size || !FILE_NAME.test(file.name)) throw new Error('invalidAudio')
    init.method = 'POST'
    init.headers = {
      'content-type': 'application/octet-stream', 'x-sound-scene': scene, 'x-sound-name': encodeURIComponent(file.name),
    }
    init.body = await file.arrayBuffer()
  } else if (operation.action !== 'list') {
    init.method = 'POST'
    init.headers = { 'content-type': 'application/json' }
    init.body = JSON.stringify(operation)
  }
  const response = await send(ENDPOINT, init)
  signal.throwIfAborted()
  const data: unknown = await response.json()
  if (data && typeof data === 'object' && 'error' in data && ERRORS.some(code => code === data.error)) {
    throw new Error(String(data.error))
  }
  if (!response.ok || !isSettings(data)) throw new Error('Unexpected response')
  return data
}
