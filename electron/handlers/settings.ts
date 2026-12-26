import { ipcMain, app, screen, dialog } from 'electron'
import logger from 'electron-log/main'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { defaultMemory, raiseOldDefault } from './memory'

const settingsPath = path.join(app.getPath('userData'), 'settings.json')

export interface ISystemInfo {
  totalMem: number // in GB
  resolution: {
    width: number
    height: number
  }
  version: string
}

export interface IGameSettings {
  java: string
  memory: {
    min: number
    max: number
  }
  resolution: {
    width: number
    height: number
    fullscreen: boolean
  }
  launcherAction: 'close' | 'keep' | 'hide'
  newsCollapsed?: boolean
  ramDefaultRaised?: boolean
}

export const DEFAULT_SETTINGS: IGameSettings = {
  java: 'bundled',
  memory: defaultMemory(os.totalmem()),
  resolution: {
    width: 1280,
    height: 720,
    fullscreen: false
  },
  launcherAction: 'hide',
  ramDefaultRaised: true
}

export function readSettings(): IGameSettings {
  try {
    if (!fs.existsSync(settingsPath)) {
      fs.writeFileSync(settingsPath, JSON.stringify(DEFAULT_SETTINGS, null, 2))
      return DEFAULT_SETTINGS
    }
    const saved = JSON.parse(fs.readFileSync(settingsPath, 'utf-8'))
    const settings: IGameSettings = raiseOldDefault({ ...DEFAULT_SETTINGS, ramDefaultRaised: false, ...saved }, os.totalmem())
    if (!saved.ramDefaultRaised) fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2))
    return settings
  } catch (err) {
    logger.error('Error reading settings:', err)
    return DEFAULT_SETTINGS
  }
}

export function registerSettingsHandlers() {
  ipcMain.handle('settings:get', async () => readSettings())

  ipcMain.handle('settings:set', async (_event, newSettings: IGameSettings) => {
    try {
      fs.writeFileSync(settingsPath, JSON.stringify(newSettings, null, 2))
      return true
    } catch (err) {
      logger.error('Error writing settings:', err)
      return false
    }
  })

  ipcMain.handle('system:info', async () => {
    const totalMemBytes = os.totalmem()
    const totalMemGB = Math.round(totalMemBytes / 1024 / 1024 / 1024)

    const primaryDisplay = screen.getPrimaryDisplay()
    const { width, height } = primaryDisplay.workAreaSize

    return {
      totalMem: totalMemGB,
      resolution: { width, height },
      version: app.getVersion()
    }
  })

  ipcMain.handle('settings:pick_java', async () => {
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Java Executable', extensions: ['exe', 'bin', ''] }]
    })
    return result.filePaths[0] ?? null
  })
}

