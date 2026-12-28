import { useSyncExternalStore } from 'react'
import { subscribePending, pendingCount } from '../lib/saveQueue'

// How many edits are still waiting to be saved
export function usePendingSaves() {
  return useSyncExternalStore(subscribePending, pendingCount)
}
