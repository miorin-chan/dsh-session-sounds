import fs from 'node:fs'
import { extname, posix, win32 } from 'node:path'
import { SYSTEM_NAME, type Defaults, type Scene, type Sound } from '../lib/sounds.js'
import { macPreview } from './mac-preview.js'

const MAC_SOUNDS = '/System/Library/Sounds'
const OSASCRIPT = '/usr/bin/osascript'

const preferred = {
  darwin: { completed: 'Blow', subagent: 'mute', question: 'Submarine', review: 'Submarine', approval: 'Bottle' },
  win32: { completed: 'Windows Notify', subagent: 'mute', question: 'Windows Ding', review: 'Windows Ding', approval: 'Windows User Account Control' },
  linux: { completed: 'complete', subagent: 'mute', question: 'message', review: 'message', approval: 'dialog-question' },
} satisfies Record<string, Defaults>

function entries(directory: string): fs.Dirent[] {
  try { return fs.readdirSync(directory, { withFileTypes: true }) } catch { return [] }
}

function executable(path: string): boolean {
  try { fs.accessSync(path, fs.constants.X_OK); return true } catch { return false }
}

// A theme can contain broken aliases, empty files or disabled sound links.
// Check the container without loading whole clips or starting a decoder.
function readableSound(path: string) {
  try {
    const stat = fs.statSync(path)
    if (!stat.isFile() || stat.size <= 12) return false
    const fd = fs.openSync(path, 'r')
    try {
      const header = Buffer.alloc(12)
      if (fs.readSync(fd, header) !== header.length) return false
      const tag = header.toString('latin1', 0, 4), format = header.toString('latin1', 8)
      switch (extname(path).toLowerCase()) {
        case '.wav': return tag === 'RIFF' && format === 'WAVE'
        case '.oga': case '.ogg': return tag === 'OggS'
        case '.aif': case '.aiff': return tag === 'FORM' && (format === 'AIFF' || format === 'AIFC')
        default: return false
      }
    } finally { fs.closeSync(fd) }
  } catch { return false }
}

// Search system sound themes, preferring the freedesktop theme for duplicate
// event names. Keep the search bounded to the standard layouts.
function themeDirectories(root: string) {
  const themes = entries(root).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()
  const ordered = ['freedesktop', ...themes.filter(name => name !== 'freedesktop')]
  return [...ordered.flatMap(name => [posix.join(root, name, 'stereo'), posix.join(root, name)]),
    posix.join(root, 'gnome/default/alerts'), root]
}

function backend(platform: NodeJS.Platform) {
  if (platform === 'darwin') {
    const player = '/usr/bin/afplay'
    if (executable(player)) return { player, directories: [MAC_SOUNDS], extensions: ['.aiff', '.aif'] }
  }
  if (platform === 'win32') {
    const root = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows'
    const player = win32.join(root, 'System32/WindowsPowerShell/v1.0/powershell.exe')
    if (executable(player)) return { player, directories: [win32.join(root, 'Media')], extensions: ['.wav'] }
  }
  if (platform === 'linux') {
    const player = ['/usr/bin/pw-play', '/usr/bin/paplay', '/usr/bin/aplay'].find(executable)
    if (player) return {
      player, directories: ['/usr/share/sounds', '/usr/local/share/sounds'].flatMap(themeDirectories),
      extensions: player.endsWith('/aplay') ? ['.wav'] : ['.oga', '.ogg', '.wav'],
    }
  }
}

function catalog(platform: keyof typeof preferred, output: NonNullable<ReturnType<typeof backend>>) {
  const files = new Map<string, string>()
  const paths = platform === 'win32' ? win32 : posix
  for (const directory of output.directories) {
    for (const file of entries(directory)) {
      const extension = extname(file.name)
      if (!output.extensions.includes(extension.toLowerCase())) continue
      const name = file.name.slice(0, -extension.length)
      if (files.has(name) || !SYSTEM_NAME.test(name)) continue
      const path = paths.join(directory, file.name)
      if ((file.isFile() || file.isSymbolicLink()) && readableSound(path)) files.set(name, path)
    }
  }
  const systems = [...files.keys()].sort()
  const pick = (...names: string[]) => names.find(name => files.has(name)) ?? systems[0] ?? 'mute'
  const choices = preferred[platform]
  const fallback = platform === 'win32' ? ['Windows Notify', 'Windows Ding', 'notify', 'ding']
    : platform === 'linux' ? ['dialog-information', 'message-new-instant', 'bell'] : ['Glass', 'Ping']
  const defaults: Defaults = {
    completed: pick(choices.completed, ...fallback), subagent: choices.subagent, question: pick(choices.question, ...fallback),
    review: pick(choices.review, ...fallback), approval: pick(choices.approval, ...fallback),
  }
  return { systems, files, defaults }
}

/** Refresh when the panel opens or a sound disappears. Never build a path from a request or setting. */
export function desktopAudio(platform: NodeJS.Platform) {
  if (platform !== 'darwin' && platform !== 'win32' && platform !== 'linux') return
  const output = backend(platform)
  if (!output) return
  const load = () => catalog(platform, output)
  let current = load()
  return {
    platform, player: output.player,
    get systems() { return current.systems },
    get defaults() { return current.defaults },
    refresh() { current = load() },
    file(name: string) { return current.files.get(name) },
    resolve(scene: Scene, sound: Sound) {
      if (typeof sound !== 'string' || sound === 'mute') return sound
      const path = current.files.get(sound)
      if (path && !readableSound(path)) current = load()
      return current.files.has(sound) ? sound : current.defaults[scene]
    },
  }
}

export type DesktopAudio = NonNullable<ReturnType<typeof desktopAudio>>

export function playbackCommand(audio: DesktopAudio, path: string, preview: boolean) {
  if (preview && audio.platform === 'darwin' && executable(OSASCRIPT)) {
    const mode = posix.dirname(path) === MAC_SOUNDS ? 'system' : 'full'
    return { player: OSASCRIPT, args: ['-l', 'JavaScript', '-e', macPreview, path, mode] }
  }
  if (audio.platform !== 'win32') return { player: audio.player, args: [path] }
  // Pass the filename as data, including spaces, quotes and PowerShell metacharacters.
  return {
    player: audio.player,
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      "$ErrorActionPreference = 'Stop'; [System.Media.SoundPlayer]::new($env:DSH_SESSION_SOUND).PlaySync()"],
    env: { ...process.env, DSH_SESSION_SOUND: path },
  }
}
