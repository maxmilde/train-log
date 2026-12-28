// Keeps the installed app up to date. A new version is downloaded in the background;
// right after launch it's switched to at once, later on it waits behind an "Update"
// banner so nothing reloads while you're logging.

import { registerSW } from 'virtual:pwa-register'
import { pendingCount, retryPending } from './saveQueue'

const LAUNCH_WINDOW_MS = 10000
const CHECK_EVERY_MS = 30 * 60 * 1000
const startedAt = Date.now()

const listeners = new Set()
let ready = false
let updateSW = null

const isTyping = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName ?? '')

export function subscribeUpdate(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function updateReady() {
  return ready
}

export async function applyUpdate() {
  if (!updateSW) return
  await retryPending()
  if (pendingCount() > 0 &&
      !window.confirm('Some changes are not saved yet and would be lost. Update anyway?')) return
  updateSW(true)
}

export function initPwa() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return
  // Earlier versions kept copies of database answers; nothing reads them any more
  window.caches?.delete('supabase-cache').catch(() => {})

  updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      if (Date.now() - startedAt < LAUNCH_WINDOW_MS && !isTyping() && pendingCount() === 0) {
        updateSW(true)
        return
      }
      ready = true
      for (const listener of listeners) listener()
    },
    onRegisteredSW(_url, registration) {
      if (!registration) return
      // The app can stay open for days: look for a new version when it comes back
      let lastCheck = Date.now()
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible' || Date.now() - lastCheck < CHECK_EVERY_MS) return
        lastCheck = Date.now()
        registration.update().catch(() => {})
      })
    },
  })
}
