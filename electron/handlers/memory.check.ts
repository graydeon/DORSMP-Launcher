// Run with: node electron/handlers/memory.check.ts
import assert from 'node:assert/strict'
import { defaultMemory, raiseOldDefault } from './memory.ts'

const GB = 1024 ** 3
const old = { memory: { min: 1, max: 4 }, java: 'bundled' }

assert.equal(defaultMemory(8 * GB).max, 4)
assert.equal(defaultMemory(12 * GB).max, 4)
assert.equal(defaultMemory(15.2 * GB).max, 6, 'a 16 GB laptop with integrated graphics reports about 15')
assert.equal(defaultMemory(32 * GB).max, 6)

const raised = raiseOldDefault(old, 16 * GB)
assert.deepEqual(raised, { memory: { min: 1, max: 6 }, java: 'bundled', ramDefaultRaised: true })
assert.equal(raiseOldDefault(old, 8 * GB).memory.max, 4, 'small PCs stay on 4 GB')

for (const memory of [{ min: 2, max: 4 }, { min: 1, max: 8 }, { min: 1, max: 3 }]) {
  assert.deepEqual(raiseOldDefault({ memory }, 32 * GB).memory, memory, 'a chosen amount is kept')
}
assert.equal(raiseOldDefault({ ...raised, memory: { min: 1, max: 4 } }, 16 * GB).memory.max, 4, 'going back to 4 GB sticks')

console.log('memory: ok')
