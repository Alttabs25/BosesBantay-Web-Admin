import { useRef, useState } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import { documentState, openableVersions } from '../../lib/knowledgeReview'
import { read } from '../../lib/kbStore'
import { Reading, State, sameName, shortDate } from './parts'

// Start loading the sections while the pointer is still on the row, so opening it feels immediate.
const prefetch = version => { if (version) read('/kb/review', { version_id: version.id }).catch(() => {}) }

const FILTERS = [['all', 'All'], ['review', 'To review'], ['live', 'Live'], ['archived', 'Archived']]
let lastFilter = 'all' // kept while a document is open, so coming back shows the same list

function Checked({ review, group }) {
  if (review === undefined && group !== 'archived') return <i className="kb-bone" style={{ width: 44, height: 12, marginTop: 5 }} aria-label="Counting" />
  if (!review?.total) return '–'
  return review.done < review.total ? `${review.done} of ${review.total}` : 'All'
}

function Card({ doc, state, percent, onOpen }) {
  const { version } = state
  const openable = state.state !== 'processing' || state.live
  const name = <span className="kb-doc-name">{doc.title}{doc.is_sample && <small>Sample</small>}</span>
  const hover = () => openable && prefetch(openableVersions(doc)[0])
  const reading = state.state === 'processing'
  return <li className={reading ? 'is-wide' : undefined}><button type="button" className={`kb-doc ${reading ? 'is-reading' : ''}`} disabled={!openable} onClick={() => onOpen(doc)} onPointerEnter={hover} onFocus={hover}>
    {reading ? <Reading title={doc.title} percent={percent} since={version?.created_at}>{name}</Reading> : <>
    <span className="kb-doc-top"><State state={state.state}>{state.label}</State><span className="kb-doc-date">{shortDate(version?.published_at || version?.created_at)}</span></span>
    {name}
    <span className="kb-doc-facts">
      <span><small>Pages</small> {version?.page_count || '–'}</span>
      <span><small>Version</small> {version?.version_no || '–'}</span>
      <span><small>Checked</small> <Checked review={version?.review} group={state.group} /></span>
      <span className="kb-doc-go">{state.state === 'ready' ? 'Review' : 'Open'}<ChevronRight size={16} aria-hidden="true" /></span>
    </span>
    </>}
  </button></li>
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
  return <div className={`kb-library ${over ? 'is-over' : ''}`} {...drag}>
    <div className="kb-library-bar">
      {docs.length > 0 && <>
        <div className="kb-filters" role="group" aria-label="Show">{FILTERS.filter(([key]) => key !== 'archived' || hasArchived).map(([key, label]) => <button type="button" key={key} aria-pressed={chosen === key} onClick={() => show(key)}>{label} <span>{groups[key].length}</span></button>)}</div>
        <div className="kb-search"><Search size={17} aria-hidden="true" /><input type="search" value={query} placeholder="Search documents" aria-label="Search documents" onChange={event => setQuery(event.target.value)} /></div></>}
      {canAdd && <><input ref={picker} type="file" accept=".pdf,.txt,application/pdf,text/plain" hidden onChange={event => { const files = [...event.target.files]; event.target.value = ''; onFile(files) }} />
        <button type="button" className="kb-button is-primary" disabled={Boolean(reading)} onClick={() => picker.current.click()}>Add document</button></>}
    </div>
    {(shown.length > 0 || pending) && <ul className="kb-docs" aria-label="Documents">
      {pending && <li className="is-wide"><div className="kb-doc is-reading"><Reading title={reading} percent={percent}><span className="kb-doc-name">{reading}</span></Reading></div></li>}
      {shown.map(row => <Card key={row.doc.id} {...row} percent={percent} onOpen={onOpen} />)}</ul>}
    {docs.length === 0 && !pending && <div className="kb-empty"><strong>No documents yet</strong>{canAdd && <span>Drop a PDF or TXT file here</span>}</div>}
    {docs.length > 0 && shown.length === 0 && !pending && (wanted ? <div className="kb-empty"><strong>No match for “{query.trim()}”</strong><button type="button" className="kb-link" onClick={() => setQuery('')}>Clear search</button></div>
      : <div className="kb-empty"><strong>{chosen === 'review' ? 'Nothing to review' : chosen === 'live' ? 'Nothing is live yet' : 'No documents here'}</strong></div>)}
    {over && <div className="kb-drop" aria-hidden="true">Drop to add</div>}
  </div>
}
