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
import { styles } from './styles.js'

const PACKAGE = '@miorin/dsh-session-sounds'
const SLOT = 'plugins.bundle.config'

type Localized = PropsLocale<typeof namespace>
type Edit = Exclude<Operation, { action: 'list' }>
type SceneError = { scene: Scene; message: LabelKey }
type ErrorState = { target: 'panel'; message: LabelKey } | (SceneError & { target: 'row' | 'import' })
type Controls = Localized & {
  settings: SoundSettings
  pending?: Edit
  perform: (edit: Edit) => void
}

function Chevron() {
  return <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
    <path d="m2.25 4.25 3.75 3.5 3.75-3.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
}

export function SoundRow({ scene, settings, pending, error, perform, t }: Controls & { scene: Scene; error?: LabelKey }) {
  const id = useId()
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
  const feedback = problem ?? (fallback ? 'fallback' : undefined)
  const label = (key: LabelKey) => `${t(scene)} · ${t(key)}`
  return (
    <KnobRow
      title={t(scene)} titleFor={id} aria-busy={busy || undefined}
      feedback={feedback && { id: `${id}-feedback`, text: t(feedback), tone: feedback === problem ? 'alert' : 'status' }}
      control={
        <div className="dsh-sounds-controls">
          <div className="dsh-sounds-field">
            <button className={button} type="button" aria-label={label(playing ? 'stop' : 'preview')} title={t(playing ? 'stop' : 'preview')}
              aria-describedby={problem === 'playFailed' ? `${id}-feedback` : undefined}
              data-playing={playing || undefined} disabled={saving || missing || selected === 'mute'}
              onClick={() => perform({ action: 'preview', scene })}>
              <svg viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <path d={playing ? 'M4 4H16V16H4Z' : 'M5 3.7a.8.8 0 0 1 1.22-.68l10 6.3a.8.8 0 0 1 0 1.36l-10 6.3A.8.8 0 0 1 5 16.3Z'} />
              </svg>
            </button>
            <div className="dsh-sounds-choice">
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
              {busy ? <svg className="dsh-sounds-spinner" width="12" height="12" viewBox="0 0 12 12" role="img" aria-label={t('saving')}>
                <path d="M6 1.5A4.5 4.5 0 1 1 1.5 6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg> : <Chevron />}
            </div>
          </div>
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

export function ImportAudio({ settings, pending, perform, t, error }: Controls & { error?: SceneError }) {
  const picker = useRef<HTMLInputElement>(null)
  const target = useRef<Scene | undefined>(undefined)
  const hintId = useId()
  const errorId = useId()
  return <>
    <details className="dsh-sounds-import">
      <summary><Chevron />{t('importFile')}</summary>
      <p className="dsh-sounds-note" id={hintId}>{t('importFor')} {t(settings.wavOnly ? 'wavHint' : 'hint')}</p>
      <div className="dsh-sounds-targets" role="group" aria-label={t('importFile')} aria-describedby={hintId}>
        {SCENES.map(scene => <button key={scene} type="button" className={button}
          aria-label={`${t(scene)} · ${t('importFile')}`} aria-describedby={error?.scene === scene ? errorId : undefined}
          disabled={pending && pending.action !== 'preview'} onClick={() => {
            target.current = scene
            picker.current?.click()
          }}>{t(scene)}</button>)}
      </div>
      <input ref={picker} hidden type="file" accept={settings.wavOnly ? '.wav' : '.mp3,.m4a,.wav,.aif,.aiff'} onChange={event => {
        const file = event.currentTarget.files?.[0]
        const scene = target.current
        event.currentTarget.value = ''
        target.current = undefined
        if (file && scene) perform({ action: 'import', scene, file })
      }} />
      {clips(settings.selected).length > 0 && <p className="dsh-sounds-note">{t('retention')}</p>}
    </details>
    {error && <p id={errorId} className="knobs-feedback" role="alert">{t(error.scene)} · {t(error.message)}</p>}
  </>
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
    setError(last => op.action === 'preview' && (last?.target !== 'row' || last.scene !== op.scene) ? last : undefined)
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
      const message = code ?? fallback
      setError(op.action === 'list' ? { target: 'panel', message }
        : { target: op.action === 'import' ? 'import' : 'row', scene: op.scene, message })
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
  const notice = error?.target === 'panel' ? error.message : undefined
  return (
    <KnobsPanel scope={PACKAGE} heading={t('heading')} styles={styles}
      feedback={notice && { text: t(notice), tone: notice === 'unsupported' ? 'status' : 'alert' }}
      after={notice === 'loadFailed'
        ? <div><button type="button" className={button} onClick={() => void perform({ action: 'list' })}>{t('retry')}</button></div>
        : settings && <>
          {!settings.systems.length && <p className="dsh-sounds-note">{t('empty')}</p>}
          <ImportAudio {...{ t, settings, pending, perform }} error={error?.target === 'import' ? error : undefined} />
        </>}>
      {settings ? SCENES.map(scene => (
        <SoundRow key={scene} {...{ t, scene, settings, pending, perform }}
          error={error?.target === 'row' && error.scene === scene ? error.message : undefined} />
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
