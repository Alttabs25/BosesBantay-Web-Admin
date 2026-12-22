import { useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { documentState, openableVersions } from '../../lib/knowledgeReview'
import { read } from '../../lib/kbStore'
import { Progress, Reading, State, sameName, shortDate } from './parts'

// Start loading the sections while the pointer is still on the row, so opening it feels immediate.
const prefetch = version => { if (version) read('/kb/review', { version_id: version.id }).catch(() => {}) }

const FILTERS = [['all', 'All'], ['review', 'To review'], ['live', 'Live'], ['archived', 'Archived']]
let lastFilter = 'all' // kept while a document is open, so coming back shows the same list

const COLUMNS = ['Document', 'Status', 'Pages', 'Version', 'Sections checked', 'Date']

function Checked({ title, review, group }) {
  if (review === undefined && group !== 'archived') return <i className="kb-bone" style={{ width: 120, height: 10 }} aria-label="Counting" />
  return review?.total ? <Progress {...review} label={`Sections checked in ${title}`} /> : '–'
}

function Row({ doc, state, percent, onOpen }) {
  const { version } = state
  const name = <span className="kb-doc-name">{doc.title}{doc.is_sample && <small>Sample</small>}</span>
  const load = () => prefetch(openableVersions(doc)[0])
  if (state.state === 'processing') {
    const reading = <Reading title={doc.title} percent={percent} since={version?.created_at}>{name}</Reading>
    return <tr><td colSpan={COLUMNS.length + 1} className="kb-reading-cell">{state.live
      ? <button type="button" className="kb-doc-reading" onClick={() => onOpen(doc)} onPointerEnter={load} onFocus={load}>{reading}</button> : <div className="kb-doc-reading">{reading}</div>}</td></tr>
  }
  const action = state.state === 'ready' ? 'Review' : 'Open'
  return <tr className="kb-doc" onClick={() => onOpen(doc)} onPointerEnter={load}>
    <th scope="row">{name}</th>
    <td data-label="Status"><State state={state.state}>{state.label}</State></td>
    <td data-label="Pages">{version?.page_count || '–'}</td>
    <td data-label="Version">{version?.version_no || '–'}</td>
    <td data-label="Sections checked"><Checked title={doc.title} review={version?.review} group={state.group} /></td>
    <td data-label="Date">{shortDate(version?.published_at || version?.created_at)}</td>
    <td className="kb-doc-action"><button type="button" className={`kb-button ${action === 'Review' ? 'is-outline' : ''}`} aria-label={`${action} ${doc.title}`} onFocus={load} onClick={event => { event.stopPropagation(); onOpen(doc) }}>{action}</button></td>
  </tr>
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
    {(shown.length > 0 || pending) && <table className="kb-table">
      <thead><tr>{COLUMNS.map(name => <th key={name} scope="col">{name}</th>)}<th scope="col"><span className="kb-hidden">Action</span></th></tr></thead>
      <tbody>
        {pending && <tr><td colSpan={COLUMNS.length + 1} className="kb-reading-cell"><div className="kb-doc-reading"><Reading title={reading} percent={percent}><span className="kb-doc-name">{reading}</span></Reading></div></td></tr>}
        {shown.map(row => <Row key={row.doc.id} {...row} percent={percent} onOpen={onOpen} />)}
      </tbody></table>}
    {docs.length === 0 && !pending && <div className="kb-empty"><strong>No documents yet</strong>{canAdd && <span>Drop a PDF or TXT file here</span>}</div>}
    {docs.length > 0 && shown.length === 0 && !pending && (wanted ? <div className="kb-empty"><strong>No match for “{query.trim()}”</strong><button type="button" className="kb-link" onClick={() => setQuery('')}>Clear search</button></div>
      : <div className="kb-empty"><strong>{chosen === 'review' ? 'Nothing to review' : chosen === 'live' ? 'Nothing is live yet' : 'No documents here'}</strong></div>)}
    {over && <div className="kb-drop" aria-hidden="true">Drop to add</div>}
  </div>
}
