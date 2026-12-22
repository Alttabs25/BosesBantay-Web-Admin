import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, Check } from 'lucide-react'
import { useToast } from '../../context/ToastContext'
import { documentRequest } from '../../lib/documentAdmin'
import { read, recall, remember } from '../../lib/kbStore'
import { ReviewSkeleton } from './Skeletons'
import { compareVersions, nextWaiting, openableVersions, progressOf, reviewItems } from '../../lib/knowledgeReview'
import ConfirmDialog from '../ConfirmDialog'
import SectionWork from './SectionWork'
import { Menu, Progress, State, shortDate, Thumb } from './parts'

const VERSION_STATE = { ready: ['ready', 'Not live'], published: ['live', 'Live'], superseded: ['archived', 'Older'] }
// "Section 4. Barangay Clearance": the numbering is kept, but quieter than the name.
/** A numbered heading is split so the numbers line up in their own column. */
function outlineName(heading) {
  const found = /^(section|article|chapter|rule|part)\s+([\w-]+)[.:]?\s+(.+)$/i.exec(heading || '')
  return found ? { label: `${found[1]} ${found[2]}`, number: found[2], title: found[3] } : { title: heading || 'Untitled section' }
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

export default function DocumentReview({ doc, versionId, sectionId, canApprove, canAdd, reading, edits, setEdits, onGo, onBack, onTry, onUpload, onChanged }) {
  const { showToast } = useToast()
  const versions = useMemo(() => openableVersions(doc), [doc])
  const published = versions.find(v => v.status === 'published') // stays so while archived: it is what Restore brings back
  const live = doc.status !== 'archived' && published
  const version = versions.find(v => v.id === versionId) || versions.find(v => v.status === 'ready' && (!published || v.version_no > published.version_no)) || published || versions[0]
  const [data, setData] = useState(null)
  const [checking, setChecking] = useState(false)
  const changedAt = useRef(0) // a reply asked for before a change here must not undo it
  const [failed, setFailed] = useState('')
  const [fresh, setFresh] = useState(() => new Set())
  const [errors, setErrors] = useState({})
  const [busy, setBusy] = useState('')
  const [confirm, setConfirm] = useState(null)
  const [onlyWaiting, setOnlyWaiting] = useState(false)
  const [liveSections, setLiveSections] = useState(null)
  const heading = useRef(null)
  const moveFocus = useRef(null)
  const shown = version?.id

  const wanted = useRef(shown) // the version on screen now, so a late reply about another one is ignored
  useEffect(() => { wanted.current = shown }, [shown])
  const load = useCallback(async ({ fresh = false } = {}) => {
    if (!shown) return null
    setFailed(''); setChecking(true)
    const asked = Date.now()
    try {
      const result = await read('/kb/review', { version_id: shown }, { fresh })
      if (wanted.current === shown && changedAt.current <= asked) setData({ ...result, for: shown })
      return result
    } catch (error) { if (wanted.current === shown) setFailed(error.message); return null }
    finally { if (wanted.current === shown) setChecking(false) }
  }, [shown])
  // What was loaded before shows at once; the request then brings it up to date.
  useEffect(() => { const known = shown && recall('/kb/review', { version_id: shown }); setData(known ? { ...known, for: shown } : null); setErrors({}); load() }, [shown, load])
  useEffect(() => { if (data) { const { for: id, ...result } = data; remember('/kb/review', { version_id: id }, result) } }, [data])

  const ready = data?.for === shown ? data : null
  const items = useMemo(() => ready ? reviewItems(ready, fresh) : [], [ready, fresh])
  // A newer version is compared with the live one, so staff can go straight to what changed.
  const compareWith = version && live && version.status === 'ready' ? live.id : null
  useEffect(() => {
    setLiveSections(null)
    if (!compareWith) return
    let current = true
    read('/kb/review', { version_id: compareWith }).then(result => { if (current) setLiveSections(result.sections) }).catch(() => {}) // the review works without the comparison
    return () => { current = false }
  }, [compareWith])
  const comparison = useMemo(() => ready && liveSections ? compareVersions(ready.sections, liveSections) : null, [ready, liveSections])
  const progress = progressOf(items)
  const current = items.find(item => item.id === sectionId) || items.find(item => item.state === 'todo') || items[0]
  const at = items.indexOf(current)
  const clean = items.filter(item => item.state === 'todo' && !item.flagged)
  const archived = doc.status === 'archived'

  // Stay on the section being worked on: without this, finishing the first unchecked one would jump by itself.
  useEffect(() => { if (current && sectionId !== current.id) onGo({ v: shown, s: current.id }, true) }, [current, sectionId, shown, onGo])
  useEffect(() => { if (current && moveFocus.current === current.id) { moveFocus.current = null; heading.current?.focus() } }, [current])

  const open = id => { moveFocus.current = id; onGo({ v: shown, s: id }, true) }
  const edit = (id, value) => { setErrors(previous => ({ ...previous, [id]: '' })); setEdits(previous => { const next = { ...previous }; if (value === null) delete next[id]; else next[id] = value; return next }) }
  const changed = item => item.cards.some(card => edits[card.id] && card.status !== 'retired') || (item.tagalog && edits[item.tagalog.id] !== undefined && edits[item.tagalog.id].trim() !== item.tagalog.content)

  async function saveCard(card, approve) {
    const fields = approve && edits[card.id] ? { ...edits[card.id], requirements: edits[card.id].requirements.map(x => x.trim()).filter(Boolean), steps: edits[card.id].steps.map(x => x.trim()).filter(Boolean) } : null
    try {
      const result = await documentRequest('/kb/card', { card_id: card.id, approve, ...(fields ? { fields } : {}) })
      changedAt.current = Date.now()
      setData(previous => ({ ...previous, cards: previous.cards.map(row => row.id !== card.id ? row : { ...row, ...(fields ? { ...fields, fee_note: fields.fee, fee_amount: null } : {}), status: result.status }) }))
      edit(card.id, null)
    } catch (error) { throw Object.assign(error, { item: card.id }) }
  }
  async function saveTagalog(unit, approve) {
    const text = (approve ? edits[unit.id] ?? unit.content : unit.content).trim()
    try {
      const result = await documentRequest('/kb/tagalog', { unit_id: unit.id, text, approve })
      changedAt.current = Date.now()
      setData(previous => ({ ...previous, tagalog: previous.tagalog.map(row => row.id !== unit.id ? row : { ...row, content: text.split(/\s+/).join(' '), review_state: result.review_state, is_live: result.is_live }) }))
      setFresh(previous => { const next = new Set(previous); next.delete(unit.id); return next })
      edit(unit.id, null)
    } catch (error) { throw Object.assign(error, { item: unit.id }) }
  }
  /** Runs one change; a problem is shown beside the field it belongs to. */
  async function attempt(name, work) {
    if (busy) return false
    setBusy(name)
    try { await work(); return true }
    catch (error) { if (error.item) setErrors(previous => ({ ...previous, [error.item]: error.message })); else showToast(error.message, 'error'); return false }
    finally { setBusy('') }
  }
  async function approveItem(item) {
    for (const card of item.cards) if (card.status === 'draft' || (card.status === 'approved' && edits[card.id])) await saveCard(card, true)
    const unit = item.tagalog
    if (unit && (item.tagalogWaits || (unit.review_state === 'approved' && edits[unit.id] !== undefined))) await saveTagalog(unit, true)
  }
  async function approve() {
    const wasWaiting = current.state === 'todo'
    if (!await attempt('approve', () => approveItem(current))) return
    if (!wasWaiting) { showToast('Saved'); return }
    const next = nextWaiting(items, current.id)
    if (next) open(next.id)
  }
  const use = (kind, row) => attempt('use', () => kind === 'card' ? saveCard(row, true) : saveTagalog(row, true))
  const skip = (kind, row) => attempt('skip', () => kind === 'card' ? saveCard(row, false) : saveTagalog(row, false))
  async function approveClean() {
    let count = 0
    await attempt('several', async () => { for (const item of clean) { await approveItem(item); count++ } })
    if (count) showToast(`${plural(count, 'section')} approved`)
  }
  async function act(name, path, body, message) {
    if (await attempt(name, () => documentRequest(path, body))) { showToast(message); await onChanged(); return true }
    return false
  }
  async function fill() {
    const before = new Set(ready.tagalog.map(unit => unit.id))
    if (!await attempt('fill', () => documentRequest('/kb/tagalog-fill', { version_id: shown }))) return
    const result = await load({ fresh: true })
    const added = (result?.tagalog || []).filter(unit => !before.has(unit.id))
    setFresh(previous => new Set([...previous, ...added.map(unit => unit.id)]))
    showToast(added.length ? `Tagalog written for ${plural(added.length, 'section')}` : 'No Tagalog could be written. Please try again later.', added.length ? 'success' : 'error')
  }

  async function openOriginal() {
    const tab = window.open('', '_blank') // opened now, because browsers block a window opened after waiting
    if (tab) tab.opener = null
    let url = ''
    await attempt('file', async () => { url = (await documentRequest('/kb/file', { version_id: shown })).url })
    if (url && tab) tab.location.replace(url)
    else { tab?.close(); if (url) showToast('Please allow pop-ups to open the file.', 'error') }
  }
  const missing = ready ? items.filter(item => !item.section.is_boilerplate && !item.tagalog).length : 0
  const unchecked = progress.total - progress.done
  const unsaved = items.filter(changed).length
  const menu = [
    ...(version ? [{ label: 'Open original file', onSelect: openOriginal }] : []),
    ...(canAdd && !reading ? [{ label: 'Upload new version', onSelect: onUpload }] : []),
    ...(canApprove && missing > 0 && !busy ? [{ label: `Write missing Tagalog (${missing})`, onSelect: fill }] : []),
    ...(canApprove && !archived && !busy ? [{ label: 'Archive', danger: true, onSelect: () => setConfirm({ title: 'Archive this document?', message: live ? 'The bot stops using it. You can restore it later.' : 'You can restore it later.', label: 'Archive', danger: true, run: async () => { if (await act('archive', '/kb/archive', { document_id: doc.id }, 'Archived')) onBack() } }) }] : []),
  ]
  const publish = () => setConfirm({
    title: version.status === 'superseded' ? `Make version ${version.version_no} live?` : 'Publish to residents?', danger: false, label: version.status === 'superseded' ? 'Make live' : 'Publish',
    message: [live ? `It replaces version ${live.version_no}.` : 'The bot starts using this document.', unchecked ? `${plural(unchecked, 'section')} not checked yet.` : '', unsaved ? `Unsaved changes in ${plural(unsaved, 'section')} are not included.` : ''].filter(Boolean).join(' '),
    run: () => act('publish', '/kb/publish', { version_id: shown }, 'Live') })
  // Previous, Next and Approve can move past the part of the list that shows; bring the current row back.
  const outline = useRef(null)
  useEffect(() => {
    const list = outline.current, row = list?.querySelector('[aria-current]')
    if (!row) return
    const box = list.getBoundingClientRect(), at = row.getBoundingClientRect()
    if (at.top < box.top) list.scrollTop -= box.top - at.top + 8
    else if (at.bottom > box.bottom) list.scrollTop += at.bottom - box.bottom + 8
  }, [current?.id, ready])
  const listed = onlyWaiting ? items.filter(item => item.state === 'todo' || item === current) : items
  const [stateKey, stateLabel] = archived ? ['archived', 'Archived'] : VERSION_STATE[version?.status] || ['failed', 'Could not be read']

  return <div className="kb-review">
    <header className="kb-review-head">
      <div className="kb-review-card is-title">
        <button type="button" className="kb-icon-button" aria-label="Back to documents" title="Back to documents" onClick={onBack}><ArrowLeft size={20} /></button>
        <div className="kb-review-title"><h2>{doc.title}</h2>
          <div>{versions.length > 1 ? <select aria-label="Version" value={shown} onChange={event => onGo({ v: event.target.value, s: null })}>{versions.map(v => <option key={v.id} value={v.id}>Version {v.version_no}{v === live ? ' (live)' : ''}, {shortDate(v.published_at || v.created_at)}</option>)}</select>
            : version && <span>Version {version.version_no}</span>}
            {version?.page_count > 0 && <span>{plural(version.page_count, 'page')}</span>}
            {(version?.published_at || version?.created_at) && <span>{shortDate(version.published_at || version.created_at)}</span>}</div></div>
      </div>
      <div className="kb-review-card is-facts">
        <div className="kb-review-col is-status"><span>Status</span><div><State state={stateKey}>{stateLabel}</State></div></div>
        <div className={`kb-review-col is-checked ${progress.total > 0 && progress.done === progress.total ? 'is-full' : ''}`}>
          {progress.done > 0 && <svg className="kb-ring" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="19" /><circle cx="22" cy="22" r="19" pathLength="100" strokeDasharray={`${progress.done / progress.total * 100} 100`} /></svg>}
          <span>Checked</span><div>{progress.total > 0 ? <Progress {...progress} label="Sections checked" /> : '–'}</div></div>
      </div>
      <div className="kb-actions">
        {checking && ready && <span className="kb-refreshing is-inline" role="status" aria-label="Updating" />}
        {version && !archived && (canAdd || version.status === 'published') && <button type="button" className="kb-button" onClick={() => onTry(version)}>Try the bot</button>}
        {canApprove && archived && <button type="button" className="kb-button is-primary" disabled={Boolean(busy)} onClick={() => act('restore', '/kb/restore', { document_id: doc.id }, 'Restored')}>Restore</button>}
        {canApprove && !archived && ['ready', 'superseded'].includes(version?.status) && <button type="button" className={`kb-button ${!ready || unchecked ? 'is-outline' : 'is-primary'}`} disabled={!ready || Boolean(busy)} onClick={publish}>{version.status === 'superseded' ? 'Make live' : 'Publish'}</button>}
        <Menu label="More actions" items={menu} />
      </div>
    </header>
    {(version?.parse_report?.warnings || []).map((warning, i) => <p key={i} className="kb-look">{warning}</p>)}
    {failed && ready && <p className="kb-problem" role="alert">{failed} <button type="button" className="kb-link" onClick={() => load({ fresh: true })}>Try again</button></p>}
    {failed && !ready ? <div className="kb-empty" role="alert"><strong>{failed}</strong><button type="button" className="kb-button" onClick={load}>Try again</button></div>
      : !version ? <div className="kb-empty"><strong>This file could not be read</strong>{canAdd && <button type="button" className="kb-button" disabled={Boolean(reading)} onClick={onUpload}>Choose another file</button>}</div>
      : !ready ? <ReviewSkeleton />
      : !current ? <div className="kb-empty"><strong>No sections found</strong></div>
      : <div className="kb-review-body">
        <nav className="kb-outline" aria-label="Sections">
          {progress.total > 0 && <div className="kb-outline-head"><strong>Sections</strong></div>}
          {progress.total > 0 && <div className="kb-filters" role="group" aria-label="Show"><Thumb at={onlyWaiting} />
            <button type="button" aria-pressed={!onlyWaiting} onClick={() => setOnlyWaiting(false)}>All<span>{items.length}</span></button>
            <button type="button" aria-pressed={onlyWaiting} disabled={!unchecked} onClick={() => setOnlyWaiting(true)}>To check<span>{unchecked}</span></button></div>}
          <ol ref={outline}>{listed.map((item, i) => {
            const { label, number, title } = outlineName(item.section.heading)
            return <li key={item.id} style={{ '--i': i }}><button type="button" className={`is-${item.state} ${item.flagged ? 'is-flagged' : ''}`} aria-current={item === current ? 'step' : undefined} onClick={() => open(item.id)}>
              <b aria-hidden="true">{number || '–'}</b>
              <span>{label && <small className="kb-hidden">{label} </small>}{title}{comparison?.changes[item.id] && <em>{comparison.changes[item.id].kind === 'new' ? 'New' : 'Changed'}</em>}</span>
              <i aria-hidden="true">{item.state === 'done' && <Check size={12} strokeWidth={3} />}</i>
              <span className="kb-hidden">{item.state === 'done' ? ', checked' : item.state === 'todo' ? (item.flagged ? ', needs a closer look' : ', not checked') : ''}</span></button></li>
          })}</ol>
          {comparison?.removed.length > 0 && <details className="kb-removed"><summary>Removed ({comparison.removed.length})</summary><ul>{comparison.removed.map((name, i) => <li key={i}>{name}</li>)}</ul></details>}
          <select className="kb-outline-select" aria-label="Section" value={current.id} onChange={event => open(event.target.value)}>{listed.map(item => <option key={item.id} value={item.id}>{item.state === 'done' ? '✓ ' : item.flagged ? '! ' : item.state === 'todo' ? '• ' : ''}{item.section.heading || 'Untitled section'}</option>)}</select>
          {canApprove && clean.length > 1 && <div className="kb-outline-foot"><button type="button" className="kb-button kb-bulk" disabled={Boolean(busy)} onClick={() => setConfirm({ title: `Approve ${clean.length} sections?`, message: 'These have nothing flagged. Flagged sections stay for you to read.', label: 'Approve', danger: false, run: approveClean })}>{busy === 'several' ? 'Approving…' : `Approve ${clean.length} with nothing flagged`}</button></div>}
        </nav>
        <div className="kb-stage">
          <SectionWork key={`${current.id}:${comparison ? 'compared' : ''}`} change={comparison?.changes[current.id]} onAsk={!archived && (canAdd || version.status === 'published') ? text => onTry(version, text) : null} item={current} data={ready} canApprove={canApprove && !archived} edits={edits} onEdit={edit} onUse={use} onSkip={skip} busy={Boolean(busy)} errors={errors} headingRef={heading} />
          <footer className="kb-stage-bar">
            <button type="button" className="kb-button" disabled={at <= 0} onClick={() => open(items[at - 1].id)}>Previous</button>
            <button type="button" className="kb-button" disabled={at >= items.length - 1} onClick={() => open(items[at + 1].id)}>Next</button>
            {canApprove && !archived && (current.state === 'todo' || changed(current)) && <button type="button" className="kb-button is-primary" disabled={Boolean(busy)} onClick={approve}>{busy === 'approve' ? 'Saving…' : current.state !== 'todo' ? 'Save' : changed(current) ? 'Save and approve' : 'Approve'}</button>}
            {current.state === 'done' && !changed(current) && <span className="kb-done"><Check size={16} strokeWidth={3} aria-hidden="true" />Checked</span>}
          </footer>
        </div>
      </div>}
    {busy === 'fill' && <p className="kb-floating" role="status">Writing Tagalog. This can take a few minutes.</p>}
    <ConfirmDialog open={Boolean(confirm)} onClose={() => setConfirm(null)} onConfirm={() => confirm.run()} title={confirm?.title || ''} message={confirm?.message} confirmLabel={confirm?.label} cancelLabel="Cancel" danger={Boolean(confirm?.danger)} />
  </div>
}
