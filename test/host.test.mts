import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { apply, Config } from '../index.js'
import { DEFAULTS, ENDPOINT, MAX_BYTES, SCENES } from '../lib/sounds.js'

const root = { header: {} }
const child = { header: { origin: 'subagent' } }
const rootTurn = { type: 'turn/end', data: { reason: { kind: 'completed' } } }
const questions = 'user-questions/request'
const approval = 'approval/request'

function activate(t, { platform = 'darwin', electron = '44.7.0', overrides = {}, rejectSave = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-sounds-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const originals = [
    [process, 'platform', Object.getOwnPropertyDescriptor(process, 'platform')],
    [process.versions, 'electron', Object.getOwnPropertyDescriptor(process.versions, 'electron')],
  ]
  Object.defineProperty(process, 'platform', { value: platform })
  Object.defineProperty(process.versions, 'electron', { value: electron || undefined, configurable: true })
  t.after(() => {
    for (const [object, key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(object, key, descriptor)
      else delete object[key]
    }
  })
  const played = []
  const nativeExec = childProcess.execFile
  t.mock.method(childProcess, 'execFile', (file, args, options, done) => {
    if (file !== '/usr/bin/afplay') {
      assert.ok(['/usr/bin/afinfo', '/usr/bin/afconvert'].includes(file))
      return nativeExec(file, args, options, done)
    }
    assert.equal(options.timeout, 6000)
    assert.equal(args.length, 1)
    const player = { sound: args[0], done, kill: t.mock.fn(), signal: options.signal }
    played.push(player)
    return player
  })
  const listeners = new Map()
  const cleanups = []
  const saved = { ...overrides }
  const fields = Object.fromEntries(SCENES.map(scene => [scene, { get: () => saved[scene] ?? DEFAULTS[scene] }]))
  let route, tool
  const ctx = {
    profileContext: { dir },
    settings: {
      configure(options) { assert.equal(options.auto, false); return () => {} },
      async update(ns, patch) {
        assert.equal(ns, 'dsh-session-sounds')
        if (rejectSave) throw Error('read-only')
        Config({ ...saved, ...patch })
        Object.assign(saved, patch)
      },
    },
    connection: { fetch: { register(spec) { route = spec; return () => {} } } },
    tools: { register(spec) { tool = spec; return () => {} } },
    get(key) { return ctx[key] },
    inject(keys, activate) { if (keys.every(key => ctx[key])) activate(ctx) },
    effect(setup) { cleanups.push(setup()) },
    on(event, handler, options) {
      assert.equal(options.global, true)
      if (event !== 'session/event') assert.equal(options.prepend, true)
      listeners.set(event, handler)
    },
  }
  apply(ctx, fields)
  assert.equal(route.path, ENDPOINT)
  const request = (init = {}) => route.fetch(new Request('http://localhost' + ENDPOINT, init))
  const command = input => request({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
  const upload = (scene, name, body, signal) => request({
    method: 'POST', signal, body,
    headers: { 'content-type': 'application/octet-stream', 'x-sound-scene': scene, 'x-sound-name': encodeURIComponent(name) },
  })
  const run = (input, signal = new AbortController().signal) => tool.execute(input, { signal })
  return { listeners, played, request, command, upload, run, saved, dir, tool, dispose: () => cleanups.forEach(cleanup => cleanup()) }
}

test('only activates on macOS Electron', async t => {
  const { listeners, request, tool } = activate(t, { platform: 'win32' })
  assert.equal(listeners.size, 0)
  assert.equal(tool, undefined)
  assert.deepEqual(await (await request()).json(), { error: 'unsupported' })
})

test('ordinary macOS Node stays silent', t => {
  assert.equal(activate(t, { electron: '' }).listeners.size, 0)
})

test('plays Glass on top-level completion and coalesces concurrent playback', t => {
  const { listeners, played } = activate(t)
  const emit = listeners.get('session/event')
  emit(child, rootTurn)
  emit(root, { type: 'assistant/message' })
  for (const kind of ['aborted', 'error', 'interrupted', 'forked', 'max-tokens']) {
    emit(root, { type: 'turn/end', data: { reason: { kind } } })
  }
  assert.equal(played.length, 0)
  emit(root, rootTurn)
  emit(root, rootTurn)
  assert.deepEqual(played.map(player => player.sound), ['/System/Library/Sounds/Glass.aiff'])
  played[0].done(null)
  emit(root, rootTurn)
  assert.equal(played.length, 2)
})

test('plays Ping for pending questions and approvals and forwards their results', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { listeners, played } = activate(t)
  for (const event of [questions, approval]) {
    const response = Promise.withResolvers()
    const result = listeners.get(event)({ questions: [{}] }, () => response.promise)
    const previousCount = played.length
    t.mock.timers.tick(249)
    assert.equal(played.length, previousCount)
    t.mock.timers.tick(1)
    assert.equal(played.length, previousCount + 1)
    assert.equal(played.at(-1).sound, '/System/Library/Sounds/Ping.aiff')
    played.at(-1).done(null)
    const reply = { result: event }
    response.resolve(reply)
    assert.equal(await result, reply)
  }
})

test('quickly settled and aborted requests stay silent, and unload cancels pending audio', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { listeners, played, dispose } = activate(t)
  const ask = listeners.get(questions)
  const request = { questions: [{}] }
  assert.equal(await ask(request, async () => 'settled'), 'settled')
  const error = new Error('no answerer')
  await assert.rejects(ask(request, async () => { throw error }), { message: error.message })
  const response = Promise.withResolvers()
  const controller = new AbortController()
  const cancelled = ask({ ...request, signal: controller.signal }, () => response.promise)
  controller.abort()
  t.mock.timers.tick(250)
  assert.equal(played.length, 0)

  const pending = ask(request, () => response.promise)
  listeners.get('session/event')(root, rootTurn)
  dispose()
  t.mock.timers.tick(250)
  assert.equal(played.length, 1)
  assert.equal(played[0].kill.mock.callCount(), 1)
  response.resolve('finished')
  assert.deepEqual(await Promise.all([pending, cancelled]), ['finished', 'finished'])
})

test('volatile defaults, system sounds, mute and local IDs reject arbitrary paths and invalid names', () => {
  const config = Config({})
  for (const scene of SCENES) assert.equal(config[scene].get(), DEFAULTS[scene])
  const clip = { id: 'a'.repeat(64), name: '回声.MP3' }
  assert.deepEqual(Config({ review: clip }).review.get(), clip)
  assert.equal(Config({ completed: 'Tink' }).completed.get(), 'Tink')
  assert.equal(Config({ approval: 'mute' }).approval.get(), 'mute')
  for (const bad of ['/tmp/alert.wav', 'Other', { ...clip, name: '../alert.wav' }, { ...clip, id: '../f' }]) {
    assert.throws(() => Config({ review: bad }), /\$\.review/)
  }
})

test('chooses by intent, merges the two approval channels, and leaves muted scenes silent', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { listeners, played } = activate(t, { overrides: {
    completed: 'Tink', question: 'mute', review: 'Bottle', approval: 'Basso',
  } })
  const ready = Promise.withResolvers()
  const next = () => ready.promise
  const ask = listeners.get(questions)
  const pending = [
    ask({ questions: [{}] }, next),
    ask({ questions: [{}, { intent: { kind: 'plan-review' } }] }, next),
    ask({ questions: [{ intent: { kind: 'approval' } }] }, next),
    listeners.get(approval)({}, next),
  ]
  listeners.get('session/event')(root, rootTurn)
  t.mock.timers.tick(250)
  assert.deepEqual(played.map(p => p.sound), ['Tink', 'Bottle', 'Basso'].map(s => `/System/Library/Sounds/${s}.aiff`))
  ready.resolve('ok')
  assert.deepEqual(await Promise.all(pending), ['ok', 'ok', 'ok', 'ok'])
})

test('route and tool share live preferences and reject arbitrary files or scenes', async t => {
  const { run, command, request, listeners, played, saved, tool } = activate(t)
  assert.equal(tool.name, 'session_sounds')
  const state = await (await request()).json()
  assert.deepEqual(state.selected, DEFAULTS)
  assert.deepEqual((await run({ action: 'list' })).selected, DEFAULTS)
  const mute = { action: 'set', scene: 'completed', sound: 'mute' }
  assert.equal((await command(mute)).ok, true)
  listeners.get('session/event')(root, rootTurn)
  assert.equal(played.length, 0)
  assert.equal((await run({ action: 'list' })).selected.completed, 'mute')
  for (const bad of [{ ...mute, scene: '__proto__' }, { ...mute, sound: '/tmp/ding.wav' }, { action: 'import' }]) {
    const result = await run(bad)
    assert.equal(result.ok, false)
    const response = await command(bad)
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: result.error })
  }
  assert.deepEqual(saved, { completed: 'mute' })
  assert.equal(played.length, 0)
})

const mac = { skip: process.platform !== 'darwin' }
test('preview and notifications use the same system sound and a reset only changes its own scene', mac, async t => {
  const { run, command, request, listeners, played } = activate(t, { overrides: { review: 'mute' } })
  const set = { action: 'set', scene: 'completed', sound: 'Tink' }
  assert.equal((await run(set)).selected.completed, 'Tink')
  assert.equal((await (await request()).json()).selected.completed, 'Tink')
  const preview = run({ action: 'preview', scene: 'completed' })
  assert.equal(played[0].sound, '/System/Library/Sounds/Tink.aiff')
  played[0].done(null)
  assert.equal((await preview).ok, true)
  listeners.get('session/event')(root, rootTurn)
  assert.equal(played[1].sound, played[0].sound)
  const reset = await command({ ...set, sound: 'default' })
  assert.deepEqual((await reset.json()).selected, { ...DEFAULTS, review: 'mute' })
})

test('rejects invalid scenes, wrong extensions, traversal, empty and oversized uploads before saving', async t => {
  const { upload, request, saved, dir } = activate(t)
  for (const [scene, name, data, code] of [
    ['unknown', 'test.wav', 'x', 'saveFailed'], ['review', '../foo.wav', 'x', 'invalidAudio'],
    ['approval', 'note.txt', 'x', 'invalidAudio'], ['review', 'note.m4a', '', 'invalidAudio'],
    ['completed', 'large.wav', Buffer.alloc(MAX_BYTES + 1), 'tooLarge'],
  ]) {
    const result = await upload(scene, name, data)
    assert.equal(result.status, code === 'tooLarge' ? 413 : 400)
    assert.deepEqual(await result.json(), { error: code })
  }
  assert.equal((await request({ method: 'POST', body: 'wrong type' })).status, 400)
  assert.deepEqual(saved, {})
  assert.deepEqual(readdirSync(dir), [])
})

// Exercise the actual macOS audio decoder without sending sound to an output device.
test('imports, shares, previews and releases only the last reference to a local copy', mac, async t => {
  const { upload, run, request, command, played, dir, listeners } = activate(t)
  const original = readFileSync('/System/Library/Sounds/Glass.aiff')
  const result = await (await upload('completed', '声音.aif', original)).json()
  const clip = result.selected.completed
  assert.equal(clip.name, '声音.aif')
  assert.match(clip.id, /^[a-f0-9]{64}$/)
  const folder = join(dir, 'dsh-session-sounds')
  assert.deepEqual(readdirSync(folder), [`${clip.id}.wav`])
  const path = join(folder, `${clip.id}.wav`)
  assert.equal(readFileSync(path).toString('ascii', 0, 4), 'RIFF')
  const assigned = await run({ action: 'set', scene: 'question', sound: clip.id })
  assert.equal(assigned.selected.question, clip.id)
  assert.ok(!JSON.stringify(assigned).includes(clip.name))
  listeners.get('session/event')(root, rootTurn)
  assert.equal(played[0].sound, path)
  played[0].done(null)
  const preview = run({ action: 'preview', scene: 'question' })
  assert.equal(played[1].sound, path)
  played[1].done(null)
  assert.equal((await preview).ok, true)
  assert.equal((await command({ action: 'set', scene: 'completed', sound: 'default' })).ok, true)
  assert.deepEqual(readdirSync(folder), [`${clip.id}.wav`])
  assert.deepEqual((await (await request()).json()).selected.question, clip)
  assert.equal((await command({ action: 'set', scene: 'question', sound: 'mute' })).ok, true)
  assert.deepEqual(readdirSync(folder), [])
  assert.deepEqual(readFileSync('/System/Library/Sounds/Glass.aiff'), original)
})

test('invalid, missing and symlinked clips are never played, and a failed replacement preserves the original', mac, async t => {
  const { upload, request, run, listeners, played, dir, saved } = activate(t)
  const original = readFileSync('/System/Library/Sounds/Ping.aiff')
  const clip = (await (await upload('completed', 'ping.aiff', original)).json()).selected.completed
  const bad = await upload('completed', 'not.mp3', Buffer.from('not an audio file'))
  assert.deepEqual(await bad.json(), { error: 'invalidAudio' })
  assert.deepEqual(saved.completed, clip)
  const path = join(dir, 'dsh-session-sounds', `${clip.id}.wav`)
  unlinkSync(path)
  assert.deepEqual((await (await request()).json()).missing, ['completed'])
  symlinkSync('/System/Library/Sounds/Glass.aiff', path)
  listeners.get('session/event')(root, rootTurn)
  assert.deepEqual(await run({ action: 'preview', scene: 'completed' }), { ok: false, error: 'missing' })
  assert.equal(played.length, 0)
})

test('failed persistence removes the staged upload without changing the previous selection', mac, async t => {
  const { upload, saved, dir } = activate(t, { rejectSave: true, overrides: { approval: 'Pop' } })
  const result = await upload('approval', 'ping.aiff', readFileSync('/System/Library/Sounds/Ping.aiff'))
  assert.deepEqual(await result.json(), { error: 'saveFailed' })
  assert.deepEqual(saved, { approval: 'Pop' })
  assert.deepEqual(readdirSync(join(dir, 'dsh-session-sounds')), [])
})

function silentWav(samples: number) {
  const bytes = Buffer.alloc(44 + samples * 2)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20) // PCM
  bytes.writeUInt16LE(1, 22) // mono
  bytes.writeUInt32LE(44100, 24)
  bytes.writeUInt32LE(88200, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(samples * 2, 40)
  return bytes
}

test('accepts exactly five seconds, rejects one extra sample and container mismatches', mac, async t => {
  const { upload, saved, dir } = activate(t)
  const wav = silentWav(5 * 44100)
  const valid = await upload('review', 'limit.WAV', wav)
  assert.equal(valid.status, 200)
  const clip = (await valid.json()).selected.review
  const long = await upload('review', 'long.wav', silentWav(5 * 44100 + 1))
  assert.deepEqual(await long.json(), { error: 'tooLong' })
  const renamed = await upload('review', 'disguised.mp3', wav)
  assert.deepEqual(await renamed.json(), { error: 'invalidAudio' })
  assert.deepEqual(saved.review, clip)
  assert.deepEqual(readdirSync(join(dir, 'dsh-session-sounds')), [`${clip.id}.wav`])
})

test('the panel request code round-trips Unicode filenames, binary audio and JSON changes with the host', mac, async t => {
  const built = await build({
    entryPoints: [fileURLToPath(new URL('../src/client/api.ts', import.meta.url))], write: false, bundle: true, format: 'esm',
  })
  const { requestSettings } = await import(`data:text/javascript;base64,${Buffer.from(built.outputFiles[0].contents).toString('base64')}`)
  const { request, dir, saved } = activate(t)
  const fetch = t.mock.fn((url, init) => {
    assert.equal(url, ENDPOINT)
    assert.equal(init.credentials, 'same-origin')
    return request(init)
  })
  const original = globalThis.__DSH_TRANSPORT__
  globalThis.__DSH_TRANSPORT__ = { fetch }
  t.after(() => {
    if (original) globalThis.__DSH_TRANSPORT__ = original
    else delete globalThis.__DSH_TRANSPORT__
  })
  const signal = new AbortController().signal
  assert.deepEqual((await requestSettings({ action: 'list' }, signal)).selected, DEFAULTS)
  const source = join(dir, 'source.m4a')
  childProcess.execFileSync('/usr/bin/afconvert', ['-f', 'm4af', '-d', 'aac', '/System/Library/Sounds/Ping.aiff', source], { timeout: 5000 })
  const file = new File([readFileSync(source)], '提示 🎧 100%.m4a')
  const upload = { action: 'import', scene: 'approval', file }
  const result = await requestSettings(upload, signal)
  assert.equal(result.selected.approval.name, file.name)
  assert.deepEqual(saved.approval, result.selected.approval)
  assert.equal((await requestSettings({ action: 'set', scene: 'approval', sound: 'default' }, signal)).selected.approval, 'Ping')
  assert.deepEqual(readdirSync(join(dir, 'dsh-session-sounds')), [])
  await assert.rejects(requestSettings({ ...upload, file: new File(['bytes'], 'x.txt') }, signal), /invalidAudio/)
  await assert.rejects(requestSettings({ ...upload, file: new File([Buffer.alloc(MAX_BYTES + 1)], 'x.mp3') }, signal), /tooLarge/)
  assert.equal(fetch.mock.callCount(), 3)
  await assert.rejects(requestSettings({ ...upload, file: new File(['bad'], 'x.wav') }, signal), /invalidAudio/)
  assert.equal(fetch.mock.callCount(), 4)
})

test('re-importing the same MP3 shares a single WAV and repairs a missing copy', mac, async t => {
  const { dir, upload, saved } = activate(t)
  // Twenty silent MPEG-1 Layer III frames at 128 kb/s, 44.1 kHz.
  const silence = Buffer.alloc(417 * 20)
  for (let offset = 0; offset < silence.length; offset += 417) silence.writeUInt32BE(0xfffb9000, offset)
  assert.equal((await upload('review', 'short.mp3', silence)).ok, true)
  const { id } = saved.review
  const folder = join(dir, 'dsh-session-sounds')
  assert.equal((await upload('approval', 'short.mp3', silence)).ok, true)
  assert.equal(saved.approval.id, id)
  assert.deepEqual(readdirSync(folder), [`${id}.wav`])
  unlinkSync(join(folder, `${id}.wav`))
  const repaired = await upload('approval', 'short.mp3', silence)
  assert.deepEqual((await repaired.json()).missing, [])
  assert.deepEqual(readdirSync(folder), [`${id}.wav`])
})

test('cancelling a preview reaches the native player and allows another preview', async t => {
  const { played, run } = activate(t)
  const controller = new AbortController()
  const op = { action: 'preview', scene: 'review' }
  const result = run(op, controller.signal)
  assert.equal(played.length, 1)
  controller.abort()
  assert.equal(played[0].signal.aborted, true)
  played[0].done(controller.signal.reason)
  await assert.rejects(result, { name: 'AbortError' })
  const retry = run(op)
  assert.equal(played.length, 2)
  played[1].done(null)
  assert.equal((await retry).ok, true)
})
