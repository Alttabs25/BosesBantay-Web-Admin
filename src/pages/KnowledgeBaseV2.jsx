import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { UploadCloud, ChevronDown, ChevronRight, CheckCircle2, RotateCcw } from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { can } from '../config/permissions'
import { documentRequest, filePayload } from '../lib/documentAdmin'
import './KnowledgeBaseV2.css'

const STATUS_LABEL = { processing: 'Processing', ready: 'Ready to review', published: 'Live', superseded: 'Replaced', failed: 'Failed', draft: 'Draft', archived: 'Archived' }
const when = value => value ? new Date(value).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : ''
const money = card => card.fee_note || (card.fee_amount != null ? `PHP ${card.fee_amount}` : '')

function TagalogSummary({ unit, warnings, version, canApprove, onSaved }) {
  const { showToast } = useToast()
  const [text, setText] = useState(unit.content)
  const [busy, setBusy] = useState(false)
  const draftVersion = version.status !== 'published'
  async function save(approve) {
    setBusy(true)
    try {
      const r = await documentRequest('/kb/tagalog', { unit_id: unit.id, text, approve })
      showToast(approve ? (r.is_live ? 'Tagalog summary approved and live' : 'Approved; it goes live when you publish this version') : 'Hidden from residents', 'success')
      onSaved()
    } catch (e) { showToast(e.message, 'error') } finally { setBusy(false) }
  }
  const review = unit.review_state || 'auto'
  const state = review === 'hidden' ? 'hidden from residents' : review === 'approved' ? (draftVersion ? 'approved, goes live with this version' : 'approved and live') : 'AI draft: searchable, not used as approved wording'
  return <div className="kb2-tl">
    <div className="kb2-tl-head"><strong>Tagalog summary</strong> <span className={`kb2-pill is-${review === 'approved' ? 'published' : 'draft'}`}>{state}</span></div>
    {(warnings || []).map((w, i) => <div key={i} className="kb2-warn">{w}</div>)}
    {canApprove ? <>
      <textarea value={text} maxLength={600} rows={3} onChange={e => setText(e.target.value)} aria-label="Tagalog summary" />
      <div className="kb2-actions">
        <button type="button" className="kb2-btn" disabled={busy || !text.trim()} onClick={() => save(true)}>Save and approve</button>
        {review !== 'hidden' && <button type="button" className="kb2-btn is-quiet" disabled={busy} onClick={() => save(false)}>Hide</button>}
      </div>
    </> : <p className="kb2-text">{unit.content}</p>}
  </div>
}

function Review({ version, canApprove, onChanged }) {
  const { showToast } = useToast()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [filling, setFilling] = useState(false)
  const load = useCallback(() => documentRequest('/kb/review', { version_id: version.id }).then(setData).catch(e => setError(e.message)), [version.id])
  useEffect(() => { load() }, [load])
  async function decide(card, approve) {
    try { await documentRequest('/kb/card', { card_id: card.id, approve }); showToast(approve ? 'Card approved' : 'Card retired', 'success'); await load(); onChanged() }
    catch (e) { showToast(e.message, 'error') }
  }
  async function approveAll() {
    if (!window.confirm('Approve every draft card of this version? The chatbot will answer fees, hours and requirements from them. Each one was checked against the document text by code.')) return
    try { const r = await documentRequest('/kb/card-all', { version_id: version.id }); showToast(`${r.approved} card(s) approved`, 'success'); await load(); onChanged() }
    catch (e) { showToast(e.message, 'error') }
  }
  if (error) return <p className="kb2-error">{error}</p>
  if (!data) return <p className="kb2-muted">Loading sections…</p>
  const headingOf = id => data.sections.find(s => s.id === id)?.heading
  const tagalogOf = id => (data.tagalog || []).find(u => u.section_id === id)
  const missingTagalog = data.sections.filter(sec => !sec.is_boilerplate && !tagalogOf(sec.id)).length
  async function fillTagalog() {
    setFilling(true)
    try { const r = await documentRequest('/kb/tagalog-fill', { version_id: version.id }); showToast(`Wrote ${r.written} Tagalog summaries. Read each one, fix it if needed, then approve.`, 'success'); await load() }
    catch (e) { showToast(e.message, 'error') } finally { setFilling(false) }
  }
  return <div className="kb2-review">
    {data.cards.length > 0 && <section><h4>Knowledge cards</h4>{canApprove && data.cards.some(c => c.status === 'draft') && <button type="button" className="kb2-btn" onClick={approveAll}>Approve all {data.cards.filter(c => c.status === 'draft').length} draft cards</button>}<p className="kb2-muted">The AI drafted these from the text and code checked every value against it. A card is used by the chatbot only after you approve it.</p>
      {data.cards.map(card => <div key={card.id} className="kb2-card">
        <div><strong>{card.service_name}</strong> <span className={`kb2-pill is-${card.status}`}>{card.status}</span>
          <div className="kb2-muted">From: {headingOf(card.section_id) || 'section'}</div>
          <ul>{money(card) && <li>Fee: {money(card)}</li>}{card.office_hours && <li>Hours: {card.office_hours}</li>}{card.processing_time && <li>Processing: {card.processing_time}</li>}{card.office && <li>Office: {card.office}</li>}
            {(card.requirements || []).map((r, i) => <li key={'r' + i}>Requirement: {r}</li>)}{(card.steps || []).map((r, i) => <li key={'s' + i}>Step {i + 1}: {r}</li>)}</ul></div>
        {canApprove && card.status !== 'approved' && <button type="button" className="kb2-btn" onClick={() => decide(card, true)}>Approve</button>}
        {canApprove && card.status === 'approved' && <button type="button" className="kb2-btn is-quiet" onClick={() => decide(card, false)}>Retire</button>}
      </div>)}</section>}
    {canApprove && missingTagalog > 0 && <div className="kb2-tl-fill"><span className="kb2-muted">{missingTagalog} section(s) have no Tagalog summary yet.</span>
      <button type="button" className="kb2-btn is-quiet" disabled={filling} onClick={fillTagalog}>{filling ? 'Writing… about 5 seconds per section' : 'Write Tagalog summaries'}</button></div>}
    <section><h4>Sections ({data.sections.length})</h4>
      {data.sections.map(s => <details key={s.id} className="kb2-section"><summary><span>{s.heading || 'Section'}</span>{s.is_boilerplate && <span className="kb2-pill">low priority</span>}{s.page_start && <span className="kb2-muted">p. {s.page_start}</span>}</summary>
        {s.summary && <p className="kb2-muted">{s.summary}</p>}<p className="kb2-text">{s.content}</p>
        {data.enrich_errors?.[s.id] && <div className="kb2-warn">{data.enrich_errors[s.id]}</div>}
        {data.uncovered?.[s.id]?.length > 0 && <div className="kb2-warn">Not captured in any fact: {data.uncovered[s.id].join(', ')}. Check the card covers these.</div>}
        {data.facts?.[s.id]?.length > 0 && <div className="kb2-facts"><strong>Facts found ({data.facts[s.id].length})</strong>
          <ul>{data.facts[s.id].map((f, i) => <li key={i}><span className="kb2-pill">{f.type.replace('_', ' ')}</span> {f.value}{f.applies_to ? ` (${f.applies_to})` : ''}<q>{f.quote}</q></li>)}</ul></div>}
        {tagalogOf(s.id) && <TagalogSummary unit={tagalogOf(s.id)} warnings={data.tagalog_warnings?.[s.id]} version={version} canApprove={canApprove} onSaved={load} />}</details>)}</section>
  </div>
}

function DocumentCard({ doc, canApprove, onChanged }) {
  const { showToast } = useToast()
  const [open, setOpen] = useState(false)
  const [reviewId, setReviewId] = useState(null)
  const [busy, setBusy] = useState(false)
  const archived = doc.status === 'archived'
  const live = !archived && doc.versions.find(v => v.status === 'published')
  const hasEarlier = doc.versions.some(v => v.status === 'superseded')
  async function run(path, body, ok) {
    setBusy(true)
    try { await documentRequest(path, body); showToast(ok, 'success'); onChanged() } catch (e) { showToast(e.message, 'error') } finally { setBusy(false) }
  }
  return <article className="kb2-doc">
    <button type="button" className="kb2-doc-head" onClick={() => setOpen(!open)} aria-expanded={open}>
      {open ? <ChevronDown size={18} /> : <ChevronRight size={18} />}
      <span className="kb2-doc-title">{doc.title}{doc.is_sample && <span className="kb2-pill">sample</span>}</span>
      <span className={`kb2-pill is-${live ? 'published' : archived ? 'retired' : 'draft'}`}>{live ? 'Live' : archived ? 'Archived' : 'Not live'}</span>
    </button>
    {open && <div className="kb2-doc-body">
      {canApprove && !archived && doc.versions.some(v => v.status === 'published') && <button type="button" className="kb2-btn is-quiet" disabled={busy} onClick={() => window.confirm('Archive this document? The chatbot stops using it until you restore it.') && run('/kb/archive', { document_id: doc.id }, 'Archived')}>Archive</button>}
      {canApprove && archived && <button type="button" className="kb2-btn" disabled={busy} onClick={() => run('/kb/restore', { document_id: doc.id }, 'Restored')}>Restore</button>}
      {hasEarlier && canApprove && <button type="button" className="kb2-btn is-quiet" disabled={busy} onClick={() => window.confirm('Go back to the previous version of this document?') && run('/kb/rollback', { document_id: doc.id }, 'Rolled back to the previous version')}><RotateCcw size={14} /> Roll back</button>}
      {doc.versions.map(v => <div key={v.id} className="kb2-version">
        <div><strong>Version {v.version_no}</strong> <span className={`kb2-pill is-${v.status}`}>{STATUS_LABEL[v.status] || v.status}</span>
          <div className="kb2-muted">{when(v.published_at || v.created_at)}{v.health_score != null && ` · quality ${Math.round(v.health_score * 100)}%`}{v.page_count ? ` · ${v.page_count} page(s)` : ''}</div>
          {(v.parse_report?.warnings || []).map((w, i) => <div key={i} className="kb2-warn">{w}</div>)}</div>
        <div className="kb2-actions"><button type="button" className="kb2-btn is-quiet" onClick={() => setReviewId(reviewId === v.id ? null : v.id)}>{reviewId === v.id ? 'Hide' : 'Review'}</button>
          {canApprove && v.status === 'ready' && <button type="button" className="kb2-btn" disabled={busy} onClick={() => window.confirm('Publish this version? Residents will start getting answers from it.') && run('/kb/publish', { version_id: v.id }, 'Published')}><CheckCircle2 size={14} /> Publish</button>}</div>
        {reviewId === v.id && <Review version={v} canApprove={canApprove} onChanged={onChanged} />}
      </div>)}
    </div>}
  </article>
}

function TryBox() {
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
  return <section className="kb2-try">
    <h3>Try a question</h3>
    <p className="kb2-muted">See which published sections the chatbot would use. Drafts are never searched.</p>
    <form onSubmit={ask} className="kb2-try-form">
      <input type="text" value={question} maxLength={500} onChange={e => setQuestion(e.target.value)} placeholder="For example: Magkano ang barangay clearance?" />
      <button type="submit" className="kb2-btn" disabled={busy || !question.trim()}>{busy ? 'Searching…' : 'Search'}</button>
    </form>
    {error && <p className="kb2-error">{error}</p>}
    {results && results.length === 0 && <p className="kb2-muted">Nothing published matches this question. The chatbot would say it could not find it.</p>}
    {results && results.map((r, i) => <article key={i} className="kb2-try-hit">
      <strong>{r.document}{r.page ? `, page ${r.page}` : ''}</strong>
      <span className={`kb2-pill is-${r.passes ? 'published' : 'draft'}`}>{r.passes ? 'Used for the answer' : 'Too weak to use'} · {Math.round(r.similarity * 100)}%</span>
      <p>{r.text}</p>
    </article>)}
  </section>
}

function Unanswered() {
  const [rows, setRows] = useState(null)
  useEffect(() => { documentRequest('/kb/unanswered', {}).then(r => setRows(r.questions)).catch(() => setRows([])) }, [])
  if (!rows || rows.length === 0) return null
  return <section className="kb2-try">
    <h3>Questions the documents could not answer</h3>
    <p className="kb2-muted">What residents asked that no published document covers. Add or update a document to close these gaps. Questions are erased after 30 days.</p>
    {rows.map((r, i) => <article key={i} className="kb2-try-hit"><strong>{r.question}</strong><span className="kb2-pill is-draft">asked {r.times}×</span></article>)}
  </section>
}

export default function KnowledgeBaseV2() {
  const { user } = useAuth()
  const { showToast } = useToast()
  const canEdit = can(user?.role, 'knowledgeBase', 'update')
  const canApprove = can(user?.role, 'knowledgeBase', 'approve')
  const [docs, setDocs] = useState(null)
  const [error, setError] = useState('')
  const [title, setTitle] = useState('')
  const [uploading, setUploading] = useState(false)
  const load = useCallback(() => documentRequest('/kb/documents', {}).then(r => { setDocs(r.documents); setError('') }).catch(e => setError(e.message)), [])
  useEffect(() => { load() }, [load])
  async function upload(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setUploading(true)
    try {
      const payload = await filePayload(file)
      const result = await documentRequest('/kb/index', { ...payload, title })
      showToast(`Saved as a draft: ${result.sections} sections, ${result.draft_cards} draft cards. Review it, then publish.`, 'success')
      setTitle('')
      await load()
    } catch (e) { showToast(e.message, 'error') } finally { setUploading(false) }
  }
  return <div className="kb2">
    <header className="kb2-header">
      <div><h2>Knowledge base (new)</h2><p className="kb2-muted">Uploads are read, cleaned, split into labelled sections and checked. Nothing goes live until the Barangay Captain or an administrator approves and publishes it. <Link to="/knowledge-base">Back to the current library</Link></p></div>
    </header>
    {canEdit && <section className="kb2-upload">
      <input type="text" value={title} maxLength={180} onChange={e => setTitle(e.target.value)} placeholder="Document title (optional, for example Barangay Noise Ordinance)" aria-label="Document title" disabled={uploading} />
      <label className={`kb2-btn ${uploading ? 'is-disabled' : ''}`}><UploadCloud size={16} /> {uploading ? 'Preparing… this can take a few minutes' : 'Upload PDF or TXT'}
        <input type="file" accept=".pdf,.txt,application/pdf,text/plain" onChange={upload} disabled={uploading} hidden /></label>
    </section>}
    <TryBox />
    <Unanswered />
    {error && <p className="kb2-error">{error}</p>}
    {!docs && !error && <p className="kb2-muted">Loading…</p>}
    {docs && docs.length === 0 && <p className="kb2-muted">No documents in the new knowledge base yet.</p>}
    {docs && docs.map(doc => <DocumentCard key={doc.id} doc={doc} canApprove={canApprove} onChanged={load} />)}
  </div>
}
