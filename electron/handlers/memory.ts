// RAM settings, in GB.
type Memory = { min: number; max: number }

const GB = 1024 ** 3

// 4 GB leaves this modpack only about 0.5 GB of headroom. PCs with 16 GB get 6 GB. The cutoff is 14 because
// Windows reports a 16 GB PC as roughly 15 once the graphics chip has taken its share.
export function defaultMemory(totalBytes: number): Memory {
  return { min: 1, max: totalBytes >= 14 * GB ? 6 : 4 }
}

// The first launch saves the default to disk, so players from before the 6 GB default still have 1-4 GB saved.
// Raise those once. The flag makes it once: anyone who later goes back to 4 GB keeps it.
export function raiseOldDefault<T extends { memory: Memory; ramDefaultRaised?: boolean }>(saved: T, totalBytes: number): T {
  if (saved.ramDefaultRaised) return saved
  const untouched = saved.memory.min === 1 && saved.memory.max === 4
  return { ...saved, memory: untouched ? defaultMemory(totalBytes) : saved.memory, ramDefaultRaised: true }
}
