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
    for (const key of [...SCENES, 'stop', 'retention', 'importFile', 'preview', 'mute', 'reset', 'fallback', 'empty', 'noPlayer', 'wavHint']) {
      assert.ok(messages[key])
    }
  }
})

test('reset is enabled only for a non-default sound while no changes are being saved', () => {
  const defaults = { completed: 'Blow', question: 'Submarine', review: 'Submarine', approval: 'Bottle' }
  const settings = {
    defaults, systems: ['Blow', 'Submarine', 'Bottle'], wavOnly: false, missing: [], fallback: [],
    selected: { ...defaults, question: 'mute', review: 'Blow', approval: { id: 'a'.repeat(64), name: 'Bottle.wav' } },
  }
  function resetDisabled(scene, state = settings, pending?) {
    const row = renderToStaticMarkup(createElement(plugin.SoundRow, { scene, settings: state, pending, t: String }))
    const button = row.match(/<button\b[^>]*aria-label="[^"]* · reset · [^"]*"[^>]*>/)?.[0]
    assert.ok(button)
    return /\bdisabled=/.test(button)
  }
  assert.deepEqual(SCENES.map(scene => resetDisabled(scene)), [true, false, false, false])
  assert.equal(resetDisabled('review', { ...settings, selected: { ...defaults } }), true)
  assert.equal(resetDisabled('completed', { ...settings, fallback: ['completed'] }), true)
  assert.equal(resetDisabled('question', { ...settings, defaults: { ...defaults, question: 'mute' } }), true)
  assert.equal(resetDisabled('review', settings, { action: 'set', scene: 'question', sound: 'default' }), true)
})

test('chooser hides missing clips elsewhere, disables them in place and distinguishes namesakes', () => {
  const completed = { id: 'a'.repeat(64), name: 'ding.mp3' }
  const review = { id: 'b'.repeat(64), name: 'ding.mp3' }
  const selected = { completed, question: completed, review, approval: 'mute' }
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
  const defaults = { completed: 'Windows Notify', question: 'Windows Ding', review: 'Windows Ding', approval: 'Windows Ding' }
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
