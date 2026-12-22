import { useRef, useState } from 'react'
import { ChevronRight, Search } from 'lucide-react'
import { documentState, openableVersions } from '../../lib/knowledgeReview'
import { read } from '../../lib/kbStore'
import { Progress, Reading, State, sameName, shortDate } from './parts'

// Start loading the sections while the pointer is still on the row, so opening it feels immediate.
const prefetch = version => { if (version) read('/kb/review', { version_id: version.id }).catch(() => {}) }

function Row({ doc, state, percent, onOpen }) {
  const { version } = state
  const review = state.state === 'processing' ? null : version?.review
  const unfinished = review && review.done < review.total
  const openable = state.state !== 'processing' || state.live
  const name = <span className="kb-doc-name">{doc.title}{doc.is_sample && <small>Sample</small>}</span>
  const hover = () => openable && prefetch(openableVersions(doc)[0])
  const reading = state.state === 'processing'
  return <li className={reading ? 'is-wide' : undefined}><button type="button" className={`kb-doc ${reading ? 'is-reading' : ''}`} disabled={!openable} onClick={() => onOpen(doc)} onPointerEnter={hover} onFocus={hover}>
    {reading ? <Reading title={doc.title} percent={percent} since={version?.created_at}>{name}</Reading> : <>
    <span className="kb-doc-top"><State state={state.state}>{state.label}</State><span className="kb-doc-date">{shortDate(version?.published_at || version?.created_at)}</span></span>
    {name}
    <span className="kb-doc-foot">
      <span className="kb-doc-progress">{version?.review === undefined && state.group !== 'archived' ? <i className="kb-bone" style={{ width: 90, height: 8 }} aria-label="Counting" />
        : unfinished && (state.group === 'review' ? <Progress {...review} label={`Sections checked in ${doc.title}`} /> : state.group === 'live' && <span className="kb-left">{review.total - review.done} to check</span>)}</span>
      <span className="kb-doc-go">{state.state === 'ready' ? 'Review' : 'Open'}<ChevronRight size={16} aria-hidden="true" /></span>
    </span>
    </>}
  </button></li>
}

export default function Library({ docs, reading, percent, canAdd, onOpen, onFile }) {
  const [query, setQuery] = useState('')
  const [over, setOver] = useState(false)
  const picker = useRef(null)
  const depth = useRef(0)
  const wanted = query.trim().toLowerCase()
  const rows = docs.map(doc => ({ doc, state: documentState(doc) })).filter(({ doc }) => doc.title.toLowerCase().includes(wanted))
  const group = key => rows.filter(row => row.state.group === key)
  const review = group('review'), live = group('live'), archived = group('archived')
  // Until the document service lists the new version, show the chosen file here so the upload is never invisible.
  const pending = reading && !docs.some(doc => sameName(doc.title, reading) && documentState(doc).state === 'processing')
  const accept = canAdd && !reading
  const drag = accept ? {
    onDragEnter: event => { if (event.dataTransfer.types.includes('Files')) { depth.current++; setOver(true) } },
    onDragOver: event => event.preventDefault(),
    onDragLeave: () => { if (over && --depth.current <= 0) { depth.current = 0; setOver(false) } },
    onDrop: event => { event.preventDefault(); depth.current = 0; setOver(false); onFile([...event.dataTransfer.files]) },
  } : {}
  const list = items => <ul className="kb-docs">{items.map(row => <Row key={row.doc.id} {...row} percent={percent} onOpen={onOpen} />)}</ul>
  return <div className={`kb-library ${over ? 'is-over' : ''}`} {...drag}>
    <div className="kb-library-bar">
      {docs.length > 0 && <div className="kb-search"><Search size={17} aria-hidden="true" /><input type="search" value={query} placeholder="Search documents" aria-label="Search documents" onChange={event => setQuery(event.target.value)} /></div>}
      {canAdd && <><input ref={picker} type="file" accept=".pdf,.txt,application/pdf,text/plain" hidden onChange={event => { const files = [...event.target.files]; event.target.value = ''; onFile(files) }} />
        <button type="button" className="kb-button is-primary" disabled={Boolean(reading)} onClick={() => picker.current.click()}>Add document</button></>}
    </div>
    {(review.length > 0 || pending) && <section><h2>To review <span>{review.length + (pending ? 1 : 0)}</span></h2>
      {pending && <ul className="kb-docs"><li className="is-wide"><div className="kb-doc is-reading"><Reading title={reading} percent={percent}><span className="kb-doc-name">{reading}</span></Reading></div></li></ul>}
      {list(review)}</section>}
    {live.length > 0 && <section><h2>Live <span>{live.length}</span></h2>{list(live)}</section>}
    {archived.length > 0 && <details className="kb-archived" open={wanted ? true : undefined}><summary>Archived <span>{archived.length}</span></summary>{list(archived)}</details>}
    {docs.length === 0 && !pending && <div className="kb-empty"><strong>No documents yet</strong>{canAdd && <span>Drop a PDF or TXT file here</span>}</div>}
    {docs.length > 0 && rows.length === 0 && <div className="kb-empty"><strong>No match for “{query.trim()}”</strong><button type="button" className="kb-link" onClick={() => setQuery('')}>Clear search</button></div>}
    {over && <div className="kb-drop" aria-hidden="true">Drop to add</div>}
  </div>
}
