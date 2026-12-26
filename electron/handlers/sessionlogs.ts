import fs from 'node:fs/promises'
import path from 'node:path'

const DAY = 24 * 3600 * 1000
const CRASH_REPORT = /\.txt$/
const JVM_ERROR = /^hs_err_pid\d+\.log$/

// Holds the time the game last started (ms), so a report can tell this session's files from older ones,
// also after the launcher was closed.
const marker = (gameDir: string) => path.join(gameDir, '.last-launch')

export async function markLaunch(gameDir: string) {
  await fs.writeFile(marker(gameDir), String(Date.now()))
}

export async function lastLaunch(gameDir: string) {
  return Number(await fs.readFile(marker(gameDir), 'utf-8').catch(() => '')) || undefined
}

async function newest(dir: string, pattern: RegExp) {
  const names = (await fs.readdir(dir).catch(() => [])).filter((name) => pattern.test(name))
  const files = await Promise.all(names.map(async (name) => ({ name, path: path.join(dir, name), time: (await fs.stat(path.join(dir, name))).mtimeMs })))
  return files.sort((a, b) => b.time - a.time)[0]
}

// launchedAt: when the session being reported started; unknown until the first launch with a version that marks it.
// maxAge: how old a file from before that may be and still be sent, labelled.
async function read(dir: string, pattern: RegExp, launchedAt: number | undefined, maxAge: number) {
  const file = await newest(dir, pattern)
  if (!file) return { name: '', text: 'Not found.' }
  const written = new Date(file.time).toISOString()
  if (launchedAt !== undefined && file.time >= launchedAt) return { name: file.name, text: await fs.readFile(file.path, 'utf-8') }
  if (Date.now() - file.time < maxAge) {
    const label = launchedAt === undefined ? `Written ${written}.` : `FROM AN EARLIER SESSION: written ${written}, before the last launch.`
    return { name: file.name, text: `[${label}]\n${await fs.readFile(file.path, 'utf-8')}` }
  }
  return { name: '', text: `None from this session. The newest older file, ${file.name} (written ${written}), was left out.` }
}

// manual: "Send logs" is often pressed a session after the crash, so it also takes the last day's crash files and any game log.
export async function readSessionLogs(gameDir: string, launchedAt: number | undefined, manual: boolean) {
  const logs = path.join(gameDir, 'logs')
  const [crash, jvm, latest, debug] = await Promise.all([
    read(path.join(gameDir, 'crash-reports'), CRASH_REPORT, launchedAt, manual ? DAY : 0),
    read(gameDir, JVM_ERROR, launchedAt, manual ? DAY : 0),
    read(logs, /^latest\.log$/, launchedAt, manual ? Infinity : 0),
    read(logs, /^debug\.log$/, launchedAt, manual ? Infinity : 0)
  ])
  return { crash, jvm, latest, debug }
}

export async function hasLogsToSend(gameDir: string) {
  return Object.values(await readSessionLogs(gameDir, await lastLaunch(gameDir), true)).some((file) => file.name)
}
