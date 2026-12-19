import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SCENES, clipOptions } from '../lib/sounds.js'

async function loadClient() {
  const require = createRequire(import.meta.url)
  let entry
  globalThis.window = { __ModuleLoader__: { load(value) { entry = value } } }
  try {
    await import('../client.js')
  } finally {
    delete globalThis.window
  }
  assert.equal(entry.id, '@miorin/dsh-session-sounds')
  return entry.factory(name => {
    assert.ok(['react', 'react/jsx-runtime'].includes(name))
    return require(name)
  })
}

const plugin = await loadClient()

test('the built client only requires React, and registers the scoped form and all locale keys', () => {
  let slot, labels
  plugin.apply({
    effect: setup => setup(),
    locale: { register(ns, data) { assert.equal(ns, 'dsh-session-sounds'); labels = data } },
    slots: {
      inject(name, setup) { assert.equal(name, 'plugins.bundle.config'); setup() },
      register(options, component) { assert.equal(typeof component, 'function'); slot = options },
    },
  })
  assert.deepEqual(slot, { name: 'plugins.bundle.config', key: '@miorin/dsh-session-sounds', locale: 'dsh-session-sounds' })
  assert.deepEqual(Object.keys(labels).sort(), ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh'])
  for (const messages of Object.values(labels)) {
    assert.deepEqual(Object.keys(messages).sort(), Object.keys(labels.en).sort())
    for (const key of [...SCENES, 'stop', 'retention', 'importFile', 'importFor', 'preview', 'mute', 'reset', 'fallback', 'empty', 'noPlayer', 'wavHint']) {
      assert.ok(messages[key])
    }
  }
})

const defaults = { completed: 'Blow', subagent: 'mute', question: 'Submarine', review: 'Submarine', approval: 'Bottle' }
const settings = {
  defaults, systems: ['Blow', 'Submarine', 'Bottle'], wavOnly: false, missing: [], fallback: [],
  selected: { ...defaults, question: 'mute', review: 'Blow', approval: { id: 'a'.repeat(64), name: 'Bottle.wav' } },
}

function renderRow(scene, props = {}) {
  return renderToStaticMarkup(createElement(plugin.SoundRow, { scene, settings, t: String, ...props }))
}

test('preview and save stay inside the controls without inserting a feedback line', () => {
  const pending = { action: 'preview', scene: 'completed' }
  const idle = renderRow('completed')
  const playing = renderRow('completed', { pending })
  const saving = renderRow('completed', { pending: { action: 'set', scene: 'completed', sound: 'Bottle' } })
  for (const row of [idle, playing, saving]) {
    assert.doesNotMatch(row, /knobs-feedback|type="file"|importFile/)
    assert.equal(row.match(/<button\b/g)?.length, 2)
  }
  assert.match(idle, /aria-label="completed · preview"/)
  assert.doesNotMatch(idle, /data-playing/)
  assert.match(playing, /aria-label="completed · stop"[^>]*data-playing="true"/)
  assert.equal(renderRow('review', { pending }), renderRow('review'))
  assert.match(saving, /aria-busy="true"/)
  assert.match(saving, /aria-label="saving"/)
})

test('unavailable sounds and failures keep visible feedback and accessible descriptions', () => {
  const missing = renderRow('approval', { settings: { ...settings, missing: ['approval'] } })
  for (const row of [missing, renderRow('question')]) {
    assert.match(row, /<button\b[^>]* · preview"[^>]*disabled=/)
  }
  assert.match(missing, /role="alert">missing</)
  const failed = renderRow('completed', { error: 'playFailed' })
  const id = failed.match(/<button\b[^>]* · preview"[^>]*aria-describedby="([^"]+)"/)?.[1]
  assert.ok(id)
  assert.ok(failed.includes(`id="${id}"`))
  assert.match(failed, /role="alert">playFailed</)
  const fallback = renderRow('completed', {
    settings: { ...settings, fallback: ['completed'] }, pending: { action: 'preview', scene: 'completed' },
  })
  assert.match(fallback, /role="status">fallback</)
  assert.match(fallback, /<select\b[^>]*aria-describedby="[^"]+-feedback"/)
})

test('one collapsed import picker offers each alert and the formats supported on this desktop', () => {
  const render = (state, pending?) => renderToStaticMarkup(createElement(plugin.ImportAudio, { settings: state, pending, t: String }))
  const general = render(settings)
  assert.match(general, /^<details class="dsh-sounds-import"><summary>.*importFile<\/summary>/)
  assert.equal(general.match(/type="file"/g)?.length, 1)
  assert.match(general, /accept="\.mp3,\.m4a,\.wav,\.aif,\.aiff"/)
  assert.match(general, /importFor hint/)
  assert.match(general, />retention</)
  for (const scene of SCENES) assert.ok(general.includes(`aria-label="${scene} · importFile"`))
  const wav = render({ ...settings, wavOnly: true, selected: defaults })
  assert.match(wav, /accept="\.wav"/)
  assert.match(wav, /importFor wavHint/)
  assert.doesNotMatch(wav, /retention|\.mp3/)
  assert.equal(render(settings, { action: 'preview', scene: 'review' }), general)
  const saving = render(settings, { action: 'import', scene: 'approval' })
  assert.equal(saving.match(/<button\b[^>]*disabled=/g)?.length, SCENES.length)
})

test('import failures name the affected scene and stay visible when the picker is collapsed', () => {
  const error = { scene: 'question', message: 'tooLong' }
  const markup = renderToStaticMarkup(createElement(plugin.ImportAudio, { settings, error, t: String }))
  const id = markup.match(/aria-label="question · importFile" aria-describedby="([^"]+)"/)?.[1]
  assert.ok(id)
  assert.ok(markup.includes(`</details><p id="${id}" class="knobs-feedback" role="alert">question · tooLong</p>`))
})

test('reset is enabled only for a non-default sound while no changes are being saved', () => {
  function resetDisabled(scene, state = settings, pending?) {
    const row = renderRow(scene, { settings: state, pending })
    const button = row.match(/<button\b[^>]*aria-label="[^"]* · reset · [^"]*"[^>]*>/)?.[0]
    assert.ok(button)
    return /\bdisabled=/.test(button)
  }
  assert.deepEqual(SCENES.map(scene => resetDisabled(scene)), [true, true, false, false, false])
  assert.equal(resetDisabled('review', { ...settings, selected: { ...defaults } }), true)
  assert.equal(resetDisabled('completed', { ...settings, fallback: ['completed'] }), true)
  assert.equal(resetDisabled('question', { ...settings, defaults: { ...defaults, question: 'mute' } }), true)
  assert.equal(resetDisabled('review', settings, { action: 'set', scene: 'question', sound: 'default' }), true)
})

test('chooser hides missing clips elsewhere, disables them in place and distinguishes namesakes', () => {
  const completed = { id: 'a'.repeat(64), name: 'ding.mp3' }
  const review = { id: 'b'.repeat(64), name: 'ding.mp3' }
  const selected = { completed, subagent: 'mute', question: completed, review, approval: 'mute' }
  const settings = { selected, missing: [] }
  assert.deepEqual(clipOptions(settings, 'approval', String), [
    { id: completed.id, disabled: false, text: 'ding.mp3 · completed / question' },
    { id: review.id, disabled: false, text: 'ding.mp3 · review' },
  ])
  const missing = { ...settings, missing: ['completed', 'question'] }
  assert.deepEqual(clipOptions(missing, 'approval', String), [{ id: review.id, disabled: false, text: 'ding.mp3' }])
  assert.equal(clipOptions(missing, 'completed', String)[0].disabled, true)
  assert.equal(clipOptions(missing, 'question', String)[0].disabled, true)
})

test('the panel accepts only local catalog names in selections and reset targets', async t => {
  const built = await build({
    entryPoints: [fileURLToPath(new URL('../src/client/api.ts', import.meta.url))], write: false, bundle: true, format: 'esm',
  })
  const { requestSettings } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].contents).toString('base64')}`)
  const defaults = {
    completed: 'Windows Notify', subagent: 'mute', question: 'Windows Ding', review: 'Windows Ding', approval: 'Windows Ding',
  }
  const state = { selected: defaults, defaults, systems: ['Windows Ding', 'Windows Notify'], wavOnly: true, fallback: ['review'], missing: [] }
  let response = state
  t.mock.method(globalThis, 'fetch', async () => Response.json(response))
  const list = () => requestSettings({ action: 'list' }, new AbortController().signal)
  assert.deepEqual(await list(), state)
  for (const patch of [
    { selected: { ...defaults, review: 'Submarine' } }, { defaults: { ...defaults, completed: 'Blow' } },
    { fallback: ['bogus'] }, { systems: [...state.systems, '../sound'] }, { systems: [...state.systems, 'default'] },
  ]) {
    response = { ...state, ...patch }
    await assert.rejects(list(), /Unexpected response/)
  }
})
