import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { byVersion, Change } from './BarangayBotUpdate'
import { Lift } from './BarangayBotRank'
import { ArrowDownUp, Check, CheckCircle2, ChevronDown, Clock3, Download, Eye, PauseCircle, Plus, Star, StarOff, Trash2 } from 'lucide-react'

const short = value => new Date(value).toLocaleDateString('en', { month: 'short', day: 'numeric' })
const day = value => value ? new Date(value).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' }) : ''

/** The state in a few words, checked against what the bot itself is searching. bot: null when it cannot be asked. */
function stateOf({ name, versioned, inUse, waiting }, bot) {
  if (!inUse) return waiting ? ['Waiting for approval', 'warn'] : ['Turned off', 'off']
  if (!versioned || !bot) return ['In use', 'ok']
  const used = bot[name] ?? []
  return used.length === 1 && used[0] === inUse ? ['In use, the bot reads it', 'ok'] : ['The bot has not read it yet. Press Refresh.', 'warn']
}
export const titleOf = name => name.replace(/\.\w+$/, '').replaceAll('_', ' ')

/** The less common actions, out of the way until asked for. */
export function Menu({ name, items }) {
  const [open, setOpen] = useState(false), box = useRef(null)
  useEffect(() => {
    if (!open) return
    const away = event => { if (event.type === 'keydown' ? event.key === 'Escape' : !box.current.contains(event.target)) setOpen(false) }
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', away)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', away) }
  }, [open])
  return <div className="bb-menu" ref={box}>
    <button type="button" className="bb-round" aria-label={`More for ${name}`} title="More" aria-expanded={open} onClick={() => setOpen(!open)}><span className="bb-burger" aria-hidden="true"><i /><i /><i /></span></button>
    <div className={`bb-menu-list${open ? ' open' : ''}`} inert={!open}>{items.map(({ label, Icon, run, danger, off }, index) => <button type="button" style={{ '--i': index }} key={label} className={danger ? 'danger' : ''} disabled={off} onClick={() => { setOpen(false); run() }}><Icon size={15} aria-hidden="true" />{label}</button>)}</div>
  </div>
}

const needs = file => Boolean(file.waiting || file.status === 'pending')
const FILTERS = [['all', 'All', () => true], ['needs', 'Waiting', needs], ['use', 'In use', file => !needs(file) && file.status === 'approved'], ['off', 'Off', file => !needs(file) && file.status === 'stopped']]
const added = file => Math.max(0, ...(file.versions ?? []).map(entry => new Date(entry.added ?? 0).getTime()))
const SORTS = { first: 'Needs approval first', new: 'Newest first', name: 'Name, A to Z', used: 'Most used' }

/** Which part of a list to show. The pill slides to the chosen one. */
export function Segments({ items, value, onChange }) {
  const box = useRef(null), [pill, setPill] = useState(null)
  useLayoutEffect(() => {
    const measure = () => { const on = box.current?.querySelector('[aria-pressed="true"]'); if (on) setPill({ width: on.offsetWidth, transform: `translateX(${on.offsetLeft}px)` }) }
    measure()
    const watch = new ResizeObserver(measure); watch.observe(box.current)
    return () => watch.disconnect()
  }, [value, items.map(item => item.join()).join()])
  return <div className="bb-seg" role="group" aria-label="Show" ref={box}>{pill && <i aria-hidden="true" style={pill} />}
    {items.map(([key, label, total]) => <button type="button" key={key} aria-pressed={value === key} onClick={() => onChange(key)}>{label}{total != null && <b>{total}</b>}</button>)}</div>
}

function Sort({ value, onChange }) {
  const [open, setOpen] = useState(false), box = useRef(null)
  useEffect(() => {
    if (!open) return
    const away = event => { if (event.type === 'keydown' ? event.key === 'Escape' : !box.current.contains(event.target)) setOpen(false) }
    document.addEventListener('pointerdown', away); document.addEventListener('keydown', away)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', away) }
  }, [open])
  return <div className="bb-menu bb-sort" ref={box}>
    <button type="button" className="bb-btn small" aria-expanded={open} aria-label={`Sort: ${SORTS[value]}`} onClick={() => setOpen(!open)}><ArrowDownUp size={14} aria-hidden="true" /><span>{SORTS[value]}</span><ChevronDown size={14} aria-hidden="true" /></button>
    <div className={`bb-menu-list${open ? ' open' : ''}`} inert={!open}>{Object.entries(SORTS).map(([key, label], index) => <button type="button" key={key} style={{ '--i': index }} aria-pressed={value === key} onClick={() => { onChange(key); setOpen(false) }}><Check size={15} aria-hidden="true" />{label}</button>)}</div>
  </div>
}

/** The documents, one card to a row. bot: {file name: versions the bot searches}, or null when it cannot be asked. */
export function DocList({ search, files, bot, open, onOpen, used, may, busy, reports, onReports, changes, change, onRead, onApprove, onUse, onAdd, onStop, onDownload, onRemove, rank }) {
  const [shown, setShown] = useState([]) // documents whose versions are showing
  const seen = useRef(new Set()) // versions are only drawn once somebody has opened them, so a long list stays light
  const [only, setOnly] = useState('all'), [sort, setSort] = useState('first')
  const choices = FILTERS.map(([key, label, test]) => [key, label, files.filter(test).length]).filter(([key, , total]) => key === 'all' || total)
  const shownOnly = choices.some(([key]) => key === only) ? only : 'all'
  const by = { first: (a, b) => needs(b) - needs(a) || added(b) - added(a), new: (a, b) => added(b) - added(a), name: (a, b) => a.name.localeCompare(b.name), used: (a, b) => used(b.name) - used(a.name) }[sort]
  const list = files.filter(FILTERS.find(([key]) => key === shownOnly)[2]).sort(by)
  return <div className="bb-table">
    <div className="bb-tools"><Segments items={choices} value={shownOnly} onChange={setOnly} />{search}<Sort value={sort} onChange={setSort} /></div>
    {!list.length && <p className="bb-none" role="status">No document matches. Please try a different word.</p>}
    <ul key={`${shownOnly}-${sort}`}>{list.map((file, place) => {
      const { name, versioned, inUse, waiting } = file, versions = file.versions ?? [], count = used(name), kind = name.split('.').pop()
      const all = open === name || shown.includes(name), read = versioned ? inUse ?? waiting ?? versions[0]?.n : undefined
      const [state, tone] = stateOf(file, bot), current = versions.find(entry => entry.n === (inUse ?? waiting)) ?? versions[0]
      const items = [{ label: 'Download text', Icon: Download, run: () => onDownload(name, read) },
        ...(onStop && may.approve && inUse ? [{ label: 'Stop using', Icon: PauseCircle, run: () => onStop(file), off: busy }] : []),
        ...(rank?.may && (inUse || rank.names.includes(name)) ? [rank.names.includes(name) ? { label: 'Take off the top three', Icon: StarOff, run: () => rank.remove(name) } : { label: 'Add to the top three', Icon: Star, run: () => rank.add(name) }] : []),
        ...(may.remove ? [{ label: 'Delete', Icon: Trash2, run: () => onRemove(name), danger: true, off: busy }] : [])]
      const number = inUse ?? waiting ?? current?.n ?? 1
      const made = changes?.(name) ?? [], sorted = byVersion(versions, made), more = versions.length > 1 || made.length > 0
      const rows = list => list.map(update => <Change key={update.id} update={update} {...change} inDoc />)
      const pending = made.filter(update => update.state === 'waiting' || update.state === 'approved').length, opened = all || pending > 0 && !shown.includes(`-${name}`)
      const Mark = waiting || !inUse && tone !== 'off' ? Clock3 : inUse ? CheckCircle2 : PauseCircle
      const spot = rank?.names.indexOf(name) ?? -1
      const movable = Boolean(rank?.may && inUse)
      if (opened) seen.current.add(name)
      return <Lift key={name} name={name} movable={movable} className={`bb-doc${waiting ? ' needs' : ''}${all ? ' on' : ''}${movable ? ' movable' : ''}`} style={{ '--i': place }}>
        <div className="bb-doc-top"><span className={`bb-doc-chip ${tone}`}><Mark size={12} aria-hidden="true" />{kind.toUpperCase()} · v{number}</span>{spot >= 0 && <span className="bb-doc-top3">Top {spot + 1}</span>}
          <time>{current?.added ? short(current.added) : ''}</time><Menu name={name} items={items} /></div>
        <button type="button" className="bb-doc-name" title={`Read ${name}`} onClick={event => onRead(event, name, read)}>{titleOf(name)}</button>
        <p className={`bb-doc-state ${tone}`}>{[state, inUse && waiting && `version ${waiting} is waiting`, count > 0 && `used by ${count} ${count === 1 ? 'answer' : 'answers'}`].filter(Boolean).join(' · ')}</p>
        <div className="bb-doc-reveal"><div><div className="bb-doc-acts">
          {waiting && may.approve ? <button type="button" className="bb-btn main small" title={`Approve version ${waiting}`} disabled={busy} onClick={() => onApprove(name)}><Check size={15} aria-hidden="true" />Approve</button>
            : versioned && may.add && <label className={`bb-btn small${busy ? ' off' : ''}`}><Plus size={14} aria-hidden="true" />New version<input type="file" className="bb-sr" disabled={busy} accept={`.${kind}`} onChange={event => { const next = event.target.files[0]; event.target.value = ''; onAdd(next, name) }} /></label>}
          <button type="button" className="bb-btn small" onClick={event => onRead(event, name, read)}><Eye size={14} aria-hidden="true" />Read</button>
          {reports?.(name) > 0 && <button type="button" className="bb-btn small" onClick={() => onReports(name)}>{reports(name)} open {reports(name) === 1 ? 'report' : 'reports'}</button>}
          {more && <button type="button" className="bb-quiet bb-doc-more" aria-expanded={opened} onClick={() => { if (open === name) onOpen(''); setShown(opened ? [...shown.filter(item => item !== name), `-${name}`] : [...shown.filter(item => item !== `-${name}`), name]) }}>{[versions.length > 1 && `${versions.length} versions`, made.length > 0 && `${made.length} ${made.length === 1 ? 'change' : 'changes'}`].filter(Boolean).join(', ')}<ChevronDown size={14} aria-hidden="true" /></button>}
        </div></div></div>
        {more && <div className={`bb-fold${opened ? ' open' : ''}`} inert={!opened}><div>{seen.current.has(name) && <>
          {sorted.open.length > 0 && <div className="bb-pasts"><h5>Not in a version yet</h5>{rows(sorted.open)}</div>}
          <ul className="bb-versions">{versions.map(entry => <li key={entry.n}>
          <span><b>Version {entry.n}</b><small>{entry.n === inUse ? 'In use' : entry.n === waiting ? 'Waiting' : 'Not used'}, {day(entry.added)}</small></span>
          <button type="button" className="bb-quiet" onClick={event => onRead(event, name, entry.n)}>View</button>
          {entry.n !== inUse && entry.n !== waiting && may.approve && <button type="button" className="bb-btn small" disabled={busy} onClick={() => onUse(file, entry.n)}>Use this</button>}
          {sorted.under.get(entry.n)?.length > 0 && <div className="bb-pasts">{rows(sorted.under.get(entry.n))}</div>}
        </li>)}</ul>
          {sorted.earlier.length > 0 && <div className="bb-pasts"><h5>Earlier changes</h5>{rows(sorted.earlier)}</div>}
        </>}</div></div>}
      </Lift>
    })}</ul>
  </div>
}
