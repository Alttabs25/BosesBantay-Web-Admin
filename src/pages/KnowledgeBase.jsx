import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { can } from '../config/permissions'
import { documentRequest, filePayload } from '../lib/documentAdmin'
import './KnowledgeBase.css'

const VERSION_LABEL = { processing: 'Processing', ready: 'Ready for review', published: 'Live', superseded: 'Replaced', failed: 'Failed', draft: 'Draft', archived: 'Archived' }
const TONE = { published: 'good', approved: 'good', ready: 'warn', draft: 'warn', auto: 'warn', processing: 'warn', failed: 'bad', retired: 'bad', hidden: 'bad', archived: 'muted', superseded: 'muted' }
const when = value => value ? new Date(value).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : ''
const money = card => card.fee_note || (card.fee_amount != null ? `PHP ${card.fee_amount}` : '')
const newestFirst = versions => [...versions].sort((a, b) => b.version_no - a.version_no)

function Pill({ tone = 'muted', children }) {
  return <span className={`kb-pill is-${tone}`}>{children}</span>
}

function documentState(doc) {
  if (doc.status === 'archived') return { key: 'archived', label: 'Archived', tone: 'muted' }
  const live = doc.versions.some(v => v.status === 'published')
  const review = doc.versions.some(v => v.status === 'ready')
  if (review) return { key: 'review', label: live ? 'Live, update to review' : 'Ready for review', tone: 'warn' }
  if (live) return { key: 'live', label: 'Live', tone: 'good' }
  if (doc.versions.some(v => v.status === 'processing')) return { key: 'review', label: 'Processing', tone: 'warn' }
  return { key: 'review', label: 'Not live', tone: 'muted' }
}

function UploadPanel({ onDone, onCancel }) {
  const { showToast } = useToast()
  const [title, setTitle] = useState('')
  const [busy, setBusy] = useState(false)
  async function upload(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setBusy(true)
    try {
      const payload = await filePayload(file)
      const result = await documentRequest('/kb/index', { ...payload, title })
      showToast(`Saved as a draft with ${result.sections} sections and ${result.draft_cards} draft cards. Please review it, then publish.`, 'success')
      await onDone()
    } catch (e) { showToast(e.message, 'error') } finally { setBusy(false) }
  }
  return <div className="kb-upload">
    <label className="kb-field"><span>Document title</span>
      <input type="text" value={title} maxLength={180} disabled={busy} onChange={e => setTitle(e.target.value)} placeholder="Optional, for example Barangay Noise Ordinance" /></label>
    <div className="kb-upload-actions">
      <label className={`kb-btn is-primary ${busy ? 'is-disabled' : ''}`}>{busy ? 'Preparing, this can take several minutes' : 'Choose a PDF or TXT file'}
        <input type="file" accept=".pdf,.txt,application/pdf,text/plain" onChange={upload} disabled={busy} hidden /></label>
      {!busy && <button type="button" className="kb-btn" onClick={onCancel}>Cancel</button>}
    </div>
    <p className="kb-note">The file is read, split into labelled sections and checked against its own text. Nothing goes live until it is approved and published.</p>
  </div>
}

function TagalogEditor({ unit, warnings, version, canApprove, onSaved }) {
  const { showToast } = useToast()
  const [text, setText] = useState(unit.content)
  const [busy, setBusy] = useState(false)
  const review = unit.review_state || 'auto'
  const draftVersion = version.status !== 'published'
  async function save(approve) {
    setBusy(true)
    try {
      const r = await documentRequest('/kb/tagalog', { unit_id: unit.id, text, approve })
      showToast(approve ? (r.is_live ? 'The Tagalog summary is approved and live.' : 'Approved. It goes live when this version is published.') : 'The Tagalog summary is hidden from residents.', 'success')
      onSaved()
    } catch (e) { showToast(e.message, 'error') } finally { setBusy(false) }
  }
  const stateText = review === 'hidden' ? 'Hidden from residents' : review === 'approved' ? (draftVersion ? 'Approved, goes live with this version' : 'Approved and live') : 'AI draft, not yet approved'
  return <div className="kb-block">
    <div className="kb-block-head"><h5>Tagalog summary</h5><Pill tone={TONE[review]}>{stateText}</Pill></div>
    {(warnings || []).map((w, i) => <p key={i} className="kb-warn">{w}</p>)}
    {canApprove ? <>
      <textarea value={text} maxLength={600} rows={3} onChange={e => setText(e.target.value)} aria-label="Tagalog summary" />
      <div className="kb-row">
        <button type="button" className="kb-btn is-primary" disabled={busy || !text.trim()} onClick={() => save(true)}>Save and approve</button>
        {review !== 'hidden' && <button type="button" className="kb-btn" disabled={busy} onClick={() => save(false)}>Hide from residents</button>}
      </div>
    </> : <p className="kb-text">{unit.content}</p>}
  </div>
}

function CardBlock({ card, canApprove, onDecide }) {
  return <div className="kb-block">
    <div className="kb-block-head"><h5>Knowledge card: {card.service_name}</h5><Pill tone={TONE[card.status]}>{card.status === 'approved' ? 'Approved' : card.status === 'retired' ? 'Retired' : 'Draft'}</Pill></div>
    <dl className="kb-facts-list">
      {money(card) && <><dt>Fee</dt><dd>{money(card)}</dd></>}
      {card.office_hours && <><dt>Hours</dt><dd>{card.office_hours}</dd></>}
      {card.processing_time && <><dt>Processing time</dt><dd>{card.processing_time}</dd></>}
      {card.office && <><dt>Office</dt><dd>{card.office}</dd></>}
      {(card.requirements || []).length > 0 && <><dt>Requirements</dt><dd>{card.requirements.join('; ')}</dd></>}
      {(card.steps || []).length > 0 && <><dt>Steps</dt><dd>{card.steps.map((s, i) => `${i + 1}. ${s}`).join(' ')}</dd></>}
    </dl>
    {canApprove && <div className="kb-row">
      {card.status !== 'approved' && <button type="button" className="kb-btn is-primary" onClick={() => onDecide(card, true)}>Approve card</button>}
      {card.status === 'approved' && <button type="button" className="kb-btn" onClick={() => onDecide(card, false)}>Retire card</button>}
    </div>}
  </div>
}

function SectionRow({ section, data, version, canApprove, open, onToggle, onDecide, onSaved }) {
  const cards = data.cards.filter(c => c.section_id === section.id)
  const activeCards = cards.filter(c => c.status !== 'retired')
  const tagalog = (data.tagalog || []).find(u => u.section_id === section.id)
  const facts = data.facts?.[section.id] || []
  const flags = (data.tagalog_warnings?.[section.id] || []).length + (data.uncovered?.[section.id]?.length ? 1 : 0) + (data.enrich_errors?.[section.id] ? 1 : 0)
  const cardState = activeCards.length ? (activeCards.every(c => c.status === 'approved') ? 'approved' : 'draft') : null
  const tlState = tagalog ? (tagalog.review_state || 'auto') : null
  return <div className={`kb-section ${open ? 'is-open' : ''}`}>
    <button type="button" className="kb-section-head" aria-expanded={open} onClick={onToggle}>
      <span className="kb-section-title">{section.heading || 'Untitled section'}{section.page_start ? <small>Page {section.page_start}</small> : null}</span>
      <span className="kb-section-marks">
        {section.is_boilerplate && <Pill>Low priority</Pill>}
        {cardState && <Pill tone={TONE[cardState]}>Card {cardState === 'approved' ? 'approved' : 'draft'}</Pill>}
        {tlState && <Pill tone={TONE[tlState]}>Tagalog {tlState === 'approved' ? 'approved' : tlState === 'hidden' ? 'hidden' : 'draft'}</Pill>}
        {flags > 0 && <Pill tone="warn">{flags} to check</Pill>}
      </span>
    </button>
    {open && <div className="kb-section-body">
      {data.enrich_errors?.[section.id] && <p className="kb-warn">{data.enrich_errors[section.id]}</p>}
      {data.uncovered?.[section.id]?.length > 0 && <p className="kb-warn">These figures are not captured in any fact: {data.uncovered[section.id].join(', ')}. Please check that the card covers them.</p>}
      {section.summary && <div className="kb-block"><h5>Summary</h5><p className="kb-text">{section.summary}</p></div>}
      {cards.map(card => <CardBlock key={card.id} card={card} canApprove={canApprove} onDecide={onDecide} />)}
      {tagalog && <TagalogEditor unit={tagalog} warnings={data.tagalog_warnings?.[section.id]} version={version} canApprove={canApprove} onSaved={onSaved} />}
      {facts.length > 0 && <div className="kb-block"><h5>Facts found ({facts.length})</h5>
        <ul className="kb-facts">{facts.map((f, i) => <li key={i}><Pill>{f.type.replace('_', ' ')}</Pill> <span>{f.value}{f.applies_to ? ` (${f.applies_to})` : ''}</span><q>{f.quote}</q></li>)}</ul></div>}
      <div className="kb-block"><h5>Original text</h5><p className="kb-text">{section.content}</p></div>
    </div>}
  </div>
}

function VersionReview({ version, canApprove, onChanged }) {
  const { showToast } = useToast()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [openId, setOpenId] = useState(null)
  const [filling, setFilling] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = useCallback(() => documentRequest('/kb/review', { version_id: version.id }).then(r => { setData(r); setError('') }).catch(e => setError(e.message)), [version.id])
  useEffect(() => { setData(null); setOpenId(null); load() }, [load])

  async function decide(card, approve) {
    try { await documentRequest('/kb/card', { card_id: card.id, approve }); showToast(approve ? 'The card is approved.' : 'The card is retired.', 'success'); await load(); onChanged() }
    catch (e) { showToast(e.message, 'error') }
  }
  async function approveAll() {
    if (!window.confirm('Approve every draft card of this version? The chatbot will answer fees, hours and requirements from them. Each one was checked against the document text by code.')) return
    try { const r = await documentRequest('/kb/card-all', { version_id: version.id }); showToast(`${r.approved} card(s) approved.`, 'success'); await load(); onChanged() }
    catch (e) { showToast(e.message, 'error') }
  }
  async function fillTagalog() {
    setFilling(true)
    try { const r = await documentRequest('/kb/tagalog-fill', { version_id: version.id }); showToast(`${r.written} Tagalog summaries were written. Please read each one, correct it if needed, then approve it.`, 'success'); await load() }
    catch (e) { showToast(e.message, 'error') } finally { setFilling(false) }
  }
  async function run(path, body, ok, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(true)
    try { await documentRequest(path, body); showToast(ok, 'success'); onChanged() } catch (e) { showToast(e.message, 'error') } finally { setBusy(false) }
  }

  const summary = useMemo(() => {
    if (!data) return null
    const body = data.sections.filter(s => !s.is_boilerplate)
    const cards = data.cards
    const tl = data.tagalog || []
    return {
      sections: data.sections.length,
      cardsApproved: cards.filter(c => c.status === 'approved').length, cards: cards.length,
      draftCards: cards.filter(c => c.status === 'draft').length,
      tlApproved: tl.filter(u => u.review_state === 'approved').length, tl: tl.length,
      missingTagalog: body.filter(s => !tl.some(u => u.section_id === s.id)).length,
    }
  }, [data])

  if (error) return <p className="kb-error">{error}</p>
  if (!data) return <p className="kb-note">Loading the sections, please wait.</p>
  const ready = version.status === 'ready'
  return <div className="kb-review">
    <div className="kb-version-bar">
      <div>
        <strong>Version {version.version_no}</strong> <Pill tone={TONE[version.status]}>{VERSION_LABEL[version.status] || version.status}</Pill>
        <p className="kb-note">{when(version.published_at || version.created_at)}{version.health_score != null && ` · Reading quality ${Math.round(version.health_score * 100)}%`}{version.page_count ? ` · ${version.page_count} page(s)` : ''}</p>
      </div>
      {canApprove && ready && <button type="button" className="kb-btn is-primary" disabled={busy} onClick={() => run('/kb/publish', { version_id: version.id }, 'This version is now live.', 'Publish this version? Residents will start receiving answers from it.')}>Publish this version</button>}
    </div>
    {(version.parse_report?.warnings || []).map((w, i) => <p key={i} className="kb-warn">{w}</p>)}
    <div className="kb-progress">
      <div><strong>{summary.sections}</strong><span>Sections</span></div>
      <div><strong>{summary.cardsApproved} of {summary.cards}</strong><span>Cards approved</span></div>
      <div><strong>{summary.tlApproved} of {summary.tl}</strong><span>Tagalog approved</span></div>
    </div>
    {canApprove && (summary.draftCards > 0 || summary.missingTagalog > 0) && <div className="kb-bulk">
      {summary.draftCards > 0 && <button type="button" className="kb-btn is-primary" onClick={approveAll}>Approve all {summary.draftCards} draft cards</button>}
      {summary.missingTagalog > 0 && <button type="button" className="kb-btn" disabled={filling} onClick={fillTagalog}>{filling ? 'Writing, about 5 seconds per section' : `Write ${summary.missingTagalog} missing Tagalog summaries`}</button>}
    </div>}
    <div className="kb-sections">
      {data.sections.map(s => <SectionRow key={s.id} section={s} data={data} version={version} canApprove={canApprove} open={openId === s.id}
        onToggle={() => setOpenId(openId === s.id ? null : s.id)} onDecide={decide} onSaved={load} />)}
    </div>
  </div>
}

function DocumentDetail({ doc, canApprove, onChanged }) {
  const { showToast } = useToast()
  const versions = useMemo(() => newestFirst(doc.versions), [doc.versions])
  const [versionId, setVersionId] = useState(() => (versions.find(v => v.status === 'ready') || versions.find(v => v.status === 'published') || versions[0])?.id || null)
  const [busy, setBusy] = useState(false)
  const state = documentState(doc)
  const archived = doc.status === 'archived'
  const hasLive = doc.versions.some(v => v.status === 'published')
  const hasEarlier = doc.versions.some(v => v.status === 'superseded')
  const version = versions.find(v => v.id === versionId) || versions[0]
  async function run(path, body, ok, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return
    setBusy(true)
    try { await documentRequest(path, body); showToast(ok, 'success'); onChanged() } catch (e) { showToast(e.message, 'error') } finally { setBusy(false) }
  }
  return <section className="kb-detail">
    <header className="kb-detail-head">
      <div><h2>{doc.title}{doc.is_sample && <Pill>Sample</Pill>}</h2><Pill tone={state.tone}>{state.label}</Pill></div>
      {canApprove && <div className="kb-row">
        {!archived && hasLive && <button type="button" className="kb-btn" disabled={busy} onClick={() => run('/kb/archive', { document_id: doc.id }, 'The document is archived.', 'Archive this document? The chatbot stops using it until it is restored.')}>Archive</button>}
        {archived && <button type="button" className="kb-btn is-primary" disabled={busy} onClick={() => run('/kb/restore', { document_id: doc.id }, 'The document is restored.')}>Restore</button>}
        {hasEarlier && <button type="button" className="kb-btn" disabled={busy} onClick={() => run('/kb/rollback', { document_id: doc.id }, 'The previous version is live again.', 'Go back to the previous version of this document?')}>Roll back to the previous version</button>}
      </div>}
    </header>
    {versions.length > 1 && <nav className="kb-versions" aria-label="Versions">
      {versions.map(v => <button type="button" key={v.id} className={v.id === version?.id ? 'is-active' : ''} onClick={() => setVersionId(v.id)}>Version {v.version_no}<small>{VERSION_LABEL[v.status] || v.status}</small></button>)}
    </nav>}
    {version && version.status !== 'processing' && version.status !== 'failed'
      ? <VersionReview key={version.id} version={version} canApprove={canApprove} onChanged={onChanged} />
      : <p className="kb-note">{version?.status === 'failed' ? 'This version could not be processed. Please upload the document again.' : 'This version is still being prepared. Please check again in a few minutes.'}</p>}
  </section>
}

function DocumentList({ docs, selectedId, onSelect, canEdit, uploadOpen, onUploadToggle, onUploaded }) {
  const [filter, setFilter] = useState('all')
  const [query, setQuery] = useState('')
  const rows = useMemo(() => docs.map(d => ({ doc: d, state: documentState(d) })).filter(({ doc, state }) =>
    (filter === 'all' ? state.key !== 'archived' : state.key === filter) && doc.title.toLowerCase().includes(query.trim().toLowerCase())), [docs, filter, query])
  const counts = useMemo(() => {
    const c = { all: 0, live: 0, review: 0, archived: 0 }
    docs.forEach(d => { const k = documentState(d).key; c[k]++; if (k !== 'archived') c.all++ })
    return c
  }, [docs])
  return <aside className="kb-list" aria-label="Documents">
    <div className="kb-list-top">
      <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search documents" aria-label="Search documents" />
      {canEdit && <button type="button" className="kb-btn is-primary" onClick={onUploadToggle}>{uploadOpen ? 'Close' : 'Upload'}</button>}
    </div>
    {uploadOpen && <UploadPanel onDone={onUploaded} onCancel={onUploadToggle} />}
    <div className="kb-filters" role="tablist">
      {[['all', 'All'], ['live', 'Live'], ['review', 'To review'], ['archived', 'Archived']].map(([key, label]) =>
        <button type="button" key={key} role="tab" aria-selected={filter === key} className={filter === key ? 'is-active' : ''} onClick={() => setFilter(key)}>{label} <small>{counts[key]}</small></button>)}
    </div>
    {rows.length === 0 && <p className="kb-note kb-pad">No documents match.</p>}
    <ul>{rows.map(({ doc, state }) => <li key={doc.id}>
      <button type="button" className={selectedId === doc.id ? 'is-active' : ''} onClick={() => onSelect(doc.id)}>
        <span className="kb-list-title">{doc.title}</span>
        <span className="kb-list-meta"><Pill tone={state.tone}>{state.label}</Pill>{doc.is_sample && <Pill>Sample</Pill>}</span>
      </button></li>)}</ul>
  </aside>
}

function TestQuestion() {
  const [question, setQuestion] = useState('')
  const [results, setResults] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function ask(event) {
    event.preventDefault()
    if (!question.trim()) return
    setBusy(true); setError('')
    try { setResults((await documentRequest('/kb/try', { question })).results) }
    catch (e) { setError(e.message); setResults(null) } finally { setBusy(false) }
  }
  return <section className="kb-panel">
    <h2>Test a question</h2>
    <p className="kb-note">See which published sections the chatbot would use to answer. Drafts are never searched.</p>
    <form onSubmit={ask} className="kb-ask">
      <input type="text" value={question} maxLength={500} onChange={e => setQuestion(e.target.value)} placeholder="For example: Magkano ang barangay clearance?" aria-label="Question" />
      <button type="submit" className="kb-btn is-primary" disabled={busy || !question.trim()}>{busy ? 'Searching' : 'Search'}</button>
    </form>
    {error && <p className="kb-error">{error}</p>}
    {results && results.length === 0 && <p className="kb-note">Nothing published matches this question. The chatbot would say that it could not find an answer.</p>}
    {results && results.map((r, i) => <article key={i} className="kb-hit">
      <div className="kb-block-head"><strong>{r.document}{r.page ? `, page ${r.page}` : ''}</strong><Pill tone={r.passes ? 'good' : 'warn'}>{r.passes ? 'Used for the answer' : 'Too weak to use'} · {Math.round(r.similarity * 100)}%</Pill></div>
      <p className="kb-text">{r.text}</p>
    </article>)}
  </section>
}

function Unanswered() {
  const [rows, setRows] = useState(null)
  useEffect(() => { documentRequest('/kb/unanswered', {}).then(r => setRows(r.questions)).catch(() => setRows([])) }, [])
  return <section className="kb-panel">
    <h2>Unanswered questions</h2>
    <p className="kb-note">Questions that residents asked and no published document covers. Please add or update a document to close each gap. Questions are erased after 30 days.</p>
    {!rows && <p className="kb-note">Loading, please wait.</p>}
    {rows && rows.length === 0 && <p className="kb-note">There are no unanswered questions at the moment.</p>}
    {rows && rows.map((r, i) => <article key={i} className="kb-hit"><div className="kb-block-head"><strong>{r.question}</strong><Pill tone="warn">Asked {r.times} time(s)</Pill></div></article>)}
  </section>
}

export default function KnowledgeBase() {
  const { user } = useAuth()
  const canEdit = can(user?.role, 'knowledgeBase', 'update')
  const canApprove = can(user?.role, 'knowledgeBase', 'approve')
  const [tab, setTab] = useState('documents')
  const [docs, setDocs] = useState(null)
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [uploadOpen, setUploadOpen] = useState(false)
  const load = useCallback(() => documentRequest('/kb/documents', {}).then(r => { setDocs(r.documents); setError('') }).catch(e => setError(e.message)), [])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (docs && !docs.some(d => d.id === selectedId)) setSelectedId(docs.find(d => documentState(d).key !== 'archived')?.id || docs[0]?.id || null) }, [docs, selectedId])
  const selected = docs?.find(d => d.id === selectedId)
  return <div className="kb">
    <header className="kb-header">
      <div><h1>Knowledge base</h1><p className="kb-note">Documents are checked against their own text. Nothing reaches residents until an authorised staff member approves and publishes it.</p></div>
      <nav className="kb-tabs" role="tablist" aria-label="Knowledge base sections">
        {[['documents', 'Documents'], ['test', 'Test a question'], ['unanswered', 'Unanswered questions']].map(([key, label]) =>
          <button type="button" key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'is-active' : ''} onClick={() => setTab(key)}>{label}</button>)}
      </nav>
    </header>
    {error && <p className="kb-error">{error}</p>}
    {tab === 'test' && <TestQuestion />}
    {tab === 'unanswered' && <Unanswered />}
    {tab === 'documents' && (!docs && !error ? <p className="kb-note">Loading, please wait.</p> : docs && <div className="kb-layout">
      <DocumentList docs={docs} selectedId={selectedId} onSelect={setSelectedId} canEdit={canEdit} uploadOpen={uploadOpen}
        onUploadToggle={() => setUploadOpen(v => !v)} onUploaded={async () => { setUploadOpen(false); await load() }} />
      {selected ? <DocumentDetail key={selected.id} doc={selected} canApprove={canApprove} onChanged={load} />
        : <section className="kb-detail kb-empty"><h2>No document selected</h2><p className="kb-note">{docs.length === 0 ? 'No documents have been uploaded yet. Please use Upload to add the first one.' : 'Please choose a document from the list.'}</p></section>}
    </div>)}
  </div>
}
