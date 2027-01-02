import { plainAnswer } from '../lib/fixAnswer'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { CircleHelp, FileText, Lock } from 'lucide-react'

/* Presentational pieces of the Barangay Bot page. They hold no data and make no requests. */

const SOURCE = /^(?:source|sources|pinagmulan)\s*:\s*(.*)/i
export const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

export const hourLabel = h => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`
export const seconds = ms => (ms / 1000).toFixed(ms < 10000 ? 1 : 0)
export const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

/** A number whose digits jump into place, one after another, whenever they change. */
export function Roll({ value }) {
  const text = String(value)
  return <span className="bb-roll"><span aria-hidden="true">{[...text].map((char, index) => <i key={`${text.length - index}${char}`} style={{ animationDelay: `${index * 55}ms` }}>{char}</i>)}</span><span className="bb-sr">{text}</span></span>
}

const DRAW = 1400 // ms the ring takes to sweep; the number in it counts up over the same time

/** The share found as a thick ring: one blue sweep over a pale track, which is what was not found. */
export function FoundRing({ found }) {
  const target = found ?? 0, [shown, setShown] = useState(() => calm() ? target : 0), from = useRef(shown)
  useEffect(() => {
    if (calm()) { setShown(target); return }
    const start = from.current, began = performance.now()
    let frame = requestAnimationFrame(function step(now) {
      const gone = Math.min(1, Math.max(0, now - began) / DRAW), value = Math.round(start + (target - start) * (1 - (1 - gone) ** 4))
      from.current = value; setShown(value)
      if (gone < 1) frame = requestAnimationFrame(step)
    })
    return () => cancelAnimationFrame(frame)
  }, [target])
  // Rounded ends reach 3.2 past each end of the line, so the line is drawn that much shorter.
  const arc = target < 100 ? { strokeDasharray: `${Math.max(.01, target - 6.4)} 100`, strokeDashoffset: -3.2 } : { strokeDasharray: '100 100' }
  return <div className="bb-donut" role="img" aria-label={found == null ? 'No questions yet this week' : `${found}% of questions got an answer`}>
    <svg viewBox="0 0 120 120" aria-hidden="true">
      <circle cx="60" cy="60" r="49" className="bed" />
      {target > 0 && <circle cx="60" cy="60" r="49" className="yes" pathLength="100" {...arc} />}
    </svg>
    <strong aria-hidden="true">{found == null ? '–' : <>{shown}<sup>%</sup></>}</strong>
  </div>
}

function Inline({ text }) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) => part.startsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : part)
}

const LONG = 260
/** An answer to check: the start of it, and all of it on request. */
export function Answer({ text }) {
  const [open, setOpen] = useState(false)
  if (!text) return 'The answer text was not kept.'
  const plain = plainAnswer(text), long = plain.length > LONG + 60, source = text.match(/\n(?:Source|Pinagmulan): ([^\n]*)\s*$/)?.[1]
  const shown = (open || !long ? plain : `${plain.slice(0, LONG).trimEnd()}…`).split(/(₱\s?\d[\d,]*(?:\.\d+)?)/)
  return <><span className="bb-answer">{shown.map((part, index) => index % 2 ? <b key={index}>{part}</b> : part)}</span>{source && <small>From {source}</small>}{text.length === 300 && (open || !long) && ' (the rest was not kept)'}{long && <button type="button" className="bb-whole" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show full answer'}</button>}</>
}

/** The bot returns plain text with **bold**, "-" bullets, "1." steps and a final "Source:" line. */
export function Reply({ text }) {
  const blocks = []
  let list = null
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    let match
    if (!line) { list = null; continue }
    if ((match = line.match(/^[-*•]\s+(.*)/))) {
      if (list?.type !== 'ul') { list = { type: 'ul', items: [] }; blocks.push(list) }
      list.items.push(match[1])
    } else if ((match = line.match(/^\d+[.)]\s+(.*)/))) {
      if (list?.type !== 'ol') { list = { type: 'ol', items: [] }; blocks.push(list) }
      list.items.push(match[1])
    } else if ((match = line.match(SOURCE))) {
      list = null; blocks.push({ type: 'source', text: match[1].replace(/[[\]]/g, '') })
    } else { list = null; blocks.push({ type: 'p', text: line }) }
  }
  return <div className="bb-reply">{blocks.map((block, index) => {
    if (block.type === 'ul') return <ul key={index}>{block.items.map((item, i) => <li key={i}><Inline text={item} /></li>)}</ul>
    if (block.type === 'ol') return <ol key={index}>{block.items.map((item, i) => <li key={i}><Inline text={item} /></li>)}</ol>
    if (block.type === 'source') return <p className="bb-source" key={index}><FileText size={13} aria-hidden="true" /><span>{block.text}</span></p>
    return <p key={index}><Inline text={block.text} /></p>
  })}</div>
}

/** Tabs with a dark pill that slides to the selected tab. The pill is a second copy of the labels, clipped to its shape,
    so each letter changes colour exactly where the pill passes. The front edge moves faster than the back, so it stretches a little. */
export function Tabs({ items, value, onChange, label = 'Barangay Bot sections' }) {
  const row = useRef(null)
  const [mark, setMark] = useState(null)
  useLayoutEffect(() => {
    const place = () => {
      const el = row.current?.querySelector('[aria-selected="true"]')
      if (!el) return
      const left = el.offsetLeft, right = el.parentElement.offsetWidth - left - el.offsetWidth
      setMark(old => old?.left === left && old.right === right ? old : { left, right, back: old != null && left < old.left })
    }
    place()
    const watch = new ResizeObserver(place)
    row.current?.querySelectorAll('[role="tab"]').forEach(el => watch.observe(el))
    return () => watch.disconnect()
  }, [value])
  useEffect(() => {
    const el = row.current, on = el?.querySelector('[aria-selected="true"]')
    if (on) el.scrollTo({ left: on.offsetLeft - (el.clientWidth - on.offsetWidth) / 2, behavior: calm() ? 'auto' : 'smooth' })
  }, [value])
  // Fade the side that has more tabs, so it is clear the row can be moved.
  useEffect(() => {
    const el = row.current
    const mark = () => { el.classList.toggle('more-left', el.scrollLeft > 4); el.classList.toggle('more-right', el.scrollLeft + el.clientWidth < el.scrollWidth - 4) }
    mark()
    const watch = new ResizeObserver(mark)
    watch.observe(el); watch.observe(el.firstElementChild)
    el.addEventListener('scroll', mark, { passive: true })
    return () => { watch.disconnect(); el.removeEventListener('scroll', mark) }
  }, [])
  function keys(event) {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key]
    if (!step) return
    event.preventDefault()
    const next = (items.findIndex(([key]) => key === value) + step + items.length) % items.length
    onChange(items[next][0]); row.current.querySelectorAll('[role="tab"]')[next].focus()
  }
  const inside = (label, count) => <>{label}{count ? <b>{count}</b> : null}</>
  return <div className="bb-tabs"><div className="bb-tab-scroll" ref={row}><div className="bb-tab-row" role="tablist" aria-label={label} onKeyDown={keys}>
    {items.map(([key, label, count]) => <button className="bb-tab" type="button" role="tab" id={`bb-tab-${key}`} aria-controls="bb-view" aria-selected={value === key} tabIndex={value === key ? 0 : -1} key={key} onClick={() => onChange(key)}>{inside(label, count)}</button>)}
    {mark && <div className={`bb-tab-pill${mark.back ? ' back' : ''}`} style={{ '--l': `${mark.left}px`, '--r': `${mark.right}px` }} aria-hidden="true">{items.map(([key, label, count]) => <span className="bb-tab" key={key}>{inside(label, count)}</span>)}</div>}
  </div></div></div>
}

export function Empty({ title, children }) {
  return <div className="bb-empty"><strong>{title}</strong><p>{children}</p></div>
}

const R = 26, C = 20, DEEP = 54
/** Rounded outline with a step cut out of the top right corner, wide enough for the buttons that sit there. */
function outline(w, h, notch) {
  const l = .5, t = .5, r = w - .5, b = h - .5
  const corner = notch ? `H${r - notch - C}A${C} ${C} 0 0 1 ${r - notch} ${t + C}V${DEEP - C}A${C} ${C} 0 0 0 ${r - notch + C} ${DEEP}H${r - R}A${R} ${R} 0 0 1 ${r} ${DEEP + R}` : `H${r - R}A${R} ${R} 0 0 1 ${r} ${t + R}`
  return `M${l + R} ${t}${corner}V${b - R}A${R} ${R} 0 0 1 ${r - R} ${b}H${l + R}A${R} ${R} 0 0 1 ${l} ${b - R}V${t + R}A${R} ${R} 0 0 1 ${l + R} ${t}Z`
}

/** White card. Its edge lights up near the pointer. `actions` are [label, icon, onClick, dot] and sit in the cut-out corner. */
export function Card({ over, title, actions = [], className = '', children }) {
  const root = useRef(null), light = useRef(null)
  const id = useId().replaceAll(':', '')
  const [size, setSize] = useState(null)
  useLayoutEffect(() => {
    const el = root.current, read = () => setSize([el.offsetWidth, el.offsetHeight])
    read()
    const watch = new ResizeObserver(read); watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const move = event => { const box = root.current.getBoundingClientRect(); light.current?.setAttribute('cx', event.clientX - box.left); light.current?.setAttribute('cy', event.clientY - box.top) }
  const notch = actions.length ? actions.length * 48 + 2 : 0
  const path = size && outline(...size, notch)
  return <section ref={root} className={`bb-card ${className}`} onPointerMove={move}>
    {size && <svg className="bb-shell" width={size[0]} height={size[1]} aria-hidden="true">
      <defs>
        <radialGradient id={`${id}l`} gradientUnits="userSpaceOnUse" ref={light} cx="-400" cy="-400" r="230"><stop offset="0" stopColor="#1f66d6" /><stop offset="1" stopColor="#1f66d6" stopOpacity="0" /></radialGradient>
      </defs>
      <path d={path} fill="#fff" stroke="#12335c" strokeOpacity=".1" />
      <path className="bb-lit" d={path} fill="none" stroke={`url(#${id}l)`} />
    </svg>}
    {actions.length > 0 && <div className="bb-corner">{actions.map(([label, Icon, run, dot]) => <button type="button" key={label} onClick={run} aria-label={label} title={label}><Icon size={17} aria-hidden="true" />{dot && <i aria-hidden="true" />}</button>)}</div>}
    {title && <header style={{ paddingRight: notch ? notch - 6 : 0 }}>{over && <p>{over}</p>}<h3>{title}</h3></header>}
    {children}
  </section>
}

/** A slowly turning band of fine strands. It moves while the bot is online, and is grey and still when it is offline.
    It also stops when out of view or when motion is reduced. */
export function Ribbon({ online }) {
  const ref = useRef(null)
  useEffect(() => {
    const canvas = ref.current, pen = canvas.getContext('2d'), still = calm() || !online
    const [light, middle, deep] = online ? ['122,176,250', '38,112,226', '18,64,160'] : ['176,186,200', '140,152,170', '112,125,145']
    let frame = 0, last = 0, visible = true, tilt = 0, aim = 0
    const after = performance.now() + 450
    const STRANDS = 56, STEPS = 110
    const draw = time => {
      const w = canvas.clientWidth, h = canvas.clientHeight, ratio = Math.min(2, devicePixelRatio || 1)
      if (!w) return
      if (canvas.width !== Math.round(w * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio) }
      pen.setTransform(ratio, 0, 0, ratio, 0, 0); pen.clearRect(0, 0, w, h); 
      tilt += (aim - tilt) * .06
      const turn = time / 5200 + tilt, lean = .5 + Math.sin(time / 6400) * .16, size = Math.min(w, h) * .262
      const ct = Math.cos(turn), st = Math.sin(turn), cl = Math.cos(lean), sl = Math.sin(lean)
      for (let k = 0; k < STRANDS; k++) {
        const s = k / (STRANDS - 1) - .5, edge = Math.abs(s) * 2
        const shade = pen.createLinearGradient(0, h * .1, w * .5, h * .95)
        const alpha = edge > .94 ? .8 : .1 + .12 * edge
        shade.addColorStop(0, `rgba(${light},${alpha})`); shade.addColorStop(.45, `rgba(${middle},${alpha})`); shade.addColorStop(1, `rgba(${deep},${alpha * .9})`)
        pen.strokeStyle = shade; pen.lineWidth = edge > .94 ? 1.5 : 1; pen.beginPath()
        for (let i = 0; i <= STEPS; i++) {
          const a = i / STEPS * Math.PI * 2, twist = a * 1.5 + time / 7000
          const reach = 1 + s * .85 * Math.cos(twist)
          const x = Math.cos(a) * reach, y = Math.sin(a) * reach * 1.12, z = s * .95 * Math.sin(twist) + .36 * Math.sin(a * 2)
          const x1 = x * ct + z * st, z1 = z * ct - x * st, y1 = y * cl - z1 * sl, z2 = z1 * cl + y * sl, near = 3.6 / (3.6 - z2)
          const px = w / 2 + x1 * size * near, py = h / 2 + y1 * size * near
          if (i) pen.lineTo(px, py); else pen.moveTo(px, py)
        }
        pen.stroke()
      }
    }
    const loop = time => { if (time - last > 30 && (time > after || !last)) { last = time; draw(time) } frame = visible ? requestAnimationFrame(loop) : 0 }
    const follow = event => { aim = (event.clientX / innerWidth - .5) * 1.4 }
    const see = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (still) draw(2600); else if (visible && !frame) frame = requestAnimationFrame(loop) })
    see.observe(canvas); if (!still) addEventListener('pointermove', follow)
    return () => { cancelAnimationFrame(frame); visible = false; see.disconnect(); removeEventListener('pointermove', follow) }
  }, [online])
  return <div className="bb-ribbon bb-tip" data-tip={online ? 'Moving: the bot is online' : 'Grey: the bot is offline'} aria-hidden="true"><canvas ref={ref} /></div>
}

/** A mark with its label. Pointing at it, focusing it or tapping it says what the mark means. */
export const Mark = ({ tip, className = '', children, ...rest }) => <button type="button" className={`bb-mark bb-tip ${className}`} data-tip={tip} {...rest}>{children}</button>

const MEANS = { now: 'Dark line: the time now', closed: 'Stripes: the hall is closed', mean: 'Dashed line: the usual amount' }
/** Small remark beside a big number. `mark` draws the matching chart symbol. */
const Aside = ({ mark, children }) => <Mark className="bb-aside" tip={MEANS[mark]}><i className={mark} aria-hidden="true" />{children}</Mark>

/** One dot for each question, or for every few in a busy week. Filled dots were answered, open dots were not and lead to the list of them. */
export function Dots({ total, filled, each, onOpen }) {
  const count = Math.ceil(total / each), blue = Math.round(filled / each), rows = 4, columns = Math.ceil(count / rows)
  if (!count) return null
  return <svg className="bb-dots" width={columns * 9} viewBox={`0 0 ${columns * 9} ${rows * 9}`} aria-hidden="true" onClick={event => { if (event.target.classList.contains('open')) onOpen() }}>
    {Array.from({ length: count }, (_, index) => <circle key={index} className={index < blue ? '' : 'open'} cx={Math.floor(index / rows) * 9 + 4} cy={index % rows * 9 + 4.5} r={index < blue ? 3 : 2.5} />)}
  </svg>
}

/** Questions in each hour as a line, with stripes over the hours the hall is closed and a mark at the time now. Pointing at it reads out one hour. */
export function HourLine({ hours, open, when = 'this week', live = true }) {
  const [at, setAt] = useState(null)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => { const timer = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(timer) }, [])
  const shut = hour => hour < open[0] || hour >= open[1], openNow = !shut(now.getHours()) && ![0, 6].includes(now.getDay())
  const max = Math.max(1, ...hours), peak = hours.indexOf(Math.max(...hours)), on = at ?? peak, quiet = at == null && !hours[peak]
  const W = 230, H = 100, x = h => h * W / 23, y = count => H - 5 - count / max * (H - 14)
  const line = hours.map((count, h) => h ? `C${x(h - .5)} ${y(hours[h - 1])} ${x(h - .5)} ${y(count)} ${x(h)} ${y(count)}` : `M0 ${y(count)}`).join('')
  const pick = event => { const box = event.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(23, Math.round((event.clientX - box.left) / box.width * 23)))) }
  return <>
    <p className="bb-figure">{quiet ? <strong>–</strong> : <><strong><Roll value={hourLabel(on).split(' ')[0]} /></strong><sup>{hourLabel(on).split(' ')[1]}</sup></>}{at == null ? live && <Aside mark="now">{openNow ? 'Open now' : 'Closed now'}</Aside> : shut(on) && <Aside mark="closed">Hall closed</Aside>}</p>
    <p className="bb-sub">{quiet ? `No questions ${live ? 'yet ' : ''}${when}` : <><b>{plural(hours[on], 'question')}</b> in this hour</>}</p>
    <div className="bb-line" onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setAt(null)}>
      <span className="bb-closed" style={{ left: 0, width: `${open[0] / 23 * 100}%` }} aria-hidden="true" /><span className="bb-closed" style={{ right: 0, width: `${(23 - open[1]) / 23 * 100}%` }} aria-hidden="true" />
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        <defs><linearGradient id="bb-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1f66d6" stopOpacity=".16" /><stop offset="1" stopColor="#1f66d6" stopOpacity="0" /></linearGradient></defs>
        <path d={`${line}V${H}H0Z`} fill="url(#bb-area)" /><path className="bb-stroke" d={line} fill="none" vectorEffect="non-scaling-stroke" />
      </svg>
      {live && <span className="bb-clock" style={{ left: `${Math.min(1, (now.getHours() + now.getMinutes() / 60) / 23) * 100}%` }} aria-hidden="true" />}
      {!quiet && <i style={{ left: `${on / 23 * 100}%`, top: `${y(hours[on])}%` }} aria-hidden="true" />}
    </div>
    <p className="bb-axis" aria-hidden="true"><span>12 AM</span><span className="mid">Hall hours</span><span>11 PM</span></p>
  </>
}

/** Questions on each day of a week, or each week of a month. Weekend bars are striped, as the hall is closed. The dashed line is the average of the ones before.
    Pointing at, focusing or tapping a bar reads it out. */
export function Bars({ bars }) {
  const [at, setAt] = useState(null)
  const start = bars.findIndex(bar => bar.picked), busiest = bars.reduce((best, bar, index) => bar.count > bars[best].count ? index : best, 0)
  const on = at ?? (start < 0 ? busiest : start), shown = bars[on]
  const max = Math.max(1, ...bars.map(bar => bar.count))
  // Days before the question log began say nothing, and one or two are not yet a usual amount.
  const counted = bars.filter(bar => !bar.later && !bar.before), past = counted.slice(0, -1), mean = past.length > 2 ? past.reduce((sum, bar) => sum + bar.count, 0) / past.length : 0
  const more = Math.round(shown.count - mean), going = shown.name.startsWith('today') || shown.name.startsWith('this week')
  // What is not over yet is not called fewer than usual.
  const usual = more > 0 ? `${more} more than usual` : more < 0 && !going ? `${-more} fewer than usual` : `Usually ${Math.round(mean)}`
  return <>
    <p className="bb-figure"><strong><Roll value={shown.count} /></strong>{at != null && shown.shut ? <Aside mark="closed">Hall closed</Aside> : mean > 0 && <Aside mark="mean">{usual}</Aside>}</p>
    <p className="bb-sub">{shown.count === 1 ? 'question' : 'questions'} <b>{shown.name}</b></p>
    <ol className="bb-bars" onPointerLeave={() => setAt(null)} style={{ '--mean': mean / max }}>{bars.map((bar, index) => <li key={bar.key} className={`${index === on ? 'on' : ''}${bar.shut ? ' shut' : ''}`}>
      <button type="button" disabled={bar.later} aria-label={`${plural(bar.count, 'question')} ${bar.name}${bar.shut ? ', hall closed' : ''}`} onPointerEnter={() => !bar.later && setAt(index)} onFocus={() => setAt(index)} onClick={() => setAt(index)}><i style={{ height: bar.later ? 0 : `${Math.max(3, bar.count / max * 100)}%` }} aria-hidden="true" /></button>
      <span>{bar.label}</span></li>)}{mean > 0 && <li className="bb-mean" aria-hidden="true" />}</ol>
  </>
}

/** Topics that grew since last week. The bar is this week and the grey mark on it is last week. Choosing one asks the bot about it. */
/** A topic can be pressed only when the bot has a real answer about it. */
export function Rising({ topics, onAsk, canAsk, disabled }) {
  const max = Math.max(...topics.map(item => item.count))
  return <ol className="bb-rising">{topics.map(({ topic, count, before }, index) => { const inside = <>
    <em>{topic}</em><b>+{count - before}</b>
    <span className="bar" aria-hidden="true"><i style={{ width: `${100 * count / max}%`, animationDelay: `${300 + index * 80}ms` }} />{before > 0 && <u style={{ left: `${100 * before / max}%` }} />}</span>
    <small>{count} this week, {before > 0 ? <><u aria-hidden="true" />{before} last week</> : 'none last week'}</small></>
    return <li key={topic}>{canAsk(topic) ? <button type="button" title="Ask the bot about this" disabled={disabled} onClick={event => onAsk(event, topic)}>{inside}</button> : <div>{inside}</div>}</li> })}</ol>
}

/** What each mark on the page means. Every mark has one meaning everywhere, so a new mark must be added here too. */
// What the help button says, for each section of the page.
const HELP = {
  overview: ['Reading the Overview', [
    ['D, W, M', 'Count one day, one week (Monday to Sunday) or one month.'],
    ['Arrows', 'Go to the one before, or back again. Every card follows.'],
    ['Compared with', 'The same part of the one before, so half a week is not set against a whole week.'],
    ['Do next', 'Always what is open now, even when you look at a past week.'],
    ['No answer yet', 'Questions stay listed for 14 days.'],
  ]],
  inbox: ['Using Reports', [
    ['Open', 'Disliked answers, and fixes that were started.'],
    ['No answer', 'Questions the bot could not answer in the last 14 days. Nothing is required.'],
    ['Done', 'Work that is finished.'],
    ['Approval', 'A change reaches residents only after the Captain or the Administrator approves it.'],
  ]],
  documents: ['Using Documents', [
    ['In use', 'The bot answers only from approved documents.'],
    ['Waiting', 'A new or changed document is not used until it is approved.'],
    ['Versions', 'Earlier versions are kept under their own document.'],
    ['Top three', 'Drag up to three documents to the top. Drag one back to take it off.'],
  ]],
}
const MARKS = [
  ['dot', 'Questions, answered or found'], ['dot open', 'Not answered'], ['dot pale', 'Not found'], ['closed', 'The hall is closed'], ['mean', 'The usual amount'],
  ['now', 'The time now'], ['dot green', 'The bot is online'], ['dot red', 'The bot is offline'], ['loop', 'Moves while the bot is online'],
]
/** The "?" button and the help for the section that is open. It closes with Escape, or by choosing anything outside it. */
export function Guide({ page, days, children }) {
  const [open, setOpen] = useState(false)
  const root = useRef(null)
  useEffect(() => {
    if (!open) return
    const away = event => { if (!root.current.contains(event.target)) setOpen(false) }
    const key = event => { if (event.key === 'Escape') { setOpen(false); root.current.querySelector('button').focus() } }
    addEventListener('pointerdown', away); addEventListener('keydown', key)
    return () => { removeEventListener('pointerdown', away); removeEventListener('keydown', key) }
  }, [open])
  const [title, rows] = HELP[page] ?? HELP.overview
  return <div className="bb-guide" ref={root}>
    <button type="button" className={`bb-round${open ? ' on' : ' bb-tip'}`} aria-label="Help" data-tip="Help" aria-expanded={open} onClick={() => setOpen(!open)}><CircleHelp size={17} aria-hidden="true" /></button>
    <div className={`bb-guide-list${open ? ' open' : ''}`} inert={!open} role="region" aria-label="Help"><h3>{title}</h3>
      <dl className="bb-help">{rows.map(([term, text]) => <div key={term}><dt>{term}</dt><dd>{text}</dd></div>)}</dl>
      {page === 'overview' && <><h4>Marks</h4><ul>{MARKS.map(([kind, text]) => <li key={kind}><span aria-hidden="true"><i className={`mark ${kind}`} /></span>{text}</li>)}</ul></>}
      <p className="bb-privacy"><Lock size={14} aria-hidden="true" />Questions are saved without names, contact numbers or addresses, and deleted after {days} days.</p>{children}</div>
  </div>
}

/** A part of a bar that opens and closes by its width, and follows its content when that changes. */
export function Fold({ open, children }) {
  const inner = useRef(null), [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const read = () => setWidth(inner.current.offsetWidth)
    read()
    const watch = new ResizeObserver(read); watch.observe(inner.current)
    return () => watch.disconnect()
  }, [])
  return <div className={`bb-widen${open ? ' open' : ''}`} inert={!open} style={{ width: open ? width : 0 }}><div ref={inner}>{children}</div></div>
}

/** Ring for one share, with an optional thin inner ring for a second one. The wording beside it always gives the counts. */
export function Ring({ percent, inner, children }) {
  const r = 52, around = 2 * Math.PI * r, share = (percent ?? 0) / 100
  return <div className="bb-gauge">
    <div className="bb-ring"><svg viewBox="0 0 132 132" aria-hidden="true">
      <circle cx="66" cy="66" r={r} className="bed" /><circle cx="66" cy="66" r="39" className={inner == null ? 'ticks' : 'bed thin'} />
      {inner > 0 && <circle cx="66" cy="66" r="39" className="arc thin" strokeDasharray={`${inner / 100 * 2 * Math.PI * 39} 400`} style={{ '--around': 2 * Math.PI * 39 }} />}
      {share > 0 && <circle cx="66" cy="66" r={r} className="arc" strokeDasharray={`${share * around} ${around}`} style={{ '--around': around }} />}
    </svg><strong>{percent == null ? '–' : <><Roll value={percent} /><sup>%</sup></>}</strong></div>
    <div className="bb-gauge-side">{children}</div>
  </div>
}
