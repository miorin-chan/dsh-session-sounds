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
import { CLIP_ID, ENDPOINT, FILE_NAME, SYSTEM_NAME, type Scene, type Sound } from '../lib/sounds.js'
import { createPlayer, soundPath } from './audio.js'
import { createSettings, respond } from './settings.js'
import { desktopAudio } from './system.js'
import { soundTool } from './tool.js'

// ProfileContext.name and dir from @deepseek-ai/dsh-app-boot 0.3.0-rc.4, src/profile-context.ts.
declare module '@deepseek-ai/cordis' {
  interface Context { profileContext: { readonly name: string; readonly dir: string } }
}

// Config defaults are fixed at module load, before the profile is known.
const localAudio = desktopAudio(process.platform)
const sound = Schema.union([
  Schema.const('mute'), Schema.string().pattern(SYSTEM_NAME),
  Schema.object({ id: Schema.string().pattern(CLIP_ID).required(), name: Schema.string().pattern(FILE_NAME).required() }),
])
const field = (scene: Scene) => sound.default(localAudio?.defaults[scene] ?? 'mute').volatile()
export const Config = Schema.object({
  completed: field('completed'), subagent: field('subagent'), question: field('question'),
  review: field('review'), approval: field('approval'),
})
const ATTENTION_DELAY_MS = 250

const SUBAGENT_SOURCES = new Set(['agent-message', 'subagent-settled'])

function sourceKind(source: unknown): string | undefined {
  if (typeof source !== 'object' || source === null || !('kind' in source)) return undefined
  return typeof source.kind === 'string' ? source.kind : undefined
}

function questionScene(request: AskUserQuestionRequestEvent): Scene {
  if (request.questions.some(item => item.intent?.kind === 'approval')) return 'approval'
  if (request.questions.some(item => item.intent?.kind === 'plan-review')) return 'review'
  return 'question'
}

export function apply(ctx: Context, config: ReturnType<typeof Config> = Config({})): void {
  const profile = ctx.get('profileContext')
  // The bundled CLI runs every profile on Electron, so process.versions cannot identify Desktop.
  // DSH reserves this profile name for the app. Other hosts may serve a remote browser.
  const desktop = profile?.name === 'desktop'
  const audio = desktop ? localAudio : undefined
  const player = audio && createPlayer(audio)
  const directory = profile ? join(profile.dir, 'dsh-session-sounds') : ''
  const read = (scene: Scene): Sound => config[scene].get()
  const pathFor = (scene: Scene) => audio && soundPath(directory, audio, audio.resolve(scene, read(scene)))
  const settings = audio && player && profile ? createSettings({
    directory, audio, read, pathFor, play: player.play,
    async save(scene, value) {
      const service = ctx.get('settings')
      if (!service) throw new Error('Settings unavailable')
      if (value === undefined) await service.mutate('dsh-session-sounds', [{ op: 'unset', path: [scene] }])
      else await service.update('dsh-session-sounds', { [scene]: value })
    },
  }) : undefined
  const unavailable = desktop && ['win32', 'linux'].includes(process.platform) ? 'noPlayer' : 'unsupported'
  ctx.inject(['settings'], scope => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber))
  })
  ctx.inject(['connection'], scope => {
    scope.effect(() => {
      const lifetime = new AbortController()
      const unregister = scope.connection.fetch.register({
        path: ENDPOINT, methods: ['GET', 'POST'], requestBody: 'streaming',
        fetch: request => respond(request, settings ?? unavailable, lifetime.signal),
      })
      return () => { lifetime.abort(); return unregister() }
    }, 'session sounds: preferences')
  })
  if (!player) return
  if (settings) ctx.inject(['tools'], scope => {
    scope.effect(() => scope.tools.register(soundTool(settings)), 'session sounds: tool')
  })

  const timers = new Set<ReturnType<typeof setTimeout>>()
  const turns = new WeakMap<object, { user: boolean; subagent: boolean }>()

  function play(scene: Scene) {
    const path = pathFor(scene)
    if (path) void player?.play(path)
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
    if (event.type === 'turn/start') {
      turns.set(session, { user: false, subagent: false })
      return
    }
    if (event.type === 'user/message') {
      const state = turns.get(session)
      if (state) {
        const kind = sourceKind(event.data.source)
        if (kind === 'user') state.user = true
        if (kind !== undefined && SUBAGENT_SOURCES.has(kind)) state.subagent = true
      }
      return
    }
    if (event.type !== 'turn/end') return
    const state = turns.get(session)
    turns.delete(session)
    if (event.data.reason.kind !== 'completed') return
    if (session.header.origin === 'subagent') {
      play('subagent')
      return
    }
    // Child sessions already play the subagent alert; a parent turn started
    // only by their messages must not sound like a new main-session reply.
    if (state?.subagent && !state.user) return
    play('completed')
  }, { global: true })

  const options = { global: true, prepend: true }
  ctx.on('user-questions/request', (req, next) => onAttention(questionScene(req), req, next), options)
  ctx.on('approval/request', (req, next) => onAttention('approval', req, next), options)
}
