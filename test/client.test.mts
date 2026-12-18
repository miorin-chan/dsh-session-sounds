import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { DEFAULTS, SCENES, SYSTEM_SOUNDS, clipOptions } from '../lib/sounds.js'

test('the built client only requires React, and registers the scoped form and all locale keys', async t => {
  const require = createRequire(import.meta.url)
  let entry, slot, labels
  globalThis.window = { __ModuleLoader__: { load(value) { entry = value } } }
  t.after(() => { delete globalThis.window })
  await import('../client.js')
  assert.equal(entry.id, '@miorin/dsh-session-sounds')
  const plugin = entry.factory(name => {
    assert.ok(['react', 'react/jsx-runtime'].includes(name))
    return require(name)
  })
  plugin.apply({
    effect: setup => setup(),
    locale: { register(ns, data) { assert.equal(ns, 'dsh-session-sounds'); labels = data } },
    slots: {
      inject(name, setup) { assert.equal(name, 'plugins.bundle.config'); setup() },
      register(options, component) { assert.equal(typeof component, 'function'); slot = options },
    },
  })
  assert.deepEqual(slot, { name: 'plugins.bundle.config', key: entry.id, locale: 'dsh-session-sounds' })
  assert.deepEqual(Object.keys(labels).sort(), ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'zh'])
  for (const messages of Object.values(labels)) {
    assert.deepEqual(Object.keys(messages).sort(), Object.keys(labels.en).sort())
    for (const key of [...SCENES, 'stop', 'retention', 'importFile', 'preview', 'mute', 'reset']) assert.ok(messages[key])
  }
})

test('chooser hides missing clips elsewhere, disables them in place and distinguishes namesakes', () => {
  const completed = { id: 'a'.repeat(64), name: 'ding.mp3' }
  const review = { id: 'b'.repeat(64), name: 'ding.mp3' }
  const selected = { ...DEFAULTS, completed, question: completed, review }
  const settings = { selected, systems: SYSTEM_SOUNDS, missing: [] }
  assert.deepEqual(clipOptions(settings, 'approval', String), [
    { id: completed.id, disabled: false, text: 'ding.mp3 · completed / question' },
    { id: review.id, disabled: false, text: 'ding.mp3 · review' },
  ])
  const missing = { ...settings, missing: ['completed', 'question'] }
  assert.deepEqual(clipOptions(missing, 'approval', String), [{ id: review.id, disabled: false, text: 'ding.mp3' }])
  assert.equal(clipOptions(missing, 'completed', String)[0].disabled, true)
  assert.equal(clipOptions(missing, 'question', String)[0].disabled, true)
})
