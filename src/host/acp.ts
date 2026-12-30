import type { Context } from '@deepseek-ai/cordis'

// Read-only subset of @miorin/dsh-acp-agents/companion. Both bundles can run independently.
type Request = { readonly requestId: string; readonly at: number }
type Scene = 'approval' | 'question'
interface Summary {
  readonly id: string
  readonly live: boolean
  readonly released?: boolean
  readonly handoffPending?: boolean
  readonly cancelling: boolean
  readonly pendingPermissions?: readonly Request[]
  readonly pendingQuestions?: readonly Request[]
}
interface AcpSessions {
  listSummaries(): readonly Summary[]
  getConversation(id: string): Summary | undefined
  subscribe(listener: (change: { kind: 'state' } | { kind: 'conversation'; id: string }) => void): () => void
}

type AcpScope = Pick<Context, 'effect'> & { readonly acpSessions?: AcpSessions }

function pending(view: Summary | undefined) {
  const requests = new Map<string, { scene: Scene; at: number }>()
  if (!view?.live || view.released || view.handoffPending || view.cancelling) return requests
  for (const [scene, items] of [['approval', view.pendingPermissions], ['question', view.pendingQuestions]] as const) {
    for (const { requestId, at } of items ?? []) requests.set(`${scene}:${requestId}`, { scene, at })
  }
  return requests
}

/** Observe ACP's own pending requests without dispatching native approval or question events. */
export function registerAcpAlerts(ctx: Pick<Context, 'inject'>, delay: number, play: (scene: Scene) => void) {
  ctx.inject(['acpSessions'], (scope: AcpScope) => {
    const candidate = scope.acpSessions
    if (!candidate?.subscribe || !candidate.getConversation || !candidate.listSummaries) return
    const service = candidate
    scope.effect(() => {
      // Keep an entry after its timer fires until ACP removes that request.
      type Timers = Map<string, ReturnType<typeof setTimeout> | undefined>
      const active = new Map<string, Timers>()

      function sync(id: string, view: Summary | undefined, initial = false) {
        if (!active.has(id) && !view?.pendingPermissions?.length && !view?.pendingQuestions?.length) return
        const next = pending(view)
        const timers: Timers = active.get(id) ?? new Map()
        for (const [key, timer] of timers) {
          if (next.has(key)) continue
          clearTimeout(timer)
          timers.delete(key)
        }
        for (const [key, { scene, at }] of next) {
          if (timers.has(key)) continue
          const age = Math.max(0, Date.now() - at)
          // A late subscription must not replay old alerts or restart a pending delay.
          if (initial && age >= delay) {
            timers.set(key, undefined)
            continue
          }
          timers.set(key, setTimeout(() => {
            timers.set(key, undefined)
            // Archive and handoff can clear requests before their asynchronous shutdown emits a change.
            try {
              if (!pending(service.getConversation(id)).has(key)) return
            } catch {
              // An unavailable companion must never interrupt the Host timer loop.
              return
            }
            play(scene)
          }, Math.max(0, delay - age)))
        }
        if (timers.size) active.set(id, timers)
        else active.delete(id)
      }

      function refresh(initial = false) {
        const missing = new Set(active.keys())
        for (const view of service.listSummaries()) {
          missing.delete(view.id)
          sync(view.id, view, initial)
        }
        for (const id of missing) sync(id, undefined)
      }

      refresh(true)
      const stop = service.subscribe(change => {
        if (change.kind === 'conversation') sync(change.id, service.getConversation(change.id))
        else refresh()
      })
      return () => {
        for (const timers of active.values()) for (const timer of timers.values()) clearTimeout(timer)
        active.clear()
        stop()
      }
    }, 'session sounds: ACP requests')
  })
}
