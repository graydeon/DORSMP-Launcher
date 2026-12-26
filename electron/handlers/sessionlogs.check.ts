// Run with: node electron/handlers/sessionlogs.check.ts
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { hasLogsToSend, lastLaunch, markLaunch, readSessionLogs } from './sessionlogs.ts'

const HOUR = 3600 * 1000
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'sessionlogs-'))
const write = async (name: string, text: string, age: number) => {
  const file = path.join(dir, name)
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, text)
  const time = new Date(Date.now() - age)
  await fs.utimes(file, time, time)
}

try {
  assert.equal(await hasLogsToSend(path.join(dir, 'missing')), false)
  assert.equal(await hasLogsToSend(dir), false, 'never started: nothing to send')
  assert.equal(await lastLaunch(dir), undefined)

  await write('crash-reports/crash-old.txt', 'old crash', 2 * HOUR)
  assert.equal(await hasLogsToSend(dir), true)
  assert.match((await readSessionLogs(dir, undefined, true)).crash.text, /old crash/, 'no launch marked yet: last day is taken')

  await write('logs/latest.log', 'last week', 170 * HOUR)
  assert.match((await readSessionLogs(dir, undefined, true)).latest.text, /last week/, 'an old game log is still sent by hand')

  await markLaunch(dir)
  const launchedAt = await lastLaunch(dir)
  assert.ok(launchedAt)
  await write('logs/latest.log', 'latest', -1000)
  await write('logs/debug.log', 'previous debug', 3 * HOUR)

  const crashed = await readSessionLogs(dir, launchedAt, false)
  assert.doesNotMatch(crashed.crash.text, /old crash/, 'an exit never carries an older crash')
  assert.match(crashed.crash.text, /crash-old\.txt/, 'but says one exists')
  assert.equal(crashed.latest.text, 'latest')
  assert.doesNotMatch(crashed.debug.text, /previous debug/)
  assert.equal(crashed.jvm.text, 'Not found.')

  const sent = await readSessionLogs(dir, launchedAt, true)
  assert.match(sent.crash.text, /^\[FROM AN EARLIER SESSION: .*\]\nold crash$/, 'Send logs keeps yesterday\'s crash, labelled')

  await write('crash-reports/crash-old.txt', 'old crash', 30 * HOUR)
  assert.doesNotMatch((await readSessionLogs(dir, launchedAt, true)).crash.text, /old crash/, 'not after a day')

  await write('crash-reports/a-new.txt', 'new crash', -1000)
  await write('hs_err_pid12.log', 'native', -1000)
  const both = await readSessionLogs(dir, launchedAt, false)
  assert.equal(both.crash.text, 'new crash', 'newest by time, not by name')
  assert.deepEqual(both.jvm, { name: 'hs_err_pid12.log', text: 'native' })
} finally {
  await fs.rm(dir, { recursive: true })
}

console.log('sessionlogs: ok')
