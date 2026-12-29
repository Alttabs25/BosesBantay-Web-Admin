import { useEffect, useRef, useState } from 'react'
import { Loader2 } from 'lucide-react'
import Modal from './Modal'

/** One question with two answers. When onConfirm takes time, the button shows it and cannot be pressed twice; the pop-up closes when it ends. */
export default function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Kumpirmahin',
  cancelLabel = 'Kanselahin',
  busyLabel = 'Sandali lang',
  danger = true,
  maxWidth = 'max-w-md',
}) {
  const [busy, setBusy] = useState(false)
  const turn = useRef(0) // an answer that ends after the pop-up was closed does not close the next one
  useEffect(() => () => { turn.current++; setBusy(false) }, [open])

  async function confirm() {
    if (busy) return
    const mine = turn.current
    setBusy(true)
    try { await onConfirm() } finally { if (mine === turn.current) { setBusy(false); onClose() } }
  }

  return (
    <Modal open={open} onClose={onClose} title={title} maxWidth={maxWidth} closeLabel={cancelLabel === 'Cancel' ? 'Close' : undefined}>
      <p className="ui-text">{message}</p>
      <div className="ui-foot">
        <button type="button" className="ui-btn" onClick={onClose}>{busy ? (cancelLabel === 'Cancel' ? 'Close' : 'Isara') : cancelLabel}</button>
        <button type="button" className={`ui-btn ${danger ? 'danger' : 'main'}`} disabled={busy} onClick={confirm}>
          {busy && <Loader2 size={15} className="animate-spin" aria-hidden="true" />}{busy ? busyLabel : confirmLabel}
        </button>
      </div>
    </Modal>
  )
}
