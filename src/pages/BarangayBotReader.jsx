import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AlignCenter, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Copy, Download, Heading, ListOrdered, Maximize2, Minimize2, Printer, Search, Type, WrapText, X } from 'lucide-react'
import { tidyLines } from '../lib/documentText'
import { Empty } from './BarangayBotParts'

// The side panel that shows what the bot reads: one sheet for each page, with reading options that are remembered.
const DEFAULTS = { size: 15, screen: 60, spacing: 1.8, numbers: false, headings: true, printed: false, centered: false }
const saved = () => { try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem('bb-reader-panel')) } } catch { return DEFAULTS } }
const within = (value, min, max) => Math.min(max, Math.max(min, value))
// What a line is decides how it is set: a title, a list item (its number in one column, its text in the next) or a clause.
export const ITEM = /^(\d+(\.\d+)*[.)]?|\([a-z0-9]{1,3}\)|[a-z]\))\s/
export function shape(text, opening) {
  if (/[A-Z]/.test(text) && text === text.toUpperCase()) return 'title'
  if (opening && text.length < 45 && !/:|[.;,]$/.test(text) && !ITEM.test(text)) return 'title'
  const item = ITEM.exec(text)
  if (item) return 'item'
  return /^(WHEREAS|RESOLVED|BE IT|NOW,)/.test(text) ? 'clause' : undefined
}
const escape = text => text.replace(/[&<>]/g, mark => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[mark])

/** Sections in reading order become pages of blocks. A heading is shown where it changes. */
function sheets(sections, view) {
  const pages = []
  let heading = ''
  // The bot's parts of one section are read as one text, so a sentence is not broken where a part ended.
  const whole = []
  for (const item of sections) {
    const last = whole.at(-1)
    if (last && last.page === item.page && last.heading === item.heading) last.text += `\n${item.text}`
    else whole.push({ ...item })
  }
  // A heading the pages already print as a line of their own is not shown a second time.
  const printed = new Set(whole.flatMap(item => item.text.split('\n').map(line => line.trim())))
  for (const item of whole) {
    if (!pages.length || pages.at(-1).page !== item.page) pages.push({ page: item.page, blocks: [] })
    const blocks = pages.at(-1).blocks
    if (view.headings && item.heading && item.heading !== heading && !printed.has(item.heading)) blocks.push({ heading: item.heading })
    heading = item.heading
    if (item.text) for (const line of view.printed ? item.text.split('\n') : tidyLines(item.text)) blocks.push({ text: line })
  }
  return pages
}

// A slider with its value beside it.
const Slide = ({ label, value, min, max, step, onChange }) => <label className="bb-slide"><span>{label}<b>{value}</b></span><input type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(Number(event.target.value))} style={{ '--at': `${(value - min) / (max - min) * 100}%` }} /></label>
const SWITCHES = [['numbers', 'Line numbers', ListOrdered], ['headings', 'Headings', Heading], ['printed', 'Lines as printed', WrapText], ['centered', 'Center the text', AlignCenter]]

// Text with the whole spacing gone, so a highlight given as the document stores it is found in the set paragraphs.
const flat = text => text.replace(/\s+/g, ' ').trim()

/** Where each highlight falls in each block: marks are { text, page, tone }. */
function places(pages, marks) {
  const found = new Map()
  for (const mark of marks) {
    const sheet = pages.find(page => page.page === mark.page && flat(page.blocks.map(block => block.text ?? '').join(' ')).includes(flat(mark.text)))
    if (!sheet) continue
    const texts = sheet.blocks.map(block => flat(block.text ?? '')), from = texts.join(' ').indexOf(flat(mark.text)), to = from + flat(mark.text).length
    let start = 0
    sheet.blocks.forEach((block, index) => {
      const a = Math.max(0, from - start), b = Math.min(texts[index].length, to - start)
      if (block.text && b > a) found.set(block, [...found.get(block) ?? [], { a, b, tone: mark.tone }])
      start += texts[index].length + 1
    })
  }
  return found
}

/** onText: while given, paragraphs dragged over with the mouse or tapped are reported as { page, words }. bare: the sheets only, to sit inside a window. */
export default function Reader({ paper, title, status, open, closeRef, onClose, onDownload, marks = [], onText, foot, part, empty, lead, tools, bare, onRetry }) {
  const [view, setView] = useState(saved)
  const [jump, setJump] = useState('')
  const [menu, setMenu] = useState(false) // the view options
  const [sizing, setSizing] = useState(false) // the edge is being dragged
  const wide = useRef(null) // the width to go back to after filling the window
  const [find, setFind] = useState('')
  const [at, setAt] = useState(0)
  const [copied, setCopied] = useState(false)
  const [place, setPlace] = useState(0) // the page at the top
  const body = useRef(null)
  const pages = paper?.sections ? sheets(paper.sections, view) : []
  const sought = find.trim().toLowerCase()
  let found = 0
  function marked(text) {
    if (!sought) return text
    const parts = [], lower = text.toLowerCase()
    let from = 0
    for (let hit = lower.indexOf(sought); hit >= 0; hit = lower.indexOf(sought, from)) {
      parts.push(text.slice(from, hit), <mark key={hit} data-hit={found++}>{text.slice(hit, hit + sought.length)}</mark>)
      from = hit + sought.length
    }
    return [...parts, text.slice(from)]
  }
  const lit = places(pages, marks)
  // A part of a block, with the highlights that cross it and then the word being found.
  function paint(block, from, to) {
    const text = flat(block.text).slice(from, to), ranges = lit.get(block)
    const range = ranges?.filter(item => item.a < to && item.b > from).at(-1)
    if (!range) return marked(text)
    const a = Math.max(0, range.a - from), b = Math.min(text.length, range.b - from)
    return [marked(text.slice(0, a)), <mark key={`${range.tone}${from}`} className={range.tone}>{marked(text.slice(a, b))}</mark>, marked(text.slice(b))]
  }
  function set(block) {
    if (!lit.has(block)) { const item = ITEM.exec(block.text); return item ? [<span key="n">{marked(item[1])}</span>, <span key="t">{marked(block.text.slice(item[0].length))}</span>] : marked(block.text) }
    const text = flat(block.text), item = ITEM.exec(text)
    return item ? [<span key="n">{paint(block, 0, item[1].length)}</span>, <span key="t">{paint(block, item[0].length, text.length)}</span>] : paint(block, 0, text.length)
  }
  let lines = 0
  const drawn = pages.map(sheet => ({ ...sheet, blocks: sheet.blocks.map(block => ({ ...block, line: block.heading ? null : ++lines, shown: block.heading ? marked(block.heading) : set(block) })) }))
  // The number column is as wide as the longest number in this document.
  const widest = Math.max(2, ...pages.flatMap(sheet => sheet.blocks.map(block => ITEM.exec(block.text ?? '')?.[1].length ?? 0)))
  const current = found ? ((at % found) + found) % found : 0
  useEffect(() => {
    body.current?.querySelectorAll('mark').forEach(mark => mark.classList.toggle('on', Number(mark.dataset.hit) === current))
    body.current?.querySelector('mark.on')?.scrollIntoView({ block: 'center' })
  }, [current, sought, view, paper])
  useEffect(() => { setFind(''); setAt(0); setJump(''); setPlace(0); setCopied(false); setMenu(false); if (!bare) body.current?.scrollTo(0, 0) }, [paper?.name, paper?.version])

  // A highlighted place is brought to the middle once the document is shown.
  const first = marks[0]?.text
  useEffect(() => { if (!bare) body.current?.querySelector('mark.suggest, mark.done')?.scrollIntoView({ block: 'center' }) }, [paper?.name, !!paper?.sections, first, part]) // eslint-disable-line react-hooks/exhaustive-deps
  // Inside a window only the document's own box moves, before it is painted, so nothing is seen to jump.
  useLayoutEffect(() => {
    const box = body.current, mark = bare && box?.querySelector('mark.suggest, mark.done')
    if (mark) box.scrollTop += mark.getBoundingClientRect().top - box.getBoundingClientRect().top - (box.clientHeight - mark.offsetHeight) / 2
  }, [bare, first])
  const report = useRef(onText); report.current = onText
  const listening = !!onText
  useEffect(() => {
    if (!listening) return
    const scroller = body.current
    let from = null, last = null // where the drag began, and the block it last reached
    const block = node => { const el = node instanceof Element ? node.closest('p[data-line]') : null; return el && scroller.contains(el) ? el : null }
    // One change stays on one page, so a drag that runs on stops at the end of the page it began on.
    function take(a, b) {
      const sheet = a.closest('article'), all = [...sheet.querySelectorAll('p[data-line]')], i = all.indexOf(a)
      const j = sheet.contains(b) ? all.indexOf(b) : a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? all.length - 1 : 0
      report.current({ page: Number(sheet.dataset.page), words: all.slice(Math.min(i, j), Math.max(i, j) + 1).map(el => el.dataset.words).join(' ') })
    }
    const down = event => {
      const el = event.button === 0 && event.pointerType === 'mouse' ? block(event.target) : null
      if (!el) return
      event.preventDefault() // the highlight drawn on the page is the selection
      from = last = el; take(el, el)
    }
    const move = event => {
      if (!from) return
      const edge = scroller.getBoundingClientRect()
      if (event.clientY > edge.bottom - 24 && event.clientY < edge.bottom) scroller.scrollBy(0, 16); else if (event.clientY < edge.top + 24 && event.clientY > edge.top) scroller.scrollBy(0, -16)
      const el = block(document.elementFromPoint(event.clientX, event.clientY)) // outside the text, the last block stays
      if (el && el !== last) { last = el; take(from, el) }
    }
    const up = () => { from = last = null }
    const tap = event => { if (event.pointerType !== 'mouse') { const el = block(event.target); if (el) take(el, el) } } // a finger taps; dragging it scrolls
    scroller.addEventListener('pointerdown', down); scroller.addEventListener('click', tap); window.addEventListener('pointermove', move); window.addEventListener('pointerup', up)
    return () => { scroller.removeEventListener('pointerdown', down); scroller.removeEventListener('click', tap); window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
  }, [listening])

  function choose(key, value) {
    const next = { ...view, [key]: value }
    setView(next); try { localStorage.setItem('bb-reader-panel', JSON.stringify(next)) } catch { /* the choice is kept until the page is closed */ }
  }
  const plain = () => pages.map(sheet => sheet.blocks.map(block => block.heading ?? block.text).join('\n')).join('\n\n')
  async function copy() {
    try { await navigator.clipboard.writeText(plain()); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { setCopied(false) }
  }
  function print() {
    const frame = document.createElement('iframe')
    frame.style.cssText = 'position:fixed;width:0;height:0;border:0'
    frame.srcdoc = `<meta charset="utf-8"><title>${escape(title)}</title><style>body{font:11pt/1.55 sans-serif;margin:0}h1{font-size:14pt}h2{font-size:11pt;margin:14pt 0 4pt}p{margin:0 0 6pt}section{break-after:page}</style><h1>${escape(title)}</h1>${pages.map(sheet => `<section>${sheet.blocks.map(block => block.heading ? `<h2>${escape(block.heading)}</h2>` : `<p>${escape(block.text)}</p>`).join('')}</section>`).join('')}`
    frame.onload = () => { frame.contentWindow.onafterprint = () => frame.remove(); frame.contentWindow.print() }
    document.body.append(frame)
  }
  const turnTo = number => body.current?.querySelectorAll('article')[within(number, 1, pages.length) - 1]?.scrollIntoView({ block: 'start' })
  function go() {
    const number = parseInt(jump, 10)
    if (Number.isFinite(number)) turnTo(number)
    setJump('')
  }
  function follow() {
    const box = body.current, top = box.getBoundingClientRect().top, atEnd = box.scrollTop >= box.scrollHeight - box.clientHeight - 2
    const all = [...box.querySelectorAll('article')]
    setPlace(atEnd ? all.length - 1 : Math.max(0, all.findLastIndex(sheet => sheet.getBoundingClientRect().top - top < box.clientHeight / 3)))
  }
  const resize = screen => choose('screen', within(Math.round(screen), 30, 100))
  const drag = event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) resize((window.innerWidth - 8 - event.clientX) / window.innerWidth * 100) }
  const full = view.screen >= 100
  function fill() { if (full) resize(wide.current ?? DEFAULTS.screen); else { wide.current = view.screen; resize(100) } }
  const kind = paper?.name?.split('.').pop()?.toUpperCase()
  const facts = [kind && kind.length < 5 ? kind : null, paper?.version ? `Version ${paper.version}` : null, status, part ? 'Related section only' : pages.length ? `${pages.length} ${pages.length === 1 ? 'page' : 'pages'}` : null].filter(Boolean)
  const ready = pages.length > 0

  const style = { '--fs': `${view.size}px`, '--lh': view.spacing, '--mark': `${widest}ch` }, classes = `bb-paper-text${listening ? ' selecting' : ''}${view.numbers ? ' numbered' : ''}${view.printed ? ' printed' : ''}${view.centered ? ' centered' : ''}`
  const articles = drawn.map((sheet, index) => <article key={index} data-page={sheet.page}>{sheet.blocks.map((block, key) => block.heading ? <h4 key={key}>{block.shown}</h4> : <p key={key} data-line={block.line} data-words={block.text} tabIndex={listening ? 0 : undefined} onKeyDown={listening ? event => { if (event.key === 'Enter') { event.preventDefault(); onText({ page: sheet.page, words: block.text }) } } : undefined} className={shape(block.text, !part && index === 0 && block.line <= 8)}>{block.shown}</p>)}<footer>Page {sheet.page ?? index + 1}{part ? '' : ` of ${drawn.at(-1).page ?? drawn.length}`}</footer></article>)
  if (bare) return <div className="bb-paper bb-bare"><div className={classes} style={{ ...style, '--fs': '13px', '--lh': 1.6 }} ref={body} tabIndex={0} role="region" aria-label="Document text">{articles}</div></div>

  return <aside style={{ '--wide': `${view.screen}vw` }} className={`bb-chat bb-paper bb-theme${open ? ' open' : ''}`} role="dialog" aria-label={title || 'Document'} inert={!open} onKeyDown={event => { if (event.key === 'Escape') { if (menu) setMenu(false); else onClose() } }} onPointerDown={event => { if (menu && !event.target.closest('.bb-view-menu, .bb-view-button')) setMenu(false) }}>
    <div className={`bb-grip${sizing ? ' on' : ''}`} role="separator" aria-orientation="vertical" aria-label="Panel width. Drag, or use the arrow keys" aria-valuenow={view.screen} aria-valuemin={30} aria-valuemax={100} tabIndex={0} title="Drag to resize"
      onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); setSizing(true) }} onPointerMove={drag} onLostPointerCapture={() => setSizing(false)} onDoubleClick={() => resize(DEFAULTS.screen)}
      onKeyDown={event => { if (event.key === 'ArrowLeft') resize(view.screen + 5); if (event.key === 'ArrowRight') resize(view.screen - 5) }}><i aria-hidden="true" /></div>
    <header>
      <div><h3 title={paper?.name}>{title}</h3><p>{facts.join('  ·  ')}</p></div>
      <button type="button" className="bb-round" onClick={copy} disabled={!ready} aria-label="Copy text" title={copied ? 'Copied' : 'Copy text'}>{copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}</button>
      <button type="button" className="bb-round" onClick={onDownload} disabled={!ready} aria-label="Download" title="Download"><Download size={16} aria-hidden="true" /></button>
      <button type="button" className="bb-round" onClick={print} disabled={!ready} aria-label="Print" title="Print"><Printer size={16} aria-hidden="true" /></button>
      <i aria-hidden="true" />
      <button type="button" className="bb-round bb-fill" onClick={fill} aria-label={full ? 'Smaller panel' : 'Full width'} title={full ? 'Smaller panel' : 'Full width'}>{full ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}</button>
      <button type="button" ref={closeRef} className="bb-round" onClick={onClose} aria-label="Close" title="Close"><X size={18} /></button>
    </header>
    <div className="bb-reader-bar">
      <label className="bb-search"><Search size={15} aria-hidden="true" /><input value={find} onChange={event => { setFind(event.target.value); setAt(0) }} onKeyDown={event => { if (event.key === 'Enter') setAt(current + (event.shiftKey ? -1 : 1)) }} placeholder="Find a word or an amount" aria-label="Find in this document" />
        {sought && <span className="bb-hits" role="status">{found ? `${current + 1} of ${found}` : 'No match'}</span>}
        {sought && found > 1 && <><button type="button" onClick={() => setAt(current - 1)} aria-label="Previous match" title="Previous match"><ChevronUp size={15} /></button><button type="button" onClick={() => setAt(current + 1)} aria-label="Next match" title="Next match"><ChevronDown size={15} /></button></>}</label>
      {!part && <div className="bb-pages" role="group" aria-label="Pages">
        <button type="button" onClick={() => turnTo(place)} disabled={!ready || place <= 0} aria-label="Previous page" title="Previous page"><ChevronLeft size={15} aria-hidden="true" /></button>
        <input value={jump} onChange={event => setJump(event.target.value.replace(/\D/g, ''))} onKeyDown={event => { if (event.key === 'Enter') go() }} onBlur={go} placeholder={String(place + 1)} inputMode="numeric" aria-label="Go to page, then press Enter" />
        <span>/ {pages.length || 1}</span>
        <button type="button" onClick={() => turnTo(place + 2)} disabled={!ready || place >= pages.length - 1} aria-label="Next page" title="Next page"><ChevronRight size={15} aria-hidden="true" /></button>
      </div>}
      {tools}
      <button type="button" className="bb-view-button" onClick={() => setMenu(!menu)} aria-expanded={menu}><Type size={15} aria-hidden="true" /><span>View</span></button>
      {menu && <div className="bb-view-menu" role="group" aria-label="View">
        <Slide label="Text size" value={view.size} min={8} max={48} step={1} onChange={value => choose('size', value)} />
        <Slide label="Line spacing" value={view.spacing} min={1} max={4} step={0.2} onChange={value => choose('spacing', Math.round(value * 10) / 10)} />
        {SWITCHES.map(([key, label, Icon]) => <button type="button" className="bb-switch" role="switch" aria-checked={view[key]} key={key} onClick={() => choose(key, !view[key])}><Icon size={15} aria-hidden="true" /><span>{label}</span><i aria-hidden="true" /></button>)}
      </div>}
    </div>
    {lead}
    <div className={classes} style={style} ref={body} onScroll={follow} tabIndex={0} role="region" aria-label="Document text">
      {paper?.error ? <Empty title="The document could not be opened">{paper.error !== 'The document could not be opened.' && paper.error}{onRetry && <><br /><button type="button" className="bb-retry" onClick={onRetry}>Try again</button></>}</Empty>
        : !paper?.sections ? <i className="bb-ghost" />
        : ready ? articles
        : empty ?? <Empty title="Nothing to show">The bot has no text for this document.</Empty>}
    </div>
    {foot}
  </aside>
}
