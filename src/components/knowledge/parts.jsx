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

// A new version can be typed in other capitals than the document it belongs to.
export const sameName = (a, b) => a?.trim().toLowerCase() === b?.trim().toLowerCase()
const STAGES = [['parse', 'Reading the file'], ['enrich', 'Understanding sections'], ['embed', 'Preparing search']]

/** An upload's real stage as the document service reports it. Only the middle stage can be measured: sections done of all sections. */
export function Reading({ title, percent }) {
  const mine = percent && sameName(percent.title, title) ? percent : null
  // A document service not yet restarted reports only the number; 10 and up is the section work.
  const stage = mine && (mine.stage || (mine.percent >= 90 ? 'embed' : mine.percent >= 10 ? 'enrich' : 'parse'))
  const at = Math.max(0, STAGES.findIndex(([key]) => key === (stage === 'done' ? 'embed' : stage)))
  const label = mine ? STAGES[at][1] : 'Sending the file'
  // The service counts 10 to 70 across the sections. None done yet (the model is still loading) counts as unmeasured, so the bar keeps moving.
  const done = stage === 'enrich' ? Math.min(100, Math.round((mine.percent - 10) / 0.6)) : 0
  const part = done > 0 ? done : null
  return <span className="kb-reading" role="progressbar" aria-label={`${label}: ${title}`} {...(part === null ? {} : { 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': part })}>
    <span className="kb-stage-label">{label}{mine && <small>Step {at + 1} of {STAGES.length}</small>}</span>
    {part !== null && <span className="kb-progress-count">{part}%</span>}
    <span className={`kb-track ${part === null ? 'is-moving' : ''}`} aria-hidden="true"><b style={part === null ? undefined : { width: `${part}%` }} /></span>
  </span>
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
