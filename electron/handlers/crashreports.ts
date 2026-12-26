import { ipcMain, type BrowserWindow } from 'electron'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { CrashReport, Launcher } from 'eml-lib'
import type { Account, LauncherEvents } from 'eml-lib'
import logger from 'electron-log/main'
import { ADMINTOOL_URL, GAME_FOLDER } from '../const'
import { maskTokens } from './redact'
import { hasLogsToSend, lastLaunch, markLaunch, readSessionLogs } from './sessionlogs'
import { readSettings } from './settings'

type CrashData = LauncherEvents['launch_crash'][0]
// Set by "Send logs", which may also take files from before the last launch.
type ReportData = CrashData & { manual?: boolean }
type Logs = { launcherLogs: string; launchArgs: string; crashReportLog: string; latestLog: string }

type PendingCrashReport = {
  launcher: Launcher
  crashData: CrashData
  sending: boolean
}

export type CrashReportIntegration = {
  instance: CrashReport
  attachLauncher: (launcher: Launcher) => void
}

// The AdminTool rejects bodies over 5 MB; logs are gzipped (~10x), so this keeps a report well under it.
const MAX_LOG_CHARS = 3_000_000
// Lines that carry players' transcribed voice chat. Never useful for crash triage, so they never leave the PC.
const SPEECH_LINE = /^.*(?:Live translated local speech|Translated local speech sentence|Live translated remote speech|Translated remote speech).*$/gm

function stripSpeech(text: string) {
  return text.replace(SPEECH_LINE, '[voice transcript line removed]')
}

function tail(text: string) {
  return text.length > MAX_LOG_CHARS ? `[... ${text.length - MAX_LOG_CHARS} earlier characters cut ...]\n${text.slice(-MAX_LOG_CHARS)}` : text
}

function createCrashReport(launchTimes: WeakMap<Launcher, number>) {
  const instance = new CrashReport(ADMINTOOL_URL)
  // eml-lib attaches the newest crash-reports/*.txt however old it is. Send only this session's files, add debug.log and
  // hs_err (native crashes leave no Minecraft crash report), and drop voice transcripts.
  // Everything still goes through eml-lib's sanitizer (username, UUID, tokens, IPs) afterwards.
  const internal = instance as unknown as {
    readLogs: (launcher: Launcher, crashData: ReportData) => Promise<Logs>
    sanitizeText: (text: string, launcher: Launcher) => string
  }
  const readLogs = internal.readLogs.bind(instance)
  internal.readLogs = async (launcher, crashData) => {
    const logs = await readLogs(launcher, crashData)
    const gameDir = launcher.config.root
    const { crash, jvm, latest, debug } = await readSessionLogs(gameDir, launchTimes.get(launcher) ?? (await lastLaunch(gameDir)), !!crashData.manual)
    logs.latestLog = tail(stripSpeech(latest.text))
    logs.launcherLogs = stripSpeech(logs.launcherLogs)
    logs.crashReportLog = `=== PLAYER ===\n${launcher.config.account.name}\n\n${crash.text}\n\n=== DEBUG LOG (debug.log) ===\n${tail(stripSpeech(debug.text))}`
    if (jvm.name) logs.crashReportLog += `\n\n=== JVM FATAL ERROR LOG (${jvm.name}) ===\n${tail(jvm.text)}`
    return logs
  }
  // Admins need to know who crashed, so keep the Minecraft username. UUID, tokens, the PC's
  // account name and IPs are still masked by eml-lib.
  const sanitizeText = internal.sanitizeText.bind(instance)
  internal.sanitizeText = (text, launcher) => {
    const keepName = Object.create(launcher) as Launcher
    Object.defineProperty(keepName, 'config', { value: { ...launcher.config, account: { ...launcher.config.account, name: '' } } })
    // Tokens first: eml-lib's own masks need the token whole, and its username replacement could split one.
    return sanitizeText(maskTokens(text), keepName)
  }
  return instance
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'An unknown error occurred.'
}

export function registerCrashReportHandlers(mainWindow: BrowserWindow): CrashReportIntegration {
  const launchTimes = new WeakMap<Launcher, number>()
  const instance = createCrashReport(launchTimes)
  const pending = new Map<string, PendingCrashReport>()
  let lastLauncher: Launcher | null = null
  let lastExitCode = 0

  ipcMain.handle('crashreports:send', async (_event, id: string) => {
    const report = pending.get(id)
    if (!report) return { success: false, error: 'This crash report is no longer available.' }
    if (report.sending) return { success: false, error: 'This crash report is already being sent.' }

    report.sending = true
    try {
      await instance.send(report.launcher, report.crashData)
      pending.delete(id)
      return { success: true }
    } catch (error) {
      report.sending = false
      logger.error('Failed to send game crash report:', error)
      return { success: false, error: errorMessage(error) }
    }
  })

  ipcMain.handle('crashreports:dismiss', (_event, id: string) => {
    pending.delete(id)
  })

  // Settings > "Send logs": for freezes, crashes after the launcher closed, or anything the automatic prompt missed.
  ipcMain.handle('crashreports:sendLogs', async (_event, payload: { account: Account; profileSlug?: string }) => {
    try {
      const sameProfile = lastLauncher && lastLauncher.config.profile.slug === payload.profileSlug
      // Without memory, eml-lib reports its own 512-1023 MB defaults instead of the player's setting.
      const { memory } = readSettings()
      const launcher = sameProfile ? lastLauncher! : new Launcher({ url: ADMINTOOL_URL, root: GAME_FOLDER, profile: { slug: payload.profileSlug }, account: payload.account, memory: { min: memory.min * 1024, max: memory.max * 1024 } })
      const gameDir = launcher.config.root
      if (!(await hasLogsToSend(gameDir))) {
        return { success: false, error: 'there are no game logs yet. Start the game once, then send them again.' }
      }
      const report: ReportData = {
        manual: true,
        code: sameProfile ? lastExitCode : 0,
        date: new Date().toISOString(),
        javaPath: path.join(gameDir, 'runtime', 'jre-21', 'bin', process.platform === 'win32' ? 'java.exe' : 'java'),
        logsPath: path.join(gameDir, 'logs', 'latest.log'),
        crashReportsDir: path.join(gameDir, 'crash-reports')
      }
      await instance.send(launcher, report)
      return { success: true }
    } catch (error) {
      logger.error('Failed to send logs:', error)
      return { success: false, error: errorMessage(error) }
    }
  })

  return {
    instance,
    attachLauncher(launcher) {
      lastLauncher = launcher
      launcher.on('launch_launch', () => {
        launchTimes.set(launcher, Date.now())
        markLaunch(launcher.config.root).catch((error) => logger.error('Failed to mark the launch:', error))
      })
      launcher.on('launch_close', (code) => (lastExitCode = code ?? -1))
      launcher.on('launch_crash', (crashData) => {
        const id = randomUUID()
        pending.set(id, { launcher, crashData, sending: false })

        if (!mainWindow.isDestroyed()) {
          if (mainWindow.isMinimized()) mainWindow.restore()
          if (!mainWindow.isVisible()) mainWindow.show()
          mainWindow.focus()
          mainWindow.webContents.send('crashreports:detected', {
            id,
            exitCode: crashData.code,
            date: crashData.date,
            profile: launcher.config.profile.slug ?? 'Default profile',
            minecraftVersion: launcher.config.minecraft.version ?? 'unknown'
          })
        }
      })
    }
  }
}
