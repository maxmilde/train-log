import { useState } from 'react'

// A small whole-number input that can be emptied while typing (to replace "3" with
// "12" you have to be able to delete the 3 first). Each valid entry is saved at once;
// leaving the field empty puts the last value back.
export default function NumberField({ value, min = 0, max = 999, onCommit, className = '', ...rest }) {
  const [text, setText] = useState(null)   // null = not being edited

  function handleChange(e) {
    const raw = e.target.value.replace(/[^0-9]/g, '')
    setText(raw)
    if (raw === '') return
    const n = Math.max(min, Math.min(max, parseInt(raw, 10)))
    if (n !== value) onCommit(n)
  }

  return (
    <input
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      value={text ?? String(value)}
      onChange={handleChange}
      onFocus={e => { setText(String(value)); e.target.select() }}
      onBlur={() => setText(null)}
      className={className}
      {...rest}
    />
  )
}
