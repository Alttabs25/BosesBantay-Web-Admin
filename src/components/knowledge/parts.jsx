import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { Check, MoreHorizontal } from 'lucide-react'

export const shortDate = value => value ? new Date(value).toLocaleDateString('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }) : ''

export function State({ state, children }) {
  return <span className={`kb-state is-${state}`}><i aria-hidden="true" />{children}</span>
}

export function Progress({ done, total, label }) {
  return <span className={`kb-progress ${total && done === total ? 'is-full' : ''}`}>
    <span className="kb-progress-track" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}><i style={{ width: `${total ? done / total * 100 : 0}%` }} /></span>
    <span className="kb-progress-count"><b key={done}>{done}</b> of {total}</span>
  </span>
}

// A new version can be typed in other capitals than the document it belongs to.
export const sameName = (a, b) => a?.trim().toLowerCase() === b?.trim().toLowerCase()
const STAGES = [['parse', 'Read', 'Reading the file'], ['enrich', 'Understand', 'Understanding sections'], ['embed', 'Prepare', 'Preparing search']]
const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`

/** Seconds since the upload started, ticking. */
function useElapsed(since) {
  const [now, setNow] = useState(Date.now)
  const [shownAt] = useState(Date.now)
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer) }, [])
  const from = Date.parse(since) || shownAt
  return Math.max(0, Math.floor((now - from) / 1000))
}

/**
 * A document being read: the real stage as the document service reports it, and the time it has taken.
 * Only the middle stage can be measured (sections done of all sections), so only then is there a number.
 */
export function Reading({ title, percent, since, children }) {
  const mine = percent && sameName(percent.title, title) ? percent : null
  const seconds = useElapsed(since)
  // A document service not yet restarted reports only the number; 10 and up is the section work.
  const stage = mine && (mine.stage || (mine.percent >= 90 ? 'embed' : mine.percent >= 10 ? 'enrich' : 'parse'))
  const at = !mine ? 0 : stage === 'done' ? STAGES.length : Math.max(0, STAGES.findIndex(([key]) => key === stage))
  const label = !mine ? 'Sending the file' : STAGES[Math.min(at, STAGES.length - 1)][2]
  // The service counts 10 to 70 across the sections. None done yet (the model is still loading) counts as unmeasured, so the bar keeps moving.
  const done = stage === 'enrich' ? Math.min(100, Math.round((mine.percent - 10) / 0.6)) : 0
  const part = done > 0 ? done : null
  return <>
    {children}
    <time className="kb-elapsed" aria-label="Time taken">{clock(seconds)}</time>
    <span className="kb-reading" role="progressbar" aria-label={`${label}: ${title}`} {...(part === null ? {} : { 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': part })}>
      {STAGES.map(([key, short], i) => <span key={key} className={i < at ? 'kb-step is-done' : i === at ? `kb-step is-now ${part === null ? 'is-moving' : ''}` : 'kb-step'} aria-current={i === at ? 'step' : undefined}>
        <span className="kb-track" aria-hidden="true"><b style={i === at && part !== null ? { width: `${part}%` } : undefined} /></span>
        <span className="kb-step-name">{i < at && <Check size={14} strokeWidth={3} aria-hidden="true" />}<span className={i === at ? 'kb-stage-label' : undefined}>{i === at ? label : short}</span>
          {i === at && part !== null && <span className="kb-progress-count">{part}%</span>}</span>
      </span>)}
    </span>
  </>
}

/** The white pill behind the chosen button of a segmented control. It slides when `at` changes and follows changes in width. */
export function Thumb({ at }) {
  const pill = useRef(null)
  useLayoutEffect(() => {
    const element = pill.current
    const box = element.parentElement
    const place = () => {
      const chosen = box.querySelector('[aria-current], [aria-pressed=true]')
      if (!chosen?.offsetWidth) return
      element.style.setProperty('--x', `${chosen.offsetLeft}px`)
      element.style.setProperty('--w', `${chosen.offsetWidth}px`)
    }
    place()
    const watch = new ResizeObserver(place)
    for (const button of box.querySelectorAll('button')) watch.observe(button)
    const frame = requestAnimationFrame(() => element.classList.add('is-ready')) // the first placement does not slide
    return () => { watch.disconnect(); cancelAnimationFrame(frame) }
  }, [at])
  return <i className="kb-thumb" ref={pill} aria-hidden="true" />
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
    <button type="button" ref={trigger} className="kb-icon-button" aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}><MoreHorizontal size={20} /></button>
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
    // The lines wrap differently once the font arrives or the column changes width.
    let width = element.clientWidth
    const watch = new ResizeObserver(() => { if (element.clientWidth !== width) { width = element.clientWidth; fit() } })
    watch.observe(element)
    document.fonts?.ready.then(fit)
    return () => watch.disconnect()
  }, [value])
  return <textarea ref={box} rows={1} value={value} onChange={event => onChange(event.target.value)} {...rest} />
}
