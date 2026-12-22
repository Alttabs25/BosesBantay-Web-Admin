import { useEffect, useId, useRef, useState } from 'react'
import { MoreHorizontal } from 'lucide-react'

export const shortDate = value => value ? new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : ''

export function State({ state, children }) {
  return <span className={`kb-state is-${state}`}><i aria-hidden="true" />{children}</span>
}

export function Progress({ done, total, label }) {
  return <span className="kb-progress">
    <span className="kb-progress-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}><i style={{ width: `${total ? done / total * 100 : 0}%` }} /></span>
    <span className="kb-progress-count">{done} of {total}</span>
  </span>
}

/** Progress of an upload: the real percentage when the document service reports it for this document. */
export function Reading({ title, percent }) {
  const value = percent?.title === title && percent.percent > 0 ? percent.percent : null
  return value === null ? <span className="kb-progress-track is-moving" role="progressbar" aria-label={`Reading ${title}`}><i /></span>
    : <span className="kb-progress is-reading"><span className="kb-progress-track" role="progressbar" aria-label={`Reading ${title}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value}><i style={{ width: `${value}%` }} /></span><span className="kb-progress-count">{value}%</span></span>
}

/** A small menu for the less common actions. `items`: [{ label, onSelect, danger }]. */
export function Menu({ label, items }) {
  const [open, setOpen] = useState(false)
  const box = useRef(null)
  const trigger = useRef(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    box.current?.querySelector('[role=menuitem]')?.focus()
    const outside = event => { if (!box.current?.contains(event.target)) setOpen(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])
  if (!items.length) return null
  function onKeyDown(event) {
    if (!open) return
    if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() }
    if (event.key === 'Tab') setOpen(false)
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const all = [...box.current.querySelectorAll('[role=menuitem]')]
      const at = all.indexOf(document.activeElement)
      all[(at + (event.key === 'ArrowDown' ? 1 : -1) + all.length) % all.length]?.focus()
    }
  }
  return <div className="kb-menu" ref={box} onKeyDown={onKeyDown}>
    <button type="button" ref={trigger} className="kb-icon-button" aria-label={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}><MoreHorizontal size={20} /></button>
    {open && <div className="kb-menu-list" id={id} role="menu">{items.map(item =>
      <button type="button" key={item.label} role="menuitem" className={item.danger ? 'is-danger' : ''} onClick={() => { setOpen(false); trigger.current?.focus(); item.onSelect() }}>{item.label}</button>)}</div>}
  </div>
}

/** A text box that is as tall as its text. */
export function GrowingText({ value, onChange, ...rest }) {
  const box = useRef(null)
  useEffect(() => {
    const element = box.current
    if (!element) return
    const fit = () => { element.style.height = 'auto'; element.style.height = `${element.scrollHeight + 2}px` }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [value])
  return <textarea ref={box} rows={1} value={value} onChange={event => onChange(event.target.value)} {...rest} />
}
