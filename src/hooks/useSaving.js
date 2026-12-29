import { useRef, useState } from 'react'

/** [saving, once]: once(save) runs a save that cannot start again while it is running, so a double click never saves twice. */
export function useSaving() {
  const running = useRef(false)
  const [saving, setSaving] = useState(false)
  const once = (save) => async (event) => {
    event?.preventDefault?.()
    if (running.current) return
    running.current = true
    setSaving(true)
    try { return await save(event) } finally { running.current = false; setSaving(false) }
  }
  return [saving, once]
}
