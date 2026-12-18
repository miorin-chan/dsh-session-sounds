export const ENDPOINT = '/api/dsh-session-sounds'
export const SCENES = ['completed', 'question', 'review', 'approval'] as const
export type Scene = typeof SCENES[number]
export const DEFAULTS = { completed: 'Glass', question: 'Ping', review: 'Ping', approval: 'Ping' } as const
export const SYSTEM_SOUNDS = [
  'Basso', 'Blow', 'Bottle', 'Frog', 'Funk', 'Glass', 'Hero', 'Morse',
  'Ping', 'Pop', 'Purr', 'Sosumi', 'Submarine', 'Tink',
] as const
export type SystemSound = typeof SYSTEM_SOUNDS[number]
export interface Clip { readonly id: string; readonly name: string }
export type Sound = SystemSound | 'mute' | Clip
export const CLIP_ID = /^[a-f0-9]{64}$/
export const FILE_NAME = /^[^/\\\u0000-\u001f\u007f]{1,240}\.(?:mp3|m4a|wav|aiff?)$/i
export const MAX_BYTES = 5 * 1024 * 1024
export const MAX_SECONDS = 5

export interface SoundSettings {
  readonly selected: Record<Scene, Sound>
  readonly missing: Scene[]
  readonly systems: SystemSound[]
}

export const ERRORS = ['unsupported', 'invalidAudio', 'tooLarge', 'tooLong', 'missing', 'saveFailed', 'playFailed'] as const
export type SoundErrorCode = typeof ERRORS[number]

export function isScene(value: unknown): value is Scene {
  return SCENES.some(scene => scene === value)
}

export function isSound(value: unknown): value is Sound {
  if (typeof value === 'string') return value === 'mute' || SYSTEM_SOUNDS.some(name => name === value)
  return typeof value === 'object' && value !== null && 'id' in value && 'name' in value
    && typeof value.id === 'string' && CLIP_ID.test(value.id)
    && typeof value.name === 'string' && FILE_NAME.test(value.name)
}

export function soundId(sound: Sound): string {
  return typeof sound === 'string' ? sound : sound.id
}

export function clips(selected: SoundSettings['selected']): Clip[] {
  const files = SCENES.map(scene => selected[scene]).filter((sound): sound is Clip => typeof sound === 'object')
  return [...new Map(files.map(file => [file.id, file])).values()]
}

/** Keep missing clips visible only in their own rows. Use scene names to distinguish duplicate filenames. */
export function clipOptions({ selected, missing }: SoundSettings, scene: Scene, label: (scene: Scene) => string) {
  const unavailable = new Set(missing.map(key => soundId(selected[key])))
  const current = soundId(selected[scene])
  const files = clips(selected).filter(file => file.id === current || !unavailable.has(file.id))
  return files.map(({ id, name }) => {
    const duplicate = files.some(file => file.name === name && file.id !== id)
    const scenes = SCENES.filter(key => soundId(selected[key]) === id)
    return { id, disabled: unavailable.has(id), text: duplicate ? `${name} · ${scenes.map(label).join(' / ')}` : name }
  })
}
