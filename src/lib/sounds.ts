export const ENDPOINT = '/api/dsh-session-sounds'
export const SCENES = ['completed', 'subagent', 'question', 'review', 'approval'] as const
export type Scene = typeof SCENES[number]
export type Defaults = Record<Scene, string>
// A saved system name may come from a different computer. Only the Host's
// current catalog can turn it into a file. Reserve commands and clip IDs.
export const SYSTEM_NAME = /^(?!mute$|default$|[a-f0-9]{64}$|\.)[^/\\:\u0000-\u001f\u007f]{1,240}$/
export interface Clip { readonly id: string; readonly name: string }
export type Sound = string | Clip
export const CLIP_ID = /^[a-f0-9]{64}$/
export const FILE_NAME = /^[^/\\\u0000-\u001f\u007f]{1,240}\.(?:mp3|m4a|wav|aiff?)$/i
export const MAX_BYTES = 5 * 1024 * 1024
export const MAX_SECONDS = 5

export interface SoundSettings {
  readonly selected: Record<Scene, Sound>
  readonly missing: Scene[]
  readonly fallback: Scene[]
  readonly systems: string[]
  readonly defaults: Defaults
  readonly wavOnly: boolean
}

export const ERRORS = ['unsupported', 'noPlayer', 'invalidAudio', 'tooLarge', 'tooLong', 'missing', 'saveFailed', 'playFailed'] as const
export type SoundErrorCode = typeof ERRORS[number]

export function isScene(value: unknown): value is Scene {
  return SCENES.some(scene => scene === value)
}

export function isClip(value: unknown): value is Clip {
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
