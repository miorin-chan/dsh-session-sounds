import assert from 'node:assert/strict'
import childProcess from 'node:child_process'
import fs, { mkdtempSync, readFileSync, readdirSync, rmSync, unlinkSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { ENDPOINT, MAX_BYTES, SCENES } from '../lib/sounds.js'

const DEFAULTS = { completed: 'Blow', subagent: 'mute', question: 'Submarine', review: 'Submarine', approval: 'Bottle' }
const osascript = '/usr/bin/osascript'
const windows = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const media = 'C:\\Windows\\Media'
const stereo = '/usr/share/sounds/freedesktop/stereo'
const mac = { skip: process.platform !== 'darwin' }
let activation = 0

const root = { header: {} }
const child = { header: { origin: 'subagent' } }
const rootTurn = { type: 'turn/end', data: { reason: { kind: 'completed' } } }
const questions = 'user-questions/request'
const approval = 'approval/request'

// Only redirect the system directories. Exercise the actual signature checks
// on tiny fixtures and keep the profile's file operations on the real filesystem.
function systemFixtures(t, platform, player, files) {
  const folder = mkdtempSync(join(tmpdir(), 'dsh-sound-fixtures-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  const paths = platform === 'win32' ? win32 : posix
  const mapped = new Map()
  for (const [directory, names] of Object.entries(files)) {
    for (const name of names) {
      if (name.endsWith('/')) continue
      const header = name === 'corrupt.wav' ? 'not an audio file' : name.endsWith('.aiff') ? 'FORM0000AIFF' :
        /\.og[ag]$/.test(name) ? 'OggS' : 'RIFF0000WAVE'
      const path = join(folder, String(mapped.size))
      fs.writeFileSync(path, name === 'empty.wav' ? '' : header + '000000000000')
      mapped.set(paths.join(directory, name), path)
    }
  }
  t.mock.method(fs, 'accessSync', path => { if (path !== player) throw Error('not installed') })
  t.mock.method(fs, 'readdirSync', path => (files[path] ?? []).map(name => ({
    name: name.replace(/\/$/, ''), isFile: () => !name.endsWith('/'), isDirectory: () => name.endsWith('/'), isSymbolicLink: () => false,
  })))
  for (const method of ['statSync', 'openSync']) {
    const original = fs[method]
    t.mock.method(fs, method, (path, ...args) => {
      if (mapped.has(path) && paths.basename(path) === 'unreadable.wav') throw Error('read denied')
      return original(mapped.get(path) ?? path, ...args)
    })
  }
  return mapped
}

async function activate(t, { platform = 'darwin', profile = 'desktop', electron = '44.7.0', overrides = {}, rejectSave = false, acpSessions = undefined,
  player = '/usr/bin/afplay', files = platform === 'darwin' && mac.skip ? {
    '/System/Library/Sounds': ['Blow.aiff', 'Submarine.aiff', 'Bottle.aiff', 'Basso.aiff', 'Tink.aiff', 'Pop.aiff'],
  } : undefined,
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dsh-sounds-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const originals = [
    [process, 'platform', Object.getOwnPropertyDescriptor(process, 'platform')],
    [process.versions, 'electron', Object.getOwnPropertyDescriptor(process.versions, 'electron')],
  ]
  Object.defineProperty(process, 'platform', { value: platform })
  Object.defineProperty(process.versions, 'electron', { value: electron || undefined, configurable: true })
  const systemRoot = process.env.SystemRoot
  if (platform === 'win32') process.env.SystemRoot = 'C:\\Windows'
  t.after(() => {
    if (systemRoot === undefined) delete process.env.SystemRoot
    else process.env.SystemRoot = systemRoot
    for (const [object, key, descriptor] of originals) {
      if (descriptor) Object.defineProperty(object, key, descriptor)
      else delete object[key]
    }
  })
  const fixtures = files && systemFixtures(t, platform, player, files)
  const { apply, Config } = await import(`../index.js?activation=${++activation}`)
  const played = []
  const nativeExec = childProcess.execFile
  t.mock.method(childProcess, 'execFile', (file, args, options, done) => {
    if (file !== player && file !== osascript) {
      assert.ok(['/usr/bin/afinfo', '/usr/bin/afconvert'].includes(file))
      return nativeExec(file, args, options, done)
    }
    assert.equal(options.timeout, 6000)
    if (file === osascript) {
      assert.equal(platform, 'darwin')
      assert.deepEqual(args.slice(0, 3), ['-l', 'JavaScript', '-e'])
    } else if (platform !== 'win32') assert.equal(args.length, 1)
    const sound = platform === 'win32' ? options.env.DSH_SESSION_SOUND : file === osascript ? args[4] : args[0]
    const processHandle = { sound, file, args, done, signal: options.signal, hidden: options.windowsHide }
    played.push(processHandle)
    return processHandle
  })
  const listeners = new Map()
  const cleanups = []
  const saved = { ...overrides }
  const defaults = Config({})
  const fields = Object.fromEntries(SCENES.map(scene => [scene, { get: () => saved[scene] ?? defaults[scene].get() }]))
  let route, tool
  const ctx = {
    acpSessions,
    profileContext: { name: profile, dir },
    settings: {
      configure(options) { assert.equal(options.auto, false); return () => {} },
      async update(ns, patch) {
        assert.equal(ns, 'dsh-session-sounds')
        if (rejectSave) throw Error('read-only')
        Config({ ...saved, ...patch })
        Object.assign(saved, patch)
      },
      async mutate(ns, ops) {
        assert.equal(ns, 'dsh-session-sounds')
        assert.deepEqual(ops, [{ op: 'unset', path: [ops[0].path[0]] }])
        if (rejectSave) throw Error('read-only')
        delete saved[ops[0].path[0]]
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
  const command = (input, signal?) => request({ method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(input) })
  const upload = (scene, name, body, signal) => request({
    method: 'POST', signal, body,
    headers: { 'content-type': 'application/octet-stream', 'x-sound-scene': scene, 'x-sound-name': encodeURIComponent(name) },
  })
  const run = (input, signal = new AbortController().signal) => tool.execute(input, { signal })
  return { Config, fixtures, listeners, played, request, command, upload, run, saved, dir, tool, dispose: () => cleanups.forEach(cleanup => cleanup()) }
}

test('unknown desktop systems have no audio hooks or tool', async t => {
  const { listeners, request, tool } = await activate(t, { platform: 'freebsd' })
  assert.equal(listeners.size, 0)
  assert.equal(tool, undefined)
  assert.deepEqual(await (await request()).json(), { error: 'unsupported' })
})

const webHosts = [
  { platform: 'darwin', sound: '/System/Library/Sounds/Blow.aiff' },
  { platform: 'linux', player: '/usr/bin/paplay', files: { [stereo]: ['complete.oga'] }, sound: `${stereo}/complete.oga` },
  { platform: 'win32', player: windows, files: { [media]: ['Windows Notify.wav'] }, sound: `${media}\\Windows Notify.wav` },
]
for (const { sound, ...host } of webHosts) {
  // The CLI bundled with Desktop runs on Electron. A separately installed CLI runs on Node.
  for (const electron of ['44.7.0', '']) {
    test(`${host.platform} Web host on ${electron ? 'Electron' : 'Node'} alerts and offers settings like Desktop`, async t => {
      const { listeners, request, tool, played } = await activate(t, { ...host, electron, profile: 'web' })
      assert.ok(tool)
      assert.equal((await (await request()).json()).error, undefined)
      listeners.get('session/event')(root, { type: 'turn/end', data: { reason: { kind: 'aborted' } } })
      assert.equal(played.length, 0)
      listeners.get('session/event')(root, rootTurn)
      assert.deepEqual(played.map(player => player.sound), [sound])
    })
  }
}

test('plays Blow on top-level completion and coalesces concurrent playback', async t => {
  const { listeners, played } = await activate(t)
  const emit = listeners.get('session/event')
  emit(child, rootTurn)
  emit(root, { type: 'assistant/message' })
  for (const kind of ['aborted', 'error', 'interrupted', 'forked', 'max-tokens']) {
    emit(root, { type: 'turn/end', data: { reason: { kind } } })
  }
  assert.equal(played.length, 0)
  emit(root, rootTurn)
  emit(root, rootTurn)
  assert.deepEqual(played.map(player => player.sound), ['/System/Library/Sounds/Blow.aiff'])
  played[0].done(null)
  emit(root, rootTurn)
  assert.equal(played.length, 2)
})

test('subagent completion stays muted by default and plays only its own alert when selected', async t => {
  const { listeners, played, run, command, saved } = await activate(t)
  const emit = listeners.get('session/event')
  emit(child, rootTurn)
  assert.equal(played.length, 0)
  const set = { action: 'set', scene: 'subagent', sound: 'Tink' }
  assert.equal((await command(set)).ok, true)
  assert.deepEqual(saved, { subagent: 'Tink' })
  emit(child, rootTurn)
  assert.deepEqual(played.map(player => player.sound), ['/System/Library/Sounds/Tink.aiff'])
  played[0].done(null)
  emit(root, rootTurn)
  assert.equal(played[1].sound, '/System/Library/Sounds/Blow.aiff')
  played[1].done(null)
  assert.equal((await run({ ...set, sound: 'default' })).selected.subagent, 'mute')
  assert.deepEqual(saved, {})
})

test('turns started only by subagent messages do not report main-session completion', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { listeners, played, run } = await activate(t)
  const emit = listeners.get('session/event')
  for (const kind of ['agent-message', 'subagent-settled']) {
    emit(root, { type: 'turn/start', data: { turn: 1 } })
    emit(root, { type: 'user/message', data: { source: { kind } } })
    emit(root, rootTurn)
  }
  assert.equal(played.length, 0)
  emit(root, { type: 'turn/start', data: { turn: 2 } })
  emit(root, { type: 'user/message', data: { source: { kind: 'user' } } })
  emit(root, { type: 'user/message', data: { source: { kind: 'agent-message' } } })
  emit(root, rootTurn)
  assert.equal(played[0].sound, '/System/Library/Sounds/Blow.aiff')
  played[0].done(null)
  assert.equal((await run({ action: 'set', scene: 'subagent', sound: 'Tink' })).selected.subagent, 'Tink')
  emit(root, { type: 'turn/start', data: { turn: 3 } })
  emit(root, { type: 'user/message', data: { source: { kind: 'subagent-settled' } } })
  emit(root, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  assert.equal(played.length, 1)
})

test('plays Submarine for questions and reviews, Bottle for approvals, and forwards results', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { listeners, played } = await activate(t)
  for (const [event, kind, name] of [[questions, undefined, 'Submarine'], [questions, 'plan-review', 'Submarine'], [approval, undefined, 'Bottle']]) {
    const response = Promise.withResolvers()
    const result = listeners.get(event)({ questions: [{ intent: { kind } }] }, () => response.promise)
    const previousCount = played.length
    t.mock.timers.tick(249)
    assert.equal(played.length, previousCount)
    t.mock.timers.tick(1)
    assert.equal(played.length, previousCount + 1)
    assert.equal(played.at(-1).sound, `/System/Library/Sounds/${name}.aiff`)
    played.at(-1).done(null)
    const reply = { result: event }
    response.resolve(reply)
    assert.equal(await result, reply)
  }
})

function acpFeed() {
  const views = new Map()
  const listeners = new Set<(change: object) => void>()
  const publish = change => listeners.forEach(listener => listener(change))
  return {
    views, listeners,
    listSummaries: () => [...views.values()],
    getConversation: id => views.get(id),
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    update(id, pending) {
      views.set(id, { id, live: true, cancelling: false, ...pending })
      publish({ kind: 'conversation', id, immediate: true })
    },
    refresh() { publish({ kind: 'state', immediate: true }) },
  }
}

test('ACP approvals and questions alert independently after 250 ms, once per request across refreshes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const acpSessions = acpFeed()
  const { played, saved, dispose } = await activate(t, { acpSessions, overrides: { question: 'Tink' } })
  const item = { requestId: 'same', at: Date.now() }
  const pending = { pendingPermissions: [item], pendingQuestions: [item] }
  acpSessions.update('a', pending)
  t.mock.timers.tick(200)
  acpSessions.update('a', pending)
  acpSessions.refresh()
  t.mock.timers.tick(49)
  assert.equal(played.length, 0)
  t.mock.timers.tick(1)
  assert.deepEqual(played.map(p => p.sound).sort(), ['/System/Library/Sounds/Bottle.aiff', '/System/Library/Sounds/Tink.aiff'])
  for (const sound of played) sound.done(null)
  acpSessions.update('a', pending)
  acpSessions.refresh()
  t.mock.timers.tick(500)
  assert.equal(played.length, 2)
  saved.question = 'mute'
  acpSessions.update('b', { pendingPermissions: [{ ...item, at: Date.now() }], pendingQuestions: [{ ...item, at: Date.now() }] })
  t.mock.timers.tick(250)
  assert.deepEqual(played.slice(2).map(p => p.sound), ['/System/Library/Sounds/Bottle.aiff'])
  dispose()
  assert.equal(acpSessions.listeners.size, 0)
})

test('ACP settlements, cancellation, slow archive notifications and unloading silence pending alerts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const acpSessions = acpFeed()
  const { played, dispose } = await activate(t, { acpSessions })
  const pending = { pendingPermissions: [{ requestId: 'p', at: Date.now() }], pendingQuestions: [{ requestId: 'q', at: Date.now() }] }
  for (const id of ['settle', 'cancel', 'archive', 'handoff', 'release']) acpSessions.update(id, pending)
  t.mock.timers.tick(249)
  acpSessions.update('settle', {})
  acpSessions.update('cancel', { ...pending, cancelling: true })
  // ACP clears requests before awaiting shutdown and notifying subscribers.
  acpSessions.views.delete('archive')
  acpSessions.update('handoff', { ...pending, handoffPending: true })
  acpSessions.update('release', { ...pending, released: true })
  t.mock.timers.tick(1)
  assert.equal(played.length, 0)
  acpSessions.update('settle', { pendingPermissions: [{ requestId: 'replacement', at: Date.now() }] })
  t.mock.timers.tick(250)
  assert.deepEqual(played.map(p => p.sound), ['/System/Library/Sounds/Bottle.aiff'])
  played[0].done(null)
  acpSessions.update('new', { pendingQuestions: [{ requestId: 'new', at: Date.now() }] })
  dispose()
  t.mock.timers.tick(500)
  assert.equal(played.length, 1)
  assert.equal(acpSessions.listeners.size, 0)
})

test('a failed ACP deadline check stays silent without interrupting native requests', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const acpSessions = acpFeed()
  const { played, listeners, dispose } = await activate(t, { acpSessions })
  const response = Promise.withResolvers()
  const result = listeners.get(questions)({ questions: [{}] }, () => response.promise)
  acpSessions.update('a', { pendingPermissions: [{ requestId: 'p', at: Date.now() }] })
  acpSessions.getConversation = () => { throw new Error('companion unavailable') }
  t.mock.timers.tick(250)
  assert.deepEqual(played.map(p => p.sound), ['/System/Library/Sounds/Submarine.aiff'])
  response.resolve('answered')
  assert.equal(await result, 'answered')
  dispose()
})

test('reconnecting to ACP preserves the pending deadline without replaying earlier alerts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000 })
  const acpSessions = acpFeed()
  acpSessions.update('a', { pendingPermissions: [{ requestId: 'old', at: 300 }], pendingQuestions: [{ requestId: 'new', at: 900 }] })
  const { played, dispose } = await activate(t, { acpSessions })
  acpSessions.refresh()
  t.mock.timers.tick(149)
  assert.equal(played.length, 0)
  t.mock.timers.tick(1)
  assert.deepEqual(played.map(p => p.sound), ['/System/Library/Sounds/Submarine.aiff'])
  played[0].done(null)
  t.mock.timers.tick(500)
  assert.equal(played.length, 1)
  dispose()
})

test('quickly settled and aborted requests stay silent, and unload cancels pending audio', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { listeners, played, dispose } = await activate(t)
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
  assert.equal(played[0].signal.aborted, true)
  response.resolve('finished')
  assert.deepEqual(await Promise.all([pending, cancelled]), ['finished', 'finished'])
})

test('volatile defaults, system sounds, mute and local IDs reject arbitrary paths and invalid names', async t => {
  const { Config } = await activate(t)
  const config = Config({})
  for (const scene of SCENES) assert.equal(config[scene].get(), DEFAULTS[scene])
  const clip = { id: 'a'.repeat(64), name: '回声.MP3' }
  assert.deepEqual(Config({ review: clip }).review.get(), clip)
  assert.equal(Config({ completed: 'Tink' }).completed.get(), 'Tink')
  assert.equal(Config({ approval: 'mute' }).approval.get(), 'mute')
  assert.equal(Config({ review: 'Windows Ding' }).review.get(), 'Windows Ding')
  for (const bad of ['/tmp/alert.wav', 'C:\\test.wav', '..', 'default', '', clip.id, { ...clip, name: '../alert.wav' }, { ...clip, id: '../f' }]) {
    assert.throws(() => Config({ review: bad }), /\$\.review/)
  }
})

test('chooses by intent, merges the two approval channels, and leaves muted scenes silent', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { listeners, played } = await activate(t, { overrides: {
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
  const { run, command, request, listeners, played, saved, tool } = await activate(t)
  assert.equal(tool.name, 'session_sounds')
  const state = await (await request()).json()
  assert.deepEqual(state.selected, DEFAULTS)
  assert.deepEqual(state.defaults, DEFAULTS)
  assert.equal(state.wavOnly, false)
  assert.deepEqual((await run({ action: 'list' })).selected, DEFAULTS)
  const mute = { action: 'set', scene: 'completed', sound: 'mute' }
  assert.equal((await command(mute)).ok, true)
  listeners.get('session/event')(root, rootTurn)
  assert.equal(played.length, 0)
  assert.equal((await run({ action: 'list' })).selected.completed, 'mute')
  for (const bad of [{ ...mute, scene: '__proto__' }, { ...mute, sound: '/tmp/ding.wav' }, { ...mute, sound: 'Other' }, { action: 'import' }]) {
    const result = await run(bad)
    assert.equal(result.ok, false)
    const response = await command(bad)
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: result.error })
  }
  assert.deepEqual(saved, { completed: 'mute' })
  assert.equal(played.length, 0)
})

test('preview and notifications use the same system sound and a reset only changes its own scene', async t => {
  const { run, command, request, listeners, played, saved } = await activate(t, { overrides: { review: 'mute' } })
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
  assert.deepEqual(saved, { review: 'mute' })
})

test('restore clears an explicit choice equal to the new default, preserving the other scenes', async t => {
  const { saved, run } = await activate(t, { overrides: DEFAULTS })
  const result = await run({ action: 'set', scene: 'question', sound: 'default' })
  assert.deepEqual(result.selected, DEFAULTS)
  assert.deepEqual(saved, { completed: 'Blow', subagent: 'mute', review: 'Submarine', approval: 'Bottle' })
})

test('Windows offers local WAV names, resolves foreign choices without saving, and uses a fixed PowerShell command', async t => {
  const unusual = "An alert's $tone (2)"
  const overrides = { completed: 'Blow', question: 'Submarine', review: 'mute', approval: 'Bottle' }
  const { run, saved, request, command, played, listeners, Config } = await activate(t, {
    platform: 'win32', player: windows, overrides,
    files: { [media]: [
      'Windows Notify.wav', 'Windows User Account Control.wav', 'Windows Ding.WAV', `${unusual}.wav`,
      'Blow.aiff', 'ignored.mp3', 'mute.wav', 'default.wav', 'subdir.wav/', 'a'.repeat(64) + '.wav',
    ] },
  })
  const state = await (await request()).json()
  assert.deepEqual(state.systems, [unusual, 'Windows Ding', 'Windows Notify', 'Windows User Account Control'])
  assert.deepEqual(state.defaults, {
    completed: 'Windows Notify', subagent: 'mute', question: 'Windows Ding',
    review: 'Windows Ding', approval: 'Windows User Account Control',
  })
  assert.deepEqual(state.selected, { ...state.defaults, review: 'mute' })
  assert.deepEqual(state.fallback, ['completed', 'question', 'approval'])
  assert.equal(state.wavOnly, true)
  assert.deepEqual(saved, overrides)
  const config = Config(overrides)
  assert.equal(config.completed.get(), 'Blow')
  const list = await run({ action: 'list' })
  assert.deepEqual(list.defaults, state.defaults)
  assert.deepEqual(list.selected, state.selected)
  assert.deepEqual(list.systems, state.systems)
  assert.doesNotMatch(JSON.stringify(list), /Blow|Submarine|Bottle|\\\\Media/)
  listeners.get('session/event')(root, rootTurn)
  assert.equal(played[0].sound, `${media}\\Windows Notify.wav`)
  played[0].done(null)
  for (const sound of ['Blow', 'missing', '../file', `${media}\\Windows Ding.WAV`]) {
    assert.deepEqual(await run({ action: 'set', scene: 'completed', sound }), { ok: false, error: 'missing' })
  }
  assert.deepEqual(saved, overrides)
  const set = { action: 'set', scene: 'completed', sound: unusual }
  assert.equal((await command(set)).ok, true)
  const preview = run({ action: 'preview', scene: 'completed' })
  assert.equal(played[1].sound, `${media}\\${unusual}.wav`)
  assert.equal(played[1].file, windows)
  assert.equal(played[1].hidden, true)
  assert.deepEqual(played[1].args, played[0].args)
  assert.match(played[1].args.at(-1), /SoundPlayer.*\$env:DSH_SESSION_SOUND.*PlaySync/)
  assert.ok(!played[1].args.join(' ').includes(unusual))
  played[1].done(null)
  assert.equal((await preview).ok, true)
  listeners.get('session/event')(root, rootTurn)
  assert.equal(played[2].sound, played[1].sound)
  const reset = await run({ ...set, sound: 'default' })
  assert.deepEqual(reset.selected, state.selected)
  assert.deepEqual(reset.fallback, ['question', 'approval'])
  assert.deepEqual(saved, { question: 'Submarine', review: 'mute', approval: 'Bottle' })
})

test('unreadable, damaged and removed sounds cannot be selected, even after startup', async t => {
  const { fixtures, run, listeners, played, saved } = await activate(t, {
    platform: 'win32', player: windows, overrides: { completed: 'Windows Notify' },
    files: { [media]: ['Windows Notify.wav', 'ding.wav', 'corrupt.wav', 'empty.wav', 'unreadable.wav'] },
  })
  assert.deepEqual((await run({ action: 'list' })).systems, ['Windows Notify', 'ding'])
  unlinkSync(fixtures.get(`${media}\\Windows Notify.wav`))
  listeners.get('session/event')(root, rootTurn)
  assert.equal(played[0].sound, `${media}\\ding.wav`)
  const state = await run({ action: 'list' })
  assert.deepEqual(state.systems, ['ding'])
  assert.equal(state.defaults.completed, 'ding')
  assert.equal(state.selected.completed, 'ding')
  const set = { action: 'set', scene: 'question', sound: 'Windows Notify' }
  assert.deepEqual(await run(set), { ok: false, error: 'missing' })
  assert.deepEqual(saved, { completed: 'Windows Notify' })
  unlinkSync(fixtures.get(`${media}\\ding.wav`))
  assert.deepEqual((await run({ action: 'list' })).systems, [])
  listeners.get('session/event')(root, rootTurn)
  assert.equal(played.length, 1)
})

for (const player of ['/usr/bin/pw-play', '/usr/bin/paplay', '/usr/bin/aplay']) {
  test(`Linux filters installed themes for ${player} and uses the same files for preview and alerts`, async t => {
    const wavOnly = player.endsWith('/aplay')
    const { run, request, played, listeners, saved } = await activate(t, {
      platform: 'linux', player, overrides: { completed: 'Windows Notify', review: 'mute' },
      files: {
        '/usr/share/sounds': ['example/', 'freedesktop/', 'not-a-sound'],
        [stereo]: ['complete.oga', 'message.ogg', 'dialog-question.oga', 'bell.wav', 'Submarine.aiff'],
        '/usr/share/sounds/example/stereo': ['alert.wav', 'bell.wav', 'skip.mp3'],
      },
    })
    const state = await (await request()).json()
    assert.deepEqual(state.systems, wavOnly ? ['alert', 'bell'] : ['alert', 'bell', 'complete', 'dialog-question', 'message'])
    assert.deepEqual(state.defaults, wavOnly
      ? { completed: 'bell', subagent: 'mute', question: 'bell', review: 'bell', approval: 'bell' }
      : { completed: 'complete', subagent: 'mute', question: 'message', review: 'message', approval: 'dialog-question' })
    assert.deepEqual(state.fallback, ['completed'])
    assert.deepEqual(state.missing, [])
    assert.equal(state.selected.review, 'mute')
    assert.deepEqual(saved, { completed: 'Windows Notify', review: 'mute' })
    listeners.get('session/event')(root, rootTurn)
    assert.equal(played[0].file, player)
    assert.equal(played[0].sound, `${stereo}/${wavOnly ? 'bell.wav' : 'complete.oga'}`)
    played[0].done(null)
    const set = { action: 'set', scene: 'completed', sound: 'alert' }
    assert.equal((await run(set)).selected.completed, 'alert')
    const preview = run({ action: 'preview', scene: 'completed' })
    assert.equal(played[1].sound, '/usr/share/sounds/example/stereo/alert.wav')
    played[1].done(null)
    assert.equal((await preview).ok, true)
    listeners.get('session/event')(root, rootTurn)
    assert.equal(played[2].sound, played[1].sound)
  })
}

for (const platform of ['linux', 'win32']) {
  test(`${platform} without a player has no hooks and reports the missing dependency`, async t => {
    const { listeners, tool, request } = await activate(t, { platform, player: '', files: {} })
    assert.equal(listeners.size, 0)
    assert.equal(tool, undefined)
    assert.deepEqual(await (await request()).json(), { error: 'noPlayer' })
  })

  test(`${platform} with no system sounds stays muted but supports validated local PCM clips`, async t => {
    const { request, run, listeners, played, upload, saved, dir } = await activate(t, {
      platform, player: platform === 'linux' ? '/usr/bin/paplay' : windows, files: {},
    })
    const state = await (await request()).json()
    assert.deepEqual(state.systems, [])
    assert.deepEqual(state.defaults, { completed: 'mute', subagent: 'mute', question: 'mute', review: 'mute', approval: 'mute' })
    assert.deepEqual(state.selected, state.defaults)
    listeners.get('session/event')(root, rootTurn)
    assert.equal(played.length, 0)
    const wav = silentWav(44100 * 5)
    const clip = (await (await upload('completed', 'tone.WAV', wav)).json()).selected.completed
    assert.match(clip.id, /^[a-f0-9]{64}$/)
    const path = join(dir, 'dsh-session-sounds', `${clip.id}.wav`)
    assert.deepEqual(readFileSync(path), wav)
    const malformed = silentWav(16)
    malformed.writeUInt32LE(1, 28)
    for (const [name, bytes, error] of [
      ['tone.mp3', wav, 'invalidAudio'], ['tone.wav', Buffer.from('RIFF'), 'invalidAudio'],
      ['damaged.wav', malformed, 'invalidAudio'], ['long.wav', silentWav(44100 * 5 + 1), 'tooLong'],
    ]) {
      assert.deepEqual(await (await upload('completed', name, bytes)).json(), { error })
      assert.deepEqual(saved, { completed: clip })
    }
    listeners.get('session/event')(root, rootTurn)
    assert.equal(played[0].sound, path)
    played[0].done(null)
    assert.equal((await run({ action: 'set', scene: 'completed', sound: 'default' })).selected.completed, 'mute')
    assert.deepEqual(saved, {})
    assert.deepEqual(readdirSync(join(dir, 'dsh-session-sounds')), [])
  })
}

test('rejects invalid scenes, wrong extensions, traversal, empty and oversized uploads before saving', async t => {
  const { upload, request, saved, dir } = await activate(t)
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

test('Mac previews use afplay if the script runner is unavailable', async t => {
  const { played, run } = await activate(t, { files: { '/System/Library/Sounds': ['Blow.aiff'] } })
  const preview = run({ action: 'preview', scene: 'completed' })
  assert.equal(played[0].file, '/usr/bin/afplay')
  assert.deepEqual(played[0].args, ['/System/Library/Sounds/Blow.aiff'])
  played[0].done(null)
  assert.ok((await preview).ok)
})

// Exercise the actual macOS audio decoder without sending sound to an output device.
test('Mac previews skip only quiet system tails, keeping later sounds and full imported clips', mac, async t => {
  const { dir, played, run, listeners, upload } = await activate(t)
  const preview = run({ action: 'preview', scene: 'completed' })
  assert.equal(played[0].file, osascript)
  const script = played[0].args[3]
  assert.deepEqual(played[0].args.slice(4), ['/System/Library/Sounds/Blow.aiff', 'system'])
  assert.ok(!script.includes(played[0].sound))
  played[0].done(null)
  assert.ok((await preview).ok)
  listeners.get('session/event')(root, rootTurn)
  assert.equal(played[1].file, '/usr/bin/afplay')
  played[1].done(null)

  const samples = silentWav(44100)
  samples.writeInt16LE(10000, 44 + 4410 * 2)
  samples.writeInt16LE(-1000, 44 + 26460 * 2) // Another sound at 600 ms after a pause.
  samples.writeInt16LE(10, 44 + 42000 * 2) // Below -60 dBFS.
  assert.ok((await upload('review', 'my clip.wav', samples)).ok)
  const imported = run({ action: 'preview', scene: 'review' })
  assert.equal(played[2].file, osascript)
  assert.equal(played[2].args[3], script)
  assert.equal(played[2].args[5], 'full')
  played[2].done(null)
  assert.ok((await imported).ok)

  // Run the native analysis in isolation. Never open an output device in a unit test.
  const silent = join(dir, 'silent.wav')
  fs.writeFileSync(silent, silentWav(44100))
  const measure = `function run(argv) {
    const url = $.NSURL.fileURLWithPath(argv[0])
    return JSON.stringify([previewEnd(url, 'system', 1), previewEnd(url, 'full', 1),
      previewEnd($.NSURL.fileURLWithPath(argv[1]), 'system', 1)])
  }`
  const output = childProcess.execFileSync(osascript, ['-l', 'JavaScript', '-e', script, '-e', measure, played[2].sound, silent],
    { timeout: 5000, encoding: 'utf8' })
  const [system, full, quiet] = JSON.parse(output)
  assert.ok(system >= 0.68 && system < 0.71, `unexpected end ${system}`)
  assert.equal(full, 1)
  assert.equal(quiet, 1)
})

test('imports, shares, previews and releases only the last reference to a local copy', mac, async t => {
  const { upload, run, request, command, played, dir, listeners } = await activate(t)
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
  const { upload, request, run, listeners, played, dir, saved } = await activate(t)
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
  const { upload, saved, dir } = await activate(t, { rejectSave: true, overrides: { approval: 'Pop' } })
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
  const { upload, saved, dir } = await activate(t)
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
  const { request, dir, saved } = await activate(t)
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
  assert.equal((await requestSettings({ action: 'set', scene: 'approval', sound: 'default' }, signal)).selected.approval, 'Bottle')
  assert.deepEqual(readdirSync(join(dir, 'dsh-session-sounds')), [])
  await assert.rejects(requestSettings({ ...upload, file: new File(['bytes'], 'x.txt') }, signal), /invalidAudio/)
  await assert.rejects(requestSettings({ ...upload, file: new File([Buffer.alloc(MAX_BYTES + 1)], 'x.mp3') }, signal), /tooLarge/)
  assert.equal(fetch.mock.callCount(), 3)
  await assert.rejects(requestSettings({ ...upload, file: new File(['bad'], 'x.wav') }, signal), /invalidAudio/)
  assert.equal(fetch.mock.callCount(), 4)

  const cancel = new AbortController()
  const preview = requestSettings({ action: 'preview', scene: 'review' }, cancel.signal)
  cancel.abort()
  await assert.rejects(preview, { name: 'AbortError' })
})

test('re-importing the same MP3 shares a single WAV and repairs a missing copy', mac, async t => {
  const { dir, upload, saved } = await activate(t)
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

test('cancelling before playback starts returns no content instead of a save error', async t => {
  const { command, played, saved } = await activate(t)
  for (const early of [true, false]) {
    const cancel = new AbortController()
    if (early) cancel.abort()
    const request = command({ action: 'preview', scene: 'review' }, cancel.signal)
    if (!early) cancel.abort()
    const result = await request
    assert.equal(result.status, 204)
    assert.equal(result.body, null)
  }
  assert.equal(played.length, 0)
  assert.deepEqual(saved, {})
})

test('cancelling a preview reaches the native player and allows another preview', async t => {
  const { played, run } = await activate(t)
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

test('switching between scenes sharing a sound replaces the preview before transport cancellation arrives', async t => {
  const { command, played, listeners, saved } = await activate(t, { overrides: { completed: 'Submarine' } })
  const old = new AbortController()
  const first = command({ action: 'preview', scene: 'question' }, old.signal)
  await new Promise(resolve => setImmediate(resolve))
  const second = command({ action: 'preview', scene: 'review' })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(played.length, 2)
  assert.equal(played[0].signal.aborted, true)
  assert.equal(played[0].sound, played[1].sound)
  old.abort()
  played[0].done(new Error('stopped'))
  assert.ok((await first).ok)
  listeners.get('session/event')(root, rootTurn)
  assert.equal(played.length, 2, 'a late callback cannot clear the replacement')
  assert.equal(played[1].signal.aborted, false)
  played[1].done(null)
  assert.ok((await second).ok)
  assert.deepEqual(saved, { completed: 'Submarine' })
})

test('switching to another sound cancels the preview but leaves unrelated notifications alone', async t => {
  const { played, listeners, run } = await activate(t)
  listeners.get('session/event')(root, rootTurn)
  const first = run({ action: 'preview', scene: 'question' })
  const second = run({ action: 'preview', scene: 'approval' })
  assert.equal(played[1].signal.aborted, true)
  assert.equal(played[0].signal.aborted, false)
  assert.equal(played[2].signal.aborted, false)
  played[1].done(new Error('superseded'))
  played[0].done(null)
  played[2].done(null)
  assert.equal((await first).ok, true)
  assert.equal((await second).ok, true)
})

test('previewing an active alert restarts it once and still coalesces repeated notifications', async t => {
  const { listeners, played, run } = await activate(t)
  const notify = () => listeners.get('session/event')(root, rootTurn)
  notify()
  const preview = run({ action: 'preview', scene: 'completed' })
  assert.equal(played[0].signal.aborted, true)
  played[0].done(new Error('superseded'))
  notify()
  assert.equal(played.length, 2)
  assert.equal(played[1].signal.aborted, false)
  played[1].done(null)
  assert.equal((await preview).ok, true)
})

test('stopping and immediately replaying works even before the previous process exits', async t => {
  const { played, run } = await activate(t)
  const controller = new AbortController()
  const op = { action: 'preview', scene: 'completed' }
  const first = run(op, controller.signal)
  controller.abort()
  const second = run(op)
  assert.equal(played.length, 2)
  played[0].done(controller.signal.reason)
  played[1].done(null)
  await assert.rejects(first, { name: 'AbortError' })
  assert.equal((await second).ok, true)
})

test('a real player failure is reported, and retry starts a fresh preview', async t => {
  const { played, run } = await activate(t)
  const warn = t.mock.method(console, 'warn', () => {})
  const op = { action: 'preview', scene: 'approval' }
  const first = run(op)
  played[0].done(Object.assign(new Error('playback failed'), { code: 1 }))
  assert.deepEqual(await first, { ok: false, error: 'playFailed' })
  assert.equal(warn.mock.callCount(), 1)
  const retry = run(op)
  played[1].done(null)
  assert.equal((await retry).ok, true)
})
