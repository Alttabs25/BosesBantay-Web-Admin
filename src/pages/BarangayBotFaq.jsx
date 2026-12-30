import { useEffect, useRef, useState } from 'react'
import { Check, ChevronRight, CircleCheck, Clock, Loader2, Sparkles, X } from 'lucide-react'
import { readDocument, sameQuestion } from '../lib/barangayBotData'
import { saveFaq } from '../lib/barangayFaq'
import { plainAnswer, sourcesOf } from '../lib/fixAnswer'
import { DocText, Glide, useSide } from './BarangayBotSide'
import { Rules, useAnswerRules } from './BarangayBotRules'

const LIMIT = 2000

function Path({ approved, draft, hidden }) {
  const at = draft || !approved ? 1 : 3, last = hidden && !draft ? 'Hidden from residents' : 'With residents'
  return <ol className={`bb-path${hidden && !draft ? ' off' : ''}`} aria-label="Where this answer is">{['Written', at === 1 ? 'Waiting for approval' : 'Approved', last].map((step, index) =>
    <li key={index} className={index < at ? 'done' : index === at ? 'now' : ''} aria-current={index === at || (at === 3 && index === 2) ? 'step' : undefined}><i aria-hidden="true">{index < at && <Check size={11} />}</i>{step}</li>)}</ol>
}

// One answer read at the side, so the list stays in view behind it.
const CLUES = [['Community tax (cedula)', /cedula|sedula|community tax|\bctc\b/i], ['Business permit', /business|negosyo/i], ['Barangay clearance', /clearance/i], ['Barangay certificate', /certific|indigency|residency/i],
  ['Complaints and blotter', /complain|blotter|reklamo|summons|patawag/i], ['Garbage and cleanliness', /garbage|waste|basura/i], ['Facility rental', /\brent|court|reserv|arkila/i], ['Health and medical', /health|medical|clinic|vaccin|bakuna/i],
  ['Senior, PWD, solo parent', /senior|\bpwd\b|solo parent/i], ['Scholarship and jobs', /scholar|\bjobs?\b|trabaho/i], ['Officials and office hours', /captain|kagawad|official|office hours|bukas|\bopen\b/i], ['Fees and payments', /\bfees?\b|bayad|magkano/i]]
const guess = text => CLUES.find(([, clue]) => clue.test(text))?.[0]
const PRIVATE = /(?:\+63|\b0)9\d{2}[\s-]?\d{3}[\s-]?\d{4}\b|[\w.+-]+@[\w-]+\.[a-z]{2,}/i
export function FaqWindow({ faq, idea, faqs, topics, names, mayApprove, check, onChanged, onClose, onView, onAnother, back, drafts = [], onStart, ask, written, similarMeaning }) {
  const box = useRef(null), title = useRef(null), side = useSide()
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

  // Each document says its own things, so another source means other questions and answers.
  const [filled, setFilled] = useState(null) // the suggestion now in the form, untouched unless the text differs
  const [before, setBefore] = useState(null) // what was in the form before it was replaced
  const listed = text => faqs.some(item => sameQuestion(item.question, text) || (item.faq_draft && sameQuestion(item.faq_draft.question, text)))
  const offered = form.doc ? drafts.filter(draft => draft.doc === form.doc && !listed(draft.question) && !(filled && sameQuestion(filled.question, draft.question))).slice(0, 4) : []
  const holds = draft => ({ question: draft.question, answer: draft.answer, topic: draft.topic || form.topic })
  const typed = faq && (form.question !== first.question || form.answer !== first.answer)
  function fill(draft, next = form) { setBefore({ ...form }); setFilled(draft); setForm({ ...next, ...holds(draft) }) }
  function pick(event) {
    const doc = event.target.value, next = { ...form, doc }
    setBefore(null)
    if (faq) return setForm(next) // a saved answer is never written over
    const untouched = filled ? form.question === filled.question && form.answer === filled.answer : !form.question.trim() && !form.answer.trim()
    if (!untouched) return setForm(next)
    const draft = drafts.find(item => item.doc === doc && !listed(item.question))
    if (draft) return fill(draft, next)
    if (filled) { setBefore({ ...form }); setFilled(null); return setForm({ ...next, question: '', answer: '' }) }
    setForm(next)
  }

  const [ai, setAi] = useState({}) // asked, busy, offer, used, none, failed
  const latest = useRef(form)
  latest.current = form
  const rules = useAnswerRules({ id: faq?.id, question: form.question, answer: form.answer, written, sections: parts, approving: mayApprove, similar: similarMeaning, off: stage !== 'write' })
  const similar = rules.near
  const openOther = entry => side.swap(() => onView(entry.question))
  const held = faq ? typed : !!form.answer.trim() && !(filled && form.answer === filled.answer) // opening another answer would lose this text
  function use(offer) {
    const now = latest.current
    setBefore(null); setFilled({ question: now.question, answer: offer.answer })
    setForm({ ...now, answer: offer.answer, doc: offer.doc || now.doc, topic: now.topic === 'Other' ? offer.topic ?? now.topic : now.topic })
    setAi({ asked: now.question.trim(), used: offer, was: { ...now } })
  }
  async function write() {
    const asked = latest.current.question.trim()
    if (!ask || asked.length < 5 || ai.busy) return
    setAi({ asked, busy: true })
    try {
      const found = await ask(asked)
      if (!/(?:^|\n)(?:Source|Pinagmulan):/.test(found.text)) return setAi({ asked, none: true })
      const offer = { answer: plainAnswer(found.text).slice(0, LIMIT), doc: sourcesOf(found.text, names)[0]?.name ?? '', topic: guess(asked) }
      // Text that is already there is never replaced without being asked.
      const mine = latest.current.answer.trim()
      if (mine === offer.answer) setAi({ asked, same: true }); else if (mine) setAi({ asked, offer }); else use(offer)
    } catch (failure) { setAi({ asked, failed: failure.message }) }
  }
  // Whatever the AI did is brought into view, so it cannot happen unnoticed below the fold.
  const news = useRef(null)
  const show = () => news.current?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  useEffect(() => { const later = setTimeout(show, 340); return () => clearTimeout(later) }, [ai.busy, ai.offer, ai.used, ai.same, ai.none, ai.failed]) // once it has opened
  // Keep mine and Use this draft let the card fade before it goes.
  function answerOffer(then) { setAi(now => ({ ...now, going: true })); setTimeout(then, 200) }
  const fresh = !!ai.used && form.answer === ai.used.answer
  function settle(event) {
    const asked = form.question.trim(), topic = guess(asked)
    if (topic && form.topic === 'Other') setForm({ ...form, topic })
    // Leaving the question of a new answer drafts it, once for each wording.
    if (!faq && !form.answer.trim() && asked.length >= 8 && !twin && !similar.length && !rules.same.length && ai.asked !== asked && !event.relatedTarget?.closest('header, footer')) write()
  }
  const missing = form.question.trim().length < 5 ? 'Write the question' : twin ? 'This question is already in the FAQ' : form.answer.trim().length < 3 ? 'Write or draft the answer'
    : rules.blocked ? rules.blocked
    : form.answer.length > LIMIT ? 'Shorten the answer' : faq && !dirty && !faq.faq_draft ? 'Nothing is changed yet' : ''

  useEffect(() => { const el = box.current; el.showModal(); return () => el.close() }, [])
  useEffect(() => { if (stage === 'done') title.current?.focus() }, [stage])
  useEffect(() => {
    let here = true
    Promise.all(names.map(async name => (await readDocument(name)).map(part => ({ ...part, name })))).then(all => here && setParts(all.flat()), failure => here && setParts({ error: failure.message }))
    return () => { here = false }
    // The documents do not change while the window is open.
  }, [])

  const away = () => back ? side.swap(onClose) : side.close(onClose) // back to the answer it was opened from
  function leave() { if (working) return; if (dirty && !leaving) setLeaving(true); else away() }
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

  return <dialog ref={box} style={side.style} className={side.className} aria-labelledby="bb-window-title" onCancel={event => { event.preventDefault(); leave() }} {...side.outside(leave)}>
    <header><div><small>{faq ? 'Edit answer' : 'New answer'}{stage === 'write' && ` · ${form.topic}`}</small><h3 id="bb-window-title" ref={title} tabIndex={-1}>{stage === 'done' ? (mayApprove ? 'Saved' : 'Sent for approval') : working ? 'Saving' : faq ? 'Edit this question' : 'Add a question'}</h3></div>{side.fill}<button type="button" className="bb-round" aria-label="Close" title="Close" disabled={working} onClick={leave}><X size={18} /></button></header>{side.grip}
    <div className="bb-window-body">
      {error && <p className="bb-note bad" role="alert">{error}</p>}
      {stage === 'write' && <div className="bb-pair"><div className="bb-side bb-form">
        <section className="bb-qa"><h4><i>1</i>Question</h4>
          <input value={form.question} onChange={set('question')} onBlur={settle} aria-label="Question" maxLength={300} autoFocus={!fixed} disabled={fixed} placeholder="As a resident would ask it" />
          {fixed && <small>This answer corrects a wrong one, so its question stays the same.</small>}
          <Rules rules={{ ...rules, clash: [], missing: [], unsure: [] }} typed={held} onOpen={openOther} />
        </section>
        <section className="bb-qa grow"><h4><i>2</i>Answer<em className={form.answer.length > LIMIT ? 'over' : ''}>{form.answer.length} / {LIMIT}</em>
            {ask && <button type="button" className="bb-ai" disabled={ai.busy || form.question.trim().length < 5} onClick={write}>{ai.busy ? <Loader2 size={14} aria-hidden="true" className="turning" /> : <Sparkles size={14} aria-hidden="true" />}{ai.busy ? 'Writing' : form.answer.trim() ? 'Redraft with AI' : 'Draft with AI'}</button>}</h4>
          <Glide outer={news}>
            {ai.busy && <div className="bb-offer writing"><p className="bb-offer-head"><Loader2 size={15} aria-hidden="true" />Reading the documents and writing{form.answer.trim() ? '. Your text stays as it is.' : ''}</p><i /><i /><i /></div>}
            {ai.offer && <div className={`bb-offer ready${ai.going ? ' going' : ''}`}><p className="bb-offer-head"><CircleCheck size={16} aria-hidden="true" />New draft ready. Your answer has not changed.</p>
              <div><button type="button" className="bb-btn small main" disabled={ai.going} onClick={() => answerOffer(() => use(ai.offer))}>Use this draft</button><button type="button" className="bb-btn small" disabled={ai.going} onClick={() => answerOffer(() => setAi({ asked: ai.asked }))}>Keep mine</button></div>
              <small>New draft{ai.offer.doc && ` from ${ai.offer.doc}`}</small><p className="bb-answer">{ai.offer.answer}</p></div>}
            {fresh && <p className="bb-source-note done"><span><CircleCheck size={15} aria-hidden="true" />AI wrote the answer below{ai.used.doc && ` from ${ai.used.doc}`}. Please check it, then save.</span><button type="button" onClick={() => { setForm(ai.was); setFilled(null); setAi({ asked: ai.asked }) }}>Undo</button></p>}
            {ai.same && <p className="bb-source-note done"><span><CircleCheck size={15} aria-hidden="true" />The new draft is the same as your answer. Nothing to change.</span></p>}
            {ai.none && <p className="bb-source-note warn">The documents do not answer this. Please write it yourself, or add the document first.</p>}
            {ai.failed && <p className="bb-source-note warn">{ai.failed}</p>}
          </Glide>
          <textarea className={fresh ? 'fresh' : undefined} value={form.answer} onChange={set('answer')} aria-label="Answer" autoFocus={fixed} placeholder={ai.busy ? 'Reading the documents. This can take a few seconds.' : 'Residents will read your exact words. Or let AI draft it from the documents.'} />
          {form.answer.length > LIMIT && <small className="over" role="alert">Please shorten it by {form.answer.length - LIMIT} characters.</small>}
          {PRIVATE.test(form.answer) && <p className="bb-source-note warn" role="alert">There is a phone number or email here. Residents will read it, so please check that it may be shown.</p>}
        </section>
        <Rules rules={{ ...rules, same: [], near: [] }} approving={mayApprove} typed={held} onOpen={openOther} />
        <section className="bb-qa"><h4><i>3</i>Source and topic</h4>
          <div className="bb-form-row bb-picks"><label>Comes from<select value={form.doc} title={form.doc || undefined} onChange={pick}><option value="">Written by staff</option>{[...new Set([...names, form.doc].filter(Boolean))].map(name => <option key={name} value={name}>{name.replace(/\.(pdf|txt|md)$/i, '').replaceAll('_', ' ')}</option>)}</select></label>
            <label>Topic<select value={form.topic} onChange={set('topic')}>{[...new Set([...topics, form.topic])].map(topic => <option key={topic}>{topic}</option>)}</select></label></div>
        {before && <p className="bb-source-note" role="status"><span>{filled ? `Question and answer now come from ${form.doc}.` : 'The last suggestion was cleared. It came from another document.'}</span><button type="button" onClick={() => { setForm(before); setBefore(null); setFilled(null) }}>Undo</button></p>}
        {form.doc && !fixed && (faq ? form.doc !== first.doc : true) && (offered.length > 0 || (!form.answer.trim() && parts && !parts.error)) && <section className="bb-source">
          <h4>{faq ? 'Add a new question from this document' : 'Ready from this document'}</h4>
          {faq && <p>{typed ? 'Save or cancel your changes first.' : 'This answer stays as it is.'}</p>}
          {offered.map(draft => <button type="button" key={draft.question} disabled={typed} onClick={() => faq ? side.swap(() => onStart(draft)) : fill(draft)}><span>{draft.question}</span><ChevronRight size={15} aria-hidden="true" /></button>)}
          {!offered.length && <p>The bot has no ready question from it. Please write one using the document text.</p>}
        </section>}
        {faq && form.doc !== first.doc && !offered.length && <p className="bb-source-note">Saving keeps this question and changes only where it comes from.</p>}
        </section>
      </div><DocText parts={parts} question={form.question} answer={form.answer} doc={form.doc} /></div>}
      {working && <p role="status">Please wait. This can take a few seconds.</p>}
      {stage === 'done' && <><Path approved={mayApprove} draft={!mayApprove} hidden={faq?.faq_hidden} /><div className="bb-side new"><div className="bb-side-text"><h5>{form.question}</h5><p className="bb-answer">{form.answer}</p></div></div><p className="bb-window-note" role="status">{note}</p></>}
    </div>
    {leaving ? <footer className="ask" role="alertdialog" aria-label="Leave without saving?"><p>Leave without saving?</p>{plain('Leave', away)}{main('Keep working', () => setLeaving(false))}</footer>
      : !working && <footer>{stage === 'write' && (ai.busy || ai.offer ? <button type="button" className="bb-ready ai" onClick={show}>{ai.busy ? <Loader2 size={14} aria-hidden="true" className="turning" /> : <Sparkles size={14} aria-hidden="true" />}{ai.busy ? 'AI is writing' : 'New draft ready. Show it'}</button> : <span className={`bb-ready${missing ? '' : ' ok'}`} role="status">{missing ? <Clock size={14} aria-hidden="true" /> : <CircleCheck size={14} aria-hidden="true" />}{missing || (mayApprove ? 'Ready to save' : 'Ready to send')}</span>)}{stage === 'done' ? <>{onAnother && <button type="button" className="bb-btn left" onClick={() => side.swap(onAnother)}>Add another</button>}{plain('Close', () => side.close(onClose))}{main('View answer', () => side.swap(() => onView(form.question.trim())))}</> : <>{plain('Cancel', leave)}{main(mayApprove ? 'Save' : 'Send for approval', save, !!missing)}</>}</footer>}
  </dialog>
}
