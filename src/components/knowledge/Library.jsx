import { useRef, useState } from 'react'
import { ArrowRight, Search } from 'lucide-react'
import { documentState, openableVersions } from '../../lib/knowledgeReview'
import { read } from '../../lib/kbStore'
import { Progress, Reading, State, Thumb, sameName, shortDate } from './parts'

// Start loading the sections while the pointer is still on the row, so opening it feels immediate.
const prefetch = version => { if (version) read('/kb/review', { version_id: version.id }).catch(() => {}) }

const FILTERS = [['all', 'All'], ['review', 'To review'], ['live', 'Live'], ['archived', 'Archived']]
let lastFilter = 'all' // kept while a document is open, so coming back shows the same list

const COLUMNS = ['Document', 'Status', 'Checked', 'Date']
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
const about = version => [version?.page_count && plural(version.page_count, 'page'), version?.version_no && `Version ${version.version_no}`].filter(Boolean).join(' · ')
const dated = version => shortDate(version?.published_at || version?.created_at)

function Checked({ title, review, group }) {
  if (review === undefined && group !== 'archived') return <i className="kb-bone" style={{ width: 120, height: 10 }} aria-label="Counting" />
  return review?.total ? <Progress {...review} label={`Sections checked in ${title}`} /> : '–'
}

function Row({ doc, state, percent, order, onOpen }) {
  const { version } = state
  const name = <span className="kb-doc-name">{doc.title}{doc.is_sample && <small>Sample</small>}</span>
  const load = () => prefetch(openableVersions(doc)[0])
  if (state.state === 'processing') {
    const reading = <Reading title={doc.title} percent={percent} since={version?.created_at}>{name}</Reading>
    return <tr style={{ '--i': order }}><td colSpan={COLUMNS.length + 1} className="kb-reading-cell">{state.live
      ? <button type="button" className="kb-doc-reading" onClick={() => onOpen(doc)} onPointerEnter={load} onFocus={load}>{reading}</button> : <div className="kb-doc-reading">{reading}</div>}</td></tr>
  }
  const action = state.state === 'ready' ? 'Review' : 'Open'
  return <tr className="kb-doc" style={{ '--i': order }} onClick={() => onOpen(doc)} onPointerEnter={load}>
    <th scope="row"><span className="kb-doc-name">{doc.title}</span><span className="kb-doc-about">{about(version)}{doc.is_sample && <small>Sample</small>}</span></th>
    <td data-label="Status"><State state={state.state}>{state.label}</State></td>
    <td data-label="Checked"><Checked title={doc.title} review={version?.review} group={state.group} /></td>
    <td data-label="Date" className="kb-mono">{dated(version)}</td>
    <td className="kb-doc-action"><button type="button" className="kb-button is-go" aria-label={`${action} ${doc.title}`} onFocus={load} onClick={event => { event.stopPropagation(); onOpen(doc) }}>{action}<ArrowRight size={16} aria-hidden="true" /></button></td>
  </tr>
}

/** What is waiting for staff, beside the table. The first one has its action ready. */
function NeedsYou({ rows, onOpen }) {
  return <aside className="kb-panel kb-queue" aria-label="Needs you">
    <h2>Needs you <span className="kb-badge">{rows.length}</span></h2>
    <ul>{rows.map(({ doc, state: { state, label, version } }, i) => {
      const review = version?.review
      const left = review?.total ? review.total - review.done : null
      const facts = [left === null ? about(version) : !left && 'All checked', dated(version)].filter(Boolean).join(' · ')
      const body = <>{state !== 'ready' && <span className="kb-queue-top"><State state={state}>{label}</State></span>}
        <strong>{doc.title}</strong><span className="kb-doc-about">{facts}</span>
        {review?.total ? <Progress {...review} label={`Sections checked in ${doc.title}`} /> : null}</>
      const action = state === 'ready' ? 'Review' : 'Open'
      return <li key={doc.id} style={{ '--i': i }}>{i === 0 ? <div className="kb-queue-card is-first">{body}<button type="button" className="kb-button is-primary" aria-label={`${action} ${doc.title}`} onClick={() => onOpen(doc)}>{action}</button></div>
        : <button type="button" className="kb-queue-card" onClick={() => onOpen(doc)}>{body}</button>}</li>
    })}</ul>
  </aside>
}

export default function Library({ docs, reading, percent, canAdd, onOpen, onFile }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState(lastFilter)
  const [over, setOver] = useState(false)
  const picker = useRef(null)
  const depth = useRef(0)
  const wanted = query.trim().toLowerCase()
  const rows = docs.map(doc => ({ doc, state: documentState(doc) })).filter(({ doc }) => doc.title.toLowerCase().includes(wanted))
  const group = key => rows.filter(row => row.state.group === key)
  const groups = { review: group('review'), live: group('live'), archived: group('archived') }
  groups.all = [...groups.review, ...groups.live]
  const hasArchived = docs.some(doc => doc.status === 'archived')
  const chosen = filter === 'archived' && !hasArchived ? 'all' : filter
  // Something being read stays in sight under every filter.
  const shown = [...groups.review.filter(row => row.state.state === 'processing' && !groups[chosen].includes(row)), ...groups[chosen]]
  const needs = docs.map(doc => ({ doc, state: documentState(doc) })).filter(({ state }) => state.group === 'review' && state.state !== 'processing')
  const show = key => { lastFilter = key; setFilter(key) }
  // Until the document service lists the new version, show the chosen file here so the upload is never invisible.
  const pending = reading && !docs.some(doc => sameName(doc.title, reading) && documentState(doc).state === 'processing')
  const accept = canAdd && !reading
  const drag = accept ? {
    onDragEnter: event => { if (event.dataTransfer.types.includes('Files')) { depth.current++; setOver(true) } },
    onDragOver: event => event.preventDefault(),
    onDragLeave: () => { if (over && --depth.current <= 0) { depth.current = 0; setOver(false) } },
    onDrop: event => { event.preventDefault(); depth.current = 0; setOver(false); onFile([...event.dataTransfer.files]) },
  } : {}
  return <div className={`kb-library ${over ? 'is-over' : ''} ${needs.length ? 'has-queue' : ''}`} {...drag}>
    <div className="kb-library-bar">
      {docs.length > 0 && <>
        <div className="kb-bar-card is-tabs"><div className="kb-filters" role="group" aria-label="Show"><Thumb at={`${chosen}:${hasArchived}`} />{FILTERS.filter(([key]) => key !== 'archived' || hasArchived).map(([key, label]) => <button type="button" key={key} aria-pressed={chosen === key} onClick={() => show(key)}>{label} <span>{groups[key].length}</span></button>)}</div></div>
        <div className="kb-bar-card is-search"><div className="kb-search"><Search size={18} aria-hidden="true" /><input type="search" value={query} placeholder="Search documents" aria-label="Search documents" onChange={event => setQuery(event.target.value)} /></div></div></>}
      {canAdd && <div className="kb-bar-card is-add"><input ref={picker} type="file" accept=".pdf,.txt,application/pdf,text/plain" hidden onChange={event => { const files = [...event.target.files]; event.target.value = ''; onFile(files) }} />
        <button type="button" className="kb-button is-primary" disabled={Boolean(reading)} onClick={() => picker.current.click()}>Add document</button></div>}
    </div>
    <section className="kb-panel" aria-label="Documents">
    <table className="kb-table">
      <thead><tr>{COLUMNS.map(name => <th key={name} scope="col">{name}</th>)}<th scope="col"><span className="kb-hidden">Action</span></th></tr></thead>
      <tbody>
        {pending && <tr><td colSpan={COLUMNS.length + 1} className="kb-reading-cell"><div className="kb-doc-reading"><Reading title={reading} percent={percent}><span className="kb-doc-name">{reading}</span></Reading></div></td></tr>}
        {shown.map((row, i) => <Row key={row.doc.id} {...row} order={i} percent={percent} onOpen={onOpen} />)}
      </tbody></table>
    {canAdd && !reading && shown.length > 0 && <button type="button" className="kb-dropzone" onClick={() => picker.current.click()}>Drop a PDF or TXT file here</button>}
    {docs.length === 0 && !pending && <div className="kb-empty"><strong>No documents yet</strong>{canAdd && <span>Drop a PDF or TXT file here</span>}</div>}
    {docs.length > 0 && shown.length === 0 && !pending && (wanted ? <div className="kb-empty"><strong>No match for “{query.trim()}”</strong><button type="button" className="kb-link" onClick={() => setQuery('')}>Clear search</button></div>
      : <div className="kb-empty"><strong>{chosen === 'review' ? 'Nothing to review' : chosen === 'live' ? 'Nothing is live yet' : 'No documents here'}</strong></div>)}
    </section>
    {needs.length > 0 && <NeedsYou rows={needs} onOpen={onOpen} />}
    {over && <div className="kb-drop" aria-hidden="true">Drop to add</div>}
  </div>
}
