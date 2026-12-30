import { useEffect, useMemo, useRef, useState } from 'react'
import { Maximize2, Minimize2, FileText } from 'lucide-react'
import { relevantParts } from '../lib/fixAnswer'
import { Segments } from './BarangayBotDocs'

// What the side panels of the Barangay Bot page share: the panel itself, gliding places, answers set out, and the document text.
// A floating panel's width, dragged by its left edge and remembered, as in the document reader.
const WIDTH = 40 // of the screen
const LEAVE = 240 // ms the panel takes to slide away
let swapping = false // the next panel takes this one's place, so it does not slide in again
export function useSide() {
  const [swapped] = useState(() => swapping), [leaving, setLeaving] = useState(false), timer = useRef(null)
  useEffect(() => { swapping = false; return () => clearTimeout(timer.current) }, [])
  const close = then => { if (leaving) return; setLeaving(true); timer.current = setTimeout(then, window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : LEAVE) }
  const swap = then => { swapping = true; then() }
  const [screen, setScreen] = useState(() => Number(localStorage.getItem('bb-side-width')) || WIDTH), before = useRef(WIDTH)
  const resize = value => { const next = Math.min(100, Math.max(30, Math.round(value))); setScreen(next); try { localStorage.setItem('bb-side-width', next) } catch { /* kept until the page is closed */ } }
  const drag = event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) resize((window.innerWidth - 8 - event.clientX) / window.innerWidth * 100) }
  const full = screen >= 100
  const grip = <div className="bb-grip" role="separator" aria-orientation="vertical" aria-label="Panel width. Drag, or use the arrow keys" aria-valuenow={screen} aria-valuemin={30} aria-valuemax={100} tabIndex={0} title="Drag to resize"
    onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)} onPointerMove={drag} onDoubleClick={() => resize(WIDTH)}
    onKeyDown={event => { if (event.key === 'ArrowLeft') resize(screen + 5); if (event.key === 'ArrowRight') resize(screen - 5) }}><i aria-hidden="true" /></div>
  const fill = <button type="button" className="bb-round bb-fill" aria-label={full ? 'Smaller panel' : 'Full width'} title={full ? 'Smaller panel' : 'Full width'} onClick={() => { if (full) resize(before.current); else { before.current = screen; resize(100) } }}>{full ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}</button>
  // A press beside the panel closes it, as Escape and the X do. A drag that began inside, such as selecting text, does not.
  const pressed = useRef(false)
  const beside = event => { if (event.target !== event.currentTarget) return false; const at = event.currentTarget.getBoundingClientRect(); return event.clientX < at.left || event.clientX > at.right || event.clientY < at.top || event.clientY > at.bottom }
  const outside = leave => ({ onPointerDown: event => { pressed.current = beside(event) }, onClick: event => { if (pressed.current && beside(event)) leave(); pressed.current = false } })
  return { outside, style: { '--wide': `${screen}vw` }, grip, fill, close, swap, className: `bb-window bb-theme side${swapped ? ' swapped' : ''}${leaving ? ' leaving' : ''}` }
}
// A place that opens, changes and closes by gliding to the height of what is in it.
export function Glide({ outer, children }) {
  const inner = useRef(null)
  useEffect(() => {
    const watch = new ResizeObserver(() => { if (outer.current && inner.current) outer.current.style.height = `${inner.current.offsetHeight}px` })
    watch.observe(inner.current)
    return () => watch.disconnect()
  }, [outer])
  return <div className="bb-news" ref={outer} aria-live="polite"><div ref={inner}>{children}</div></div>
}
// The words of the question, marked where the document says them.
function marked(text, words) {
  if (!words.length) return text
  return text.split(new RegExp(`\\b((?:${words.join('|')})[a-zñ]*)`, 'gi')).map((piece, index) => index % 2 ? <mark key={index}>{piece}</mark> : piece)
}
// A document's name as people say it, without the file ending.
export const docName = name => name.replace(/\.(pdf|txt|md)$/i, '').replaceAll('_', ' ')
export function Answer({ text = '' }) {
  const blocks = []
  for (const line of text.split('\n').map(row => row.trim()).filter(Boolean)) {
    const item = line.match(/^(?:[-•*]|\d+[.)])\s+(.*)/), kind = !item ? (line.length <= 40 && line.endsWith(':') ? 'h5' : 'p') : /^\d/.test(line) ? 'ol' : 'ul'
    if (item && blocks.at(-1)?.kind === kind) blocks.at(-1).rows.push(item[1])
    else blocks.push({ kind, rows: [item ? item[1] : line] })
  }
  return <div className="bb-reading">{blocks.map(({ kind: Tag, rows }, index) => Tag === 'p' || Tag === 'h5' ? <Tag key={index}>{money(rows[0])}</Tag> : <Tag key={index}>{rows.map((row, at) => <li key={at}>{money(row)}</li>)}</Tag>)}</div>
}

const money = text => text.split(/(₱\s?\d[\d,]*(?:\.\d+)?)/).map((part, index) => index % 2 ? <b key={index}>{part}</b> : part)

/** The document text beside a form: what is about the question, or all of it. parts: null while loading, { error }, or the sections. */
export function DocText({ parts, question, answer = '', doc = '', className = '' }) {
  const [all, setAll] = useState(false)
  const [only, setOnly] = useState('') // one document that staff pressed by its name
  const ready = Array.isArray(parts)
  const found = useMemo(() => ready ? relevantParts(parts, question, answer, doc) : null, [ready, parts, question, answer, doc])
  const whole = ready ? parts.filter(part => !(only || doc) || part.name === (only || doc)) : []
  const names = [...new Set(whole.map(part => part.name))]
  return <div className={`bb-side${className && ` ${className}`}`}><div className="bb-saidbar"><h4>What the documents say</h4><Segments items={[['related', 'Related'], ['all', 'All']]} value={all ? 'all' : 'related'} onChange={key => { setAll(key === 'all'); setOnly('') }} /></div>
    <div className="bb-side-text" tabIndex={0} role="region" aria-label="Document text">
      {!found ? <p>{parts?.error ?? 'Looking in the documents.'}</p> : !all && !found.words.length && !answer.trim() ? <p>Write the question to see the text about it, or choose All.</p>
        : !all && !found.best.length ? <><p>Nothing about this was found in {names.length === 1 ? 'this document' : 'these documents'}. {names.length ? 'Press a name to read it.' : 'Choose All to read everything.'}</p>
          <ul className="bb-docnames">{names.map(name => <li key={name}><button type="button" onClick={() => { setOnly(name); setAll(true) }}><FileText size={15} aria-hidden="true" />{docName(name)}</button></li>)}</ul></>
        : (all ? whole : found.best).map(part => <section key={`${part.name}-${part.id}`}><small>{docName(part.name)}{part.page != null && `, page ${part.page}`}</small>{part.heading && <h5>{part.heading}</h5>}<p className="bb-answer">{marked(part.text, found.words)}</p></section>)}
    </div></div>
}
