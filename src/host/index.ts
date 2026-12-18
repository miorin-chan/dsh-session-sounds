import { join } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-tools'
import type { ApprovalRequestEvent } from '@deepseek-ai/dsh-user-approval/types'
import type { AskUserQuestionRequestEvent } from '@deepseek-ai/dsh-user-questions/types'
// @deepseek-ai/schemastery 3.20.1, src/index.ts (object, union, const, string), MIT.
import Schema from '@deepseek-ai/schemastery'
import { CLIP_ID, DEFAULTS, ENDPOINT, FILE_NAME, SYSTEM_SOUNDS, type Scene, type Sound } from '../lib/sounds.js'
import { createPlayer, soundPath } from './audio.js'
import { createSettings, respond } from './settings.js'
import { soundTool } from './tool.js'

// ProfileContext.dir from @deepseek-ai/dsh-app-boot 0.3.0-rc.4, src/profile-context.ts.
declare module '@deepseek-ai/cordis' {
  interface Context { profileContext: { readonly dir: string } }
}

const sound = Schema.union([
  ...SYSTEM_SOUNDS.map(name => Schema.const(name)), Schema.const('mute'),
  Schema.object({ id: Schema.string().pattern(CLIP_ID).required(), name: Schema.string().pattern(FILE_NAME).required() }),
])
export const Config = Schema.object({
  completed: sound.default(DEFAULTS.completed).volatile(),
  question: sound.default(DEFAULTS.question).volatile(),
  review: sound.default(DEFAULTS.review).volatile(),
  approval: sound.default(DEFAULTS.approval).volatile(),
})
const ATTENTION_DELAY_MS = 250

function questionScene(request: AskUserQuestionRequestEvent): Scene {
  if (request.questions.some(item => item.intent?.kind === 'approval')) return 'approval'
  if (request.questions.some(item => item.intent?.kind === 'plan-review')) return 'review'
  return 'question'
}

export function apply(ctx: Context, config: ReturnType<typeof Config> = Config({})): void {
  const supported = process.platform === 'darwin' && !!process.versions.electron
  const player = createPlayer()
  const profile = ctx.get('profileContext')
  const directory = profile ? join(profile.dir, 'dsh-session-sounds') : ''
  const read = (scene: Scene): Sound => config[scene].get()
  const settings = supported && profile ? createSettings({
    directory, read, play: player.play,
    async save(scene, value) {
      const service = ctx.get('settings')
      if (!service) throw new Error('Settings unavailable')
      await service.update('dsh-session-sounds', { [scene]: value })
    },
  }) : undefined
  ctx.inject(['settings'], scope => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber))
  })
  ctx.inject(['connection'], scope => {
    scope.effect(() => {
      const lifetime = new AbortController()
      const unregister = scope.connection.fetch.register({
        path: ENDPOINT, methods: ['GET', 'POST'], requestBody: 'streaming',
        fetch: request => respond(request, settings, lifetime.signal),
      })
      return () => { lifetime.abort(); return unregister() }
    }, 'session sounds: preferences')
  })
  if (!supported) return
  if (settings) ctx.inject(['tools'], scope => {
    scope.effect(() => scope.tools.register(soundTool(settings)), 'session sounds: tool')
  })

  const timers = new Set<ReturnType<typeof setTimeout>>()

  function play(scene: Scene) {
    const path = soundPath(directory, read(scene))
    if (path) void player.play(path)
  }

  async function onAttention<T>(
    scene: Scene,
    request: ApprovalRequestEvent | AskUserQuestionRequestEvent,
    next: () => Promise<T>,
  ): Promise<T> {
    // Automatically resolved or unroutable requests usually settle before this fires.
    const timer = setTimeout(() => {
      timers.delete(timer)
      if (!request.signal?.aborted) play(scene)
    }, ATTENTION_DELAY_MS)
    timers.add(timer)
    try {
      return await next()
    } finally {
      clearTimeout(timer)
      timers.delete(timer)
    }
  }

  ctx.effect(() => () => {
    for (const timer of timers) clearTimeout(timer)
    timers.clear()
    player.dispose()
  }, 'session sounds: native playback')

  ctx.on('session/event', (session, event) => {
    if (event.type === 'turn/end' && event.data.reason.kind === 'completed'
      && session.header.origin !== 'subagent') {
      play('completed')
    }
  }, { global: true })

  const options = { global: true, prepend: true }
  ctx.on('user-questions/request', (req, next) => onAttention(questionScene(req), req, next), options)
  ctx.on('approval/request', (req, next) => onAttention('approval', req, next), options)
}
