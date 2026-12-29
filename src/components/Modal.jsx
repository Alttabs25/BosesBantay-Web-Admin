import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import './Modal.css'

const onScreen = [] // the pop-ups on screen, in order. Only the last one answers to the keyboard.
const WORDS = { ask: 'Isara nang hindi sine-save?', go: 'Isara', stay: 'Ituloy ang pagsulat' }

/**
 * Every pop-up of the app. The X, Escape and a press beside it all close it the same way.
 * When something was typed in its form, they ask first, so nothing is lost by accident. words: what is asked, for a pop-up in English.
 */
export default function Modal({ open, onClose, title, children, maxWidth = 'max-w-lg', words = WORDS, closeLabel = 'Isara' }) {
  const titleId = useId()
  const dialog = useRef(null)
  const openerRef = useRef(null)
  const typed = useRef(false)
  const pressed = useRef(false) // the press began beside the pop-up, so selecting text that ends outside does not close it
  const [asking, setAsking] = useState(false)
  // Remember what had focus before an autoFocus field inside the dialog takes it.
  if (open && !openerRef.current) openerRef.current = document.activeElement

  const leave = useRef(null)
  useEffect(() => { leave.current = () => { if (typed.current && !asking) setAsking(true); else onClose() } })

  // Runs only when the dialog opens or closes, so typing never moves focus.
  useEffect(() => {
    if (!open) return
    const opener = openerRef.current
    const box = dialog.current
    onScreen.push(box)
    typed.current = false
    if (box && !box.contains(document.activeElement)) box.focus()
    const onKeyDown = (event) => {
      if (onScreen.at(-1) !== box) return
      if (event.key === 'Escape') { if (!event.defaultPrevented) leave.current(); return }
      if (event.key !== 'Tab' || !box) return
      const items = [...box.querySelectorAll('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])')].filter(item => item.offsetParent)
      if (!items.length) return
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && (document.activeElement === first || document.activeElement === box)) { event.preventDefault(); last.focus() }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
    }
    document.addEventListener('keydown', onKeyDown)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      onScreen.splice(onScreen.indexOf(box), 1)
      if (!onScreen.length) document.body.style.overflow = ''
      openerRef.current = null
      setAsking(false)
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [open])

  if (!open) return null

  const beside = (event) => event.target === event.currentTarget
  return createPortal(
    <div className="ui-back">
      <div
        className="ui-place"
        onPointerDown={(event) => { pressed.current = beside(event) }}
        onClick={(event) => { if (pressed.current && beside(event)) leave.current(); pressed.current = false }}
      >
        <div
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          tabIndex={-1}
          className={`ui-pop ${maxWidth}`}
          onInput={(event) => { if (event.target.closest('form')) typed.current = true }}
        >
          <header className="ui-pop-head">
            <h3 id={titleId}>{title}</h3>
            <button type="button" onClick={() => leave.current()} className="ui-round" aria-label={closeLabel} title={closeLabel}>
              <X size={18} />
            </button>
          </header>
          {children}
          {asking && <div className="ui-ask" role="alertdialog" aria-label={words.ask}>
            <p>{words.ask}</p>
            <button type="button" className="ui-btn" onClick={onClose}>{words.go}</button>
            <button type="button" className="ui-btn main" autoFocus onClick={() => setAsking(false)}>{words.stay}</button>
          </div>}
        </div>
      </div>
    </div>,
    document.body
  )
}
