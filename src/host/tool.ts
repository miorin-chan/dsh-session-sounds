import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { SCENES, soundId } from '../lib/sounds.js'
import { SoundError } from './audio.js'
import type { Settings } from './settings.js'

const sceneSounds = {
  type: 'object' as const, additionalProperties: false, required: [...SCENES],
  properties: Object.fromEntries(SCENES.map(scene => [scene, { type: 'string' as const }])),
}

// Only the file picker can grant access to a new clip. The tool can reuse its
// identifier, but neither reads arbitrary paths nor receives the original name.
export function soundTool(settings: Settings): ToolDefinition {
  return {
    name: 'session_sounds', host: 'independent',
    description: 'List, preview, or set this profile’s alerts, which play on the computer running DSH. Import new clips in Session sounds.',
    parameters: {
      type: 'object', additionalProperties: false, required: ['action'],
      properties: {
        action: { type: 'string', enum: ['list', 'preview', 'set'] },
        scene: { type: 'string', enum: [...SCENES], description: 'Required for preview and set.' },
        sound: { type: 'string', description: 'For set, use a system name or clip ID from list, mute, or default.' },
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false, required: ['ok'],
        properties: {
          ok: { type: 'boolean' }, error: { type: 'string' },
          systems: { type: 'array', items: { type: 'string' } },
          defaults: sceneSounds, selected: sceneSounds,
          fallback: { type: 'array', items: { type: 'string' } },
          missing: { type: 'array', items: { type: 'string' } },
        },
      },
      render: (_, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(input, exec) {
      try {
        const { selected, systems, defaults, fallback, missing } = await settings.execute(input, exec.signal)
        exec.signal.throwIfAborted()
        return { ok: true, systems, defaults, fallback, missing, selected: Object.fromEntries(SCENES.map(s => [s, soundId(selected[s])])) }
      } catch (error) {
        exec.signal.throwIfAborted()
        return { ok: false, error: error instanceof SoundError ? error.code : 'saveFailed' }
      }
    },
  }
}
