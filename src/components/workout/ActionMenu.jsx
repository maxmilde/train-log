import { useState } from 'react'
import { MoreHorizontal } from 'lucide-react'

// A "⋯" button that opens a short list of actions.
// items: [{ label, onClick, danger? }]; falsy entries are skipped.
export default function ActionMenu({ items, label = 'More actions' }) {
  const [open, setOpen] = useState(false)
  const shown = items.filter(Boolean)
  if (shown.length === 0) return null

  return (
    <div className="relative flex-shrink-0">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-label={label}
        aria-expanded={open}
        className="min-h-[44px] min-w-[40px] flex items-center justify-center
                   text-gray-500 active:text-gray-200 transition-colors"
      >
        <MoreHorizontal size={18} />
      </button>
      {open && (
        <>
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-30 bg-transparent cursor-default"
            aria-label="Close menu"
          />
          <div className="absolute right-0 top-full z-40 -mt-1 min-w-[210px] bg-gray-900 border border-gray-700
                          rounded-xl shadow-xl py-1">
            {shown.map(item => (
              <button
                key={item.label}
                type="button"
                onClick={() => { setOpen(false); item.onClick() }}
                className={`block w-full text-left px-4 py-3 text-sm whitespace-nowrap
                  ${item.danger ? 'text-red-400 active:bg-red-950/40' : 'text-gray-200 active:bg-gray-800'}`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  )
}
