// Background saves for the Log. Edits show on screen at once and are written to the
// database here. A save that fails (no signal in the gym) is kept and retried: when the
// connection returns, when the app comes back to the foreground, every few seconds, or
// on tap. The queue lives outside any screen, so switching tabs doesn't drop it.
//
// Saves with the same key run one after another, in the order they were made, so an
// older value can never land on top of a newer one.

const RETRY_MS = 15000

const pending = new Map()    // key -> save fn of the newest failed attempt
const attempts = new Map()   // key -> number of the newest attempt
const chains = new Map()     // key -> promise of the last queued save
const listeners = new Set()
let retryTimer = null
let retrying = false

function notify() {
  for (const listener of listeners) listener(pending.size)
}

function scheduleRetry() {
  if (retryTimer || pending.size === 0 || typeof window === 'undefined') return
  retryTimer = setTimeout(() => {
    retryTimer = null
    retryPending()
  }, RETRY_MS)
}

export function pendingCount() {
  return pending.size
}

export function subscribePending(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function persist(key, save) {
  const attempt = (attempts.get(key) ?? 0) + 1
  attempts.set(key, attempt)
  const isNewest = () => attempts.get(key) === attempt

  const run = async () => {
    try {
      await save()
      if (isNewest()) pending.delete(key)
    } catch (e) {
      console.error(`Save failed (${key}):`, e)
      // 23503 = the item it belongs to was deleted since, so there's nothing left to save
      if (isNewest()) {
        if (e?.code === '23503') pending.delete(key)
        else pending.set(key, save)
      }
    }
    notify()
    scheduleRetry()
  }

  const queued = (chains.get(key) ?? Promise.resolve()).then(run)
  chains.set(key, queued)
  queued.then(() => { if (chains.get(key) === queued) chains.delete(key) })
  return queued
}

export async function retryPending() {
  if (retrying) return
  retrying = true
  try {
    for (const [key, save] of [...pending]) {
      // Skip anything a newer save has replaced in the meantime
      if (pending.get(key) === save) await persist(key, save)
    }
  } finally {
    retrying = false
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', retryPending)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && pending.size > 0) retryPending()
  })
}
