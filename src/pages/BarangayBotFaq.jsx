import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Check, ChevronDown, Eye, EyeOff, PenLine, Plus, Trash2, X } from 'lucide-react'
import { readDocument, sameQuestion } from '../lib/barangayBotData'
import { inTopics, outOfDate, saveFaq } from '../lib/barangayFaq'
import { partsLike } from '../lib/fixAnswer'
import { Nearby } from './BarangayBotGaps'
import { Empty, plural } from './BarangayBotParts'

const LIMIT = 2000
const day = time => new Date(time).toLocaleDateString('en', { month: 'short', day: 'numeric', year: 'numeric' })

/** Entries that wait for somebody: a text to approve, or an answer that may be out of date. */
export const needsReview = (faq, files) => Boolean(faq.faq_draft) || (!faq.faq_hidden && Boolean(outOfDate(faq, files)))

function Entry({ faq, files, open, onToggle, mayApprove, onEdit, onAct, onRemove, busy, place }) {
  const { faq_draft: draft, faq_hidden: hidden, approved } = faq, old = hidden ? '' : outOfDate(faq, files), question = approved ? faq.question : draft?.question ?? faq.question
  const tag = draft ? ['Needs approval', 'warn'] : hidden ? ['Hidden', 'plain'] : old ? ['Check again', 'warn'] : null, id = `faq-${faq.id}`
  const icon = (label, Icon, act, off = false) => <button type="button" className="bb-round" aria-label={`${label}: ${question}`} title={label} disabled={busy || off} onClick={act}><Icon size={16} /></button>
  return <li className={`bb-faq${open ? ' open' : ''}`}>
    <h5><button type="button" aria-expanded={open} aria-controls={id} onClick={onToggle}><span>{question}</span>{tag && <em className={`bb-tag ${tag[1]}`}>{tag[0]}</em>}<ChevronDown size={18} aria-hidden="true" /></button></h5>
    <div className="bb-faq-fold" id={id} inert={!open}><div>
      {approved && <p className="bb-answer">{faq.answer}</p>}
      {draft && <div className="bb-faq-draft">{approved && <><small>New version, waiting for approval</small>{draft.question !== faq.question && <strong>{draft.question}</strong>}</>}<p className="bb-answer">{draft.answer}</p>
        {mayApprove ? <button type="button" className="bb-btn main small" disabled={busy} onClick={() => onAct('approve', faq.id)}><Check size={15} aria-hidden="true" />Approve</button> : <small>{approved ? 'Residents get the text above until' : 'Residents get this after'} the Captain or the Administrator approves it.</small>}</div>}
      {old && <div className="bb-faq-draft"><p>{old} Please compare the answer with it.</p><button type="button" className="bb-btn small" disabled={busy} onClick={() => onAct('checked', faq.id)}><Check size={15} aria-hidden="true" />Still right</button></div>}
      {hidden && <p className="bb-faq-note">{faq.problem === 'faq' ? 'The bot does not use this answer while it is hidden.' : 'The bot still uses this answer, because it corrects a wrong one.'}</p>}
      <div className="bb-faq-end"><small>{[approved && faq.checked_at && `Checked ${day(faq.checked_at)}`, faq.faq_doc ?? draft?.doc].filter(Boolean).join(', ')}</small>
        {place && <>{icon('Move up', ArrowUp, () => place.move(-1), place.first)}{icon('Move down', ArrowDown, () => place.move(1), place.last)}</>}
        {approved && mayApprove && icon(hidden ? 'Show' : 'Hide', hidden ? Eye : EyeOff, () => onAct('hide', faq.id, !hidden))}
        {(mayApprove || !approved) && icon('Remove', Trash2, () => onRemove(faq))}
        <button type="button" className="bb-btn small" disabled={busy} onClick={() => onEdit(faq)}><PenLine size={15} aria-hidden="true" />Edit</button></div>
    </div></div></li>
}

/** The FAQ as residents would read it: questions in topics that open and close. faqs: those of the chosen list. all: every entry, for the order. */
export function FaqList({ faqs, all, files, find, sorting, empty, ...rest }) {
  const [open, setOpen] = useState([])
  const topics = inTopics(faqs, find)
  if (!topics.length) return find.trim() ? <Empty title="No question matches">Please try a different word.</Empty> : empty
  function move(faq, step) {
    const ids = all.filter(item => item.topic === faq.topic).map(item => item.id), at = ids.indexOf(faq.id)
    ;[ids[at], ids[at + step]] = [ids[at + step], ids[at]]
    rest.onAct('order', ids)
  }
  return topics.map(([topic, items]) => <section className="bb-group bb-faqs" key={topic}><h4>{topic}</h4><ul>{items.map((faq, index) => <Entry key={faq.id} faq={faq} files={files} {...rest} open={open.includes(faq.id)}
    onToggle={() => setOpen(open.includes(faq.id) ? open.filter(id => id !== faq.id) : [...open, faq.id])}
    place={sorting && !find.trim() && items.length > 1 ? { first: !index, last: index === items.length - 1, move: step => move(faq, step) } : null} />)}</ul></section>)
}

/** What residents ask most and the FAQ does not have. */
export function FaqIdeas({ ideas, onAdd }) {
  if (!ideas.length) return <Empty title="Nothing to suggest">Questions residents often ask will appear here.</Empty>
  return <ul className="bb-ideas">{ideas.map(idea => { const words = <><span><strong>{idea.q}</strong><small>Asked {idea.count === 1 ? 'once' : plural(idea.count, 'time')}</small></span>{onAdd && <Plus size={17} aria-hidden="true" />}</>
    return <li key={idea.id}>{onAdd ? <button type="button" aria-label={`Add to the FAQ: ${idea.q}`} onClick={() => onAdd(idea)}>{words}</button> : <div>{words}</div>}</li> })}</ul>
}

/**
 * Adds or changes one entry. faq: the entry. idea: a suggestion with the bot's answer to start from. Neither: a new one.
 * check(question): what residents get from the staff answers now.
 */
export function FaqWindow({ faq, idea, faqs, topics, names, mayApprove, check, onChanged, onClose }) {
  const box = useRef(null), title = useRef(null)
  const from = faq ? faq.faq_draft ?? { question: faq.question, topic: faq.topic, answer: faq.answer, doc: faq.faq_doc } : { question: idea?.q, topic: idea?.topic, answer: idea?.answer, doc: idea?.doc }
  const first = useRef({ question: from.question ?? '', topic: from.topic ?? 'Other', answer: from.answer ?? '', doc: from.doc ?? '' }).current
  const [form, setForm] = useState(first)
  const [stage, setStage] = useState('write')
  const [parts, setParts] = useState(null)
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [leaving, setLeaving] = useState(false)
  const working = stage === 'working', fixed = faq && faq.problem !== 'faq' // a correction stays tied to the question it corrects
  const set = key => event => setForm({ ...form, [key]: event.target.value })
  const dirty = stage === 'write' && Object.keys(first).some(key => form[key] !== first[key])
  const twin = faqs.find(item => item.id !== faq?.id && (sameQuestion(item.question, form.question) || (item.faq_draft && sameQuestion(item.faq_draft.question, form.question))))
  const ready = form.question.trim().length >= 5 && form.answer.trim().length >= 3 && form.answer.length <= LIMIT && !twin
  const found = useMemo(() => parts?.error ? parts : parts && { parts: form.question.trim() ? partsLike(parts, form.question) : [] }, [parts, form.question])

  useEffect(() => { const el = box.current; el.showModal(); return () => el.close() }, [])
  useEffect(() => { if (stage === 'done') title.current?.focus() }, [stage])
  useEffect(() => {
    let here = true
    Promise.all(names.map(async name => (await readDocument(name)).map(part => ({ ...part, name })))).then(all => here && setParts(all.flat()), failure => here && setParts({ error: failure.message }))
    return () => { here = false }
    // The documents do not change while the window is open.
  }, [])

  function leave() { if (working) return; if (dirty && !leaving) setLeaving(true); else onClose() }
  async function save() {
    setError(''); setStage('working')
    try { await saveFaq('save', { id: faq?.id, ...form, question: form.question.trim(), answer: form.answer.trim() }) }
    catch (failure) { setError(failure.message); setStage('write'); return }
    onChanged()
    if (!mayApprove) setNote('The Captain or the Administrator will see it under To review. Residents get it after it is approved.')
    else if (faq?.faq_hidden) setNote('It is still hidden. Select Show when residents may get it.')
    else {
      const given = await check(form.question).catch(() => undefined)
      setNote(given?.includes(form.answer.trim()) ? 'The bot was checked and gives this answer.' : given === undefined ? 'It is saved, but the bot could not be checked. Please ask it this question in Test the bot.' : 'It is saved. The bot can take a few seconds to use it.')
    }
    setStage('done')
  }
  const plain = (label, act) => <button type="button" className="bb-btn" onClick={act}>{label}</button>
  const main = (label, act, off = false) => <button type="button" className="bb-btn main" disabled={off} onClick={act}>{label}</button>

  return <dialog ref={box} className="bb-window bb-theme" aria-labelledby="bb-window-title" onCancel={event => { event.preventDefault(); leave() }}>
    <header><div><h3 id="bb-window-title" ref={title} tabIndex={-1}>{stage === 'done' ? (mayApprove ? 'Saved in the FAQ' : 'Sent for approval') : working ? 'Saving' : faq ? 'Edit this question' : 'Add a question'}</h3></div><button type="button" className="bb-round" aria-label="Close" title="Close" disabled={working} onClick={leave}><X size={18} /></button></header>
    <div className="bb-window-body">
      {error && <p className="bb-note bad" role="alert">{error}</p>}
      {stage === 'write' && <div className="bb-pair"><div className="bb-side bb-form">
        <label>Question<input value={form.question} onChange={set('question')} maxLength={300} autoFocus={!fixed} disabled={fixed} placeholder="As a resident would ask it" /></label>
        {fixed && <small>This answer corrects a wrong one, so its question stays the same.</small>}
        {twin && <small className="over" role="alert">This question is already in the FAQ.</small>}
        <label className="grow">Answer<textarea value={form.answer} onChange={set('answer')} autoFocus={fixed} placeholder="Residents will read your exact words." /></label>
        {form.answer.length > LIMIT && <small className="over" role="alert">Please shorten it by {form.answer.length - LIMIT} characters.</small>}
        <div className="bb-form-row"><label>Topic<select value={form.topic} onChange={set('topic')}>{[...new Set([...topics, form.topic])].map(topic => <option key={topic}>{topic}</option>)}</select></label>
          <label>Comes from<select value={form.doc} onChange={set('doc')}><option value="">Staff</option>{[...new Set([...names, form.doc].filter(Boolean))].map(name => <option key={name}>{name}</option>)}</select></label></div>
      </div><div className="bb-side"><h4>What the documents say</h4><div className="bb-side-text" tabIndex={0} role="region" aria-label="Document text"><Nearby found={found} /></div></div></div>}
      {working && <p role="status">Please wait. This can take a few seconds.</p>}
      {stage === 'done' && <><div className="bb-side new"><div className="bb-side-text"><h5>{form.question}</h5><p className="bb-answer">{form.answer}</p></div></div><p className="bb-window-note" role="status">{note}</p></>}
    </div>
    {leaving ? <footer className="ask" role="alertdialog" aria-label="Leave without saving?"><p>Leave without saving?</p>{plain('Leave', onClose)}{main('Keep working', () => setLeaving(false))}</footer>
      : !working && <footer>{stage === 'done' ? main('Close', onClose) : <>{plain('Cancel', leave)}{main(mayApprove ? 'Save' : 'Send for approval', save, !ready || (faq && !dirty && !faq.faq_draft))}</>}</footer>}
  </dialog>
}
