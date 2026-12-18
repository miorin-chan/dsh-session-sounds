import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { PluginConfigViewProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { KnobRow, KnobsPanel, KNOBS_LINK_BUTTON_CLASS as button } from '@miorin/dsh-plugin-knobs-ui'
import { clipOptions, clips, ERRORS, SCENES, soundId, type Scene, type SoundSettings } from '../lib/sounds.js'
import { requestSettings, type Operation } from './api.js'
import { labels, namespace, type LabelKey } from './labels.js'

const PACKAGE = '@miorin/dsh-session-sounds'
const SLOT = 'plugins.bundle.config'
const styles = `
.dsh-sounds-controls { display:flex; gap:6px; align-items:center; min-width:0; }
.dsh-sounds-controls .knobs-link-button { flex:none; padding:0 6px; }
.dsh-sounds-controls select.knobs-link-button { flex:1; width:138px; min-width:0; text-overflow:ellipsis; }
.dsh-sounds-controls :disabled { opacity:.45; cursor:default; }
.dsh-sounds-controls .knobs-link-button:disabled { background:transparent; }
.dsh-sounds-controls [aria-pressed=true] { color:var(--dsw-alias-state-business-primary); }
.dsh-sounds-controls svg { width:15px; height:15px; flex:none; }
.dsh-sounds-note { color:var(--dsw-alias-label-tertiary); font-size:12px; line-height:18px; margin:0; }
@container (max-width:520px) { .dsh-sounds-controls { width:100%; } }
@container (max-width:360px) { .dsh-sounds-import-label { display:none; } }
`

type Localized = PropsLocale<typeof namespace>
type Edit = Exclude<Operation, { action: 'list' }>
type ErrorState = { scene?: Scene; message: LabelKey }

export function SoundRow({ scene, settings, pending, error, perform, t }: Localized & {
  scene: Scene
  settings: SoundSettings
  pending?: Edit
  error?: LabelKey
  perform: (edit: Edit) => void
}) {
  const id = useId()
  const picker = useRef<HTMLInputElement>(null)
  const selected = settings.selected[scene]
  const selectedId = soundId(selected)
  const imported = clipOptions(settings, scene, key => t(key))
  const missing = settings.missing.includes(scene)
  const fallback = settings.fallback.includes(scene)
  const defaultSound = settings.defaults[scene]
  const reset = `${t('reset')} · ${defaultSound === 'mute' ? t('mute') : defaultSound}`
  const playing = pending?.action === 'preview' && pending.scene === scene
  const saving = pending && pending.action !== 'preview'
  const busy = saving && pending.scene === scene
  const problem = error ?? (missing ? 'missing' : undefined)
  const feedback = busy ? 'saving' : playing ? 'playing' : problem ?? (fallback ? 'fallback' : undefined)
  const label = (key: LabelKey) => `${t(scene)} · ${t(key)}`
  return (
    <KnobRow
      wrap="wide" title={t(scene)} titleFor={id} aria-busy={busy || undefined}
      feedback={feedback && { id: `${id}-feedback`, text: t(feedback), tone: feedback === problem ? 'alert' : 'status' }}
      control={
        <div className="dsh-sounds-controls">
          <select id={id} className={button} value={selectedId} disabled={saving}
            aria-describedby={feedback ? `${id}-feedback` : undefined}
            title={typeof selected === 'object' ? selected.name : selected === 'mute' ? t('mute') : selected}
            onChange={event => perform({ action: 'set', scene, sound: event.currentTarget.value })}>
            <option value="mute">{t('mute')}</option>
            {imported.length > 0 && <optgroup label={t('custom')}>
              {imported.map(file => <option disabled={file.disabled} key={file.id} value={file.id}>{file.text}</option>)}
            </optgroup>}
            {settings.systems.length > 0 && <optgroup label={t('system')}>
              {settings.systems.map(name => <option key={name} value={name}>{name}</option>)}
            </optgroup>}
          </select>
          <button className={button} type="button" aria-label={label(playing ? 'stop' : 'preview')} title={t(playing ? 'stop' : 'preview')}
            aria-pressed={playing} disabled={saving || missing || selected === 'mute'}
            onClick={() => perform({ action: 'preview', scene })}>
            <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
              <path d={playing ? 'M4 4H16V16H4Z' : 'M5 3.7a.8.8 0 0 1 1.22-.68l10 6.3a.8.8 0 0 1 0 1.36l-10 6.3A.8.8 0 0 1 5 16.3Z'} />
            </svg>
          </button>
          <button type="button" className={button} title={t('importFile')} aria-label={label('importFile')}
            disabled={saving} onClick={() => picker.current?.click()}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M10 13V2m-4 4 4-4 4 4M3 12v4a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-4" />
            </svg>
            <span className="dsh-sounds-import-label">{t('importFile')}</span>
          </button>
          <input ref={picker} hidden type="file" accept={settings.wavOnly ? '.wav' : '.mp3,.m4a,.wav,.aif,.aiff'} onChange={event => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) perform({ action: 'import', scene, file })
          }} />
          <button type="button" className={button} aria-label={`${t(scene)} · ${reset}`} title={reset}
            disabled={saving || selected === defaultSound} onClick={() => perform({ action: 'set', scene, sound: 'default' })}>
            <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M3 4v5h5M3.4 8a7 7 0 1 1 .8 6" />
            </svg>
          </button>
        </div>
      }
    />
  )
}

function SettingsPanel({ t }: Localized) {
  const [settings, setSettings] = useState<SoundSettings>()
  const [error, setError] = useState<ErrorState>()
  const [pending, setPending] = useState<Edit>()
  const active = useRef<{ op: Operation; cancel: AbortController } | undefined>(undefined)
  const perform = useCallback(async (op: Operation) => {
    const previous = active.current?.op
    if (previous && previous.action !== 'preview' && previous.action !== 'list') return
    active.current?.cancel.abort()
    setError(undefined)
    if (op.action === 'preview' && previous?.action === 'preview' && previous.scene === op.scene) {
      active.current = undefined
      setPending(undefined)
      return
    }
    const cancel = new AbortController()
    active.current = { op, cancel }
    setPending(op.action === 'list' ? undefined : op)
    try {
      const result = await requestSettings(op, cancel.signal)
      if (!cancel.signal.aborted) setSettings(result)
    } catch (cause) {
      if (cancel.signal.aborted) return
      const code = ERRORS.find(key => cause instanceof Error && cause.message === key)
      const fallback = op.action === 'list' ? 'loadFailed' : op.action === 'preview' ? 'playFailed' : 'saveFailed'
      setError({ scene: op.action === 'list' ? undefined : op.scene, message: code ?? fallback })
    } finally {
      if (!cancel.signal.aborted) {
        active.current = undefined
        setPending(undefined)
      }
    }
  }, [])
  useEffect(() => {
    const refresh = () => { if (!active.current) void perform({ action: 'list' }) }
    void perform({ action: 'list' })
    window.addEventListener('focus', refresh)
    return () => {
      active.current?.cancel.abort()
      window.removeEventListener('focus', refresh)
    }
  }, [perform])
  const notice = error && !error.scene ? error.message : undefined
  return (
    <KnobsPanel scope={PACKAGE} heading={t('heading')} styles={styles}
      feedback={notice && { text: t(notice), tone: notice === 'unsupported' ? 'status' : 'alert' }}
      after={notice === 'loadFailed'
        ? <div><button type="button" className={button} onClick={() => void perform({ action: 'list' })}>{t('retry')}</button></div>
        : settings && <p className="dsh-sounds-note">
          {!settings.systems.length && <>{t('empty')} </>}
          {t(settings.wavOnly ? 'wavHint' : 'hint')}{clips(settings.selected).length > 0 && <> {t('retention')}</>}
        </p>}>
      {settings ? SCENES.map(scene => (
        <SoundRow key={scene} {...{ t, scene, settings, pending, perform }}
          error={error?.scene === scene ? error.message : undefined} />
      )) : !notice && <span role="status" className="dsh-sounds-note">{t('loading')}</span>}
    </KnobsPanel>
  )
}

function SoundPreferences({ view, t }: PluginConfigViewProps & Localized) {
  return view === 'page' ? <SettingsPanel t={t} /> : null
}

export const inject = ['locale', 'slots']
export function apply(ctx: Context) {
  ctx.effect(() => ctx.locale.register(namespace, labels), 'session sounds: labels')
  ctx.effect(() => ctx.slots.inject(SLOT, () => ctx.slots.register({
    name: SLOT, key: PACKAGE, locale: namespace,
  }, SoundPreferences)), 'session sounds: detail settings')
}
