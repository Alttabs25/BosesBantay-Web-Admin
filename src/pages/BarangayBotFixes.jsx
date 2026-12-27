import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, X } from 'lucide-react'
import { readDocument, saveFix, undoFix } from '../lib/barangayBotData'
import { amountsIn, changes, hasValue, partsAbout, peso, plainAnswer, sourcesOf, swapAmounts, valueOf } from '../lib/fixAnswer'

const LIMIT = 2000
const at = time => new Date(time).toLocaleString('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const amountsChanged = (before, after) => {
  const left = amountsIn(before).map(item => item.value), now = amountsIn(after).map(item => item.value)
  return { gone: left.filter(value => !now.includes(value)), added: now.filter(value => !left.includes(value)) }
}

/** Where a saved fix is, what comes next, and who it is waiting for. */
function placeOf(fix, mayApprove) {
  if (fix.status === 'right') return { tag: 'Kept', tone: 'plain', now: 'The bot answers from the documents.', button: '' }
  if (fix.status === 'fixed') return { tag: 'Corrected', tone: 'confirmed', now: fix.approved ? 'Residents get the corrected answer.' : 'The bot answers from the documents again.', button: 'View' }
  if (!fix.answer) return { tag: 'Needs the right answer', tone: 'bad', now: 'Residents are sent to the Barangay Hall for now.', button: 'Continue', main: true }
  if (!fix.approved) return { tag: 'Needs approval', tone: 'warn', now: `Residents are sent to the Barangay Hall for now.${mayApprove ? '' : ' Waiting for the Captain or the Administrator.'}`, button: mayApprove ? 'Review' : 'View', main: mayApprove }
  return { tag: 'Almost done', tone: 'warn', now: 'Residents already get the corrected answer. One last check, then it closes.', button: 'Finish', main: true }
}

/** One card in Waiting or Done: where it stands first, and the steps taken on request. */
export function FixRow({ fix, mayApprove, onOpen, place = placeOf, say = did => did }) {
  const { tag, tone, now, button, main } = place(fix, mayApprove), last = fix.history.at(-1), steps = fix.history.length
  const { gone, added } = fix.answer ? amountsChanged(fix.bad_answer, fix.answer) : { gone: [], added: [] }
  return <li className="bb-item">
    <p className="bb-item-top"><em className={`bb-tag ${tone}`}>{tag}</em><span>{fix.topic}</span><time dateTime={last.at}>{at(last.at)}, {last.who}</time></p>
    <strong>{fix.question}</strong>
    {fix.status !== 'right' && gone.length > 0 && added.length > 0 && <p className="bb-swap"><s>{gone.map(peso).join(', ')}</s><ArrowRight size={14} aria-label="changed to" /><b>{added.map(peso).join(', ')}</b></p>}
    <p>{now}</p>
    <div className="bb-item-end"><details><summary>History ({steps} {steps === 1 ? 'step' : 'steps'})</summary><ol>{[...fix.history].reverse().map((step, index) => <li key={index}><span>{say(step.did, fix)}</span><small>{step.who}, {at(step.at)}</small></li>)}</ol></details>
      {button && <button type="button" className={`bb-btn small${main ? ' main' : ''}`} onClick={onOpen}>{button}</button>}</div></li>
}

const Changed = ({ parts, as: Tag }) => <p className="bb-answer">{parts.map(([text, changed], index) => changed && text.trim() ? <Tag key={index}>{text}</Tag> : text)}</p>

const marked = (text, values) => text.split(/(\d[\d,]*(?:\.\d+)?)/).map((piece, index) => index % 2 && values.includes(valueOf(piece)) ? <mark key={index}>{piece}</mark> : piece)

/** What the document says about this, with the bot's amounts marked. */
function InDocument({ found, values }) {
  const [whole, setWhole] = useState(false)
  if (!found) return <p>Opening the document.</p>
  if (found.error) return <p>{found.error}</p>
  if (!found.name) return <p>This answer did not name a document. Please check it with the paper copy.</p>
  const list = whole ? found.sections : found.parts
  return <>{!list.length && <p>The matching part was not found. Please open the whole document.</p>}
    {list.map(item => <section key={item.id}>{item.page != null && <small>Page {item.page}</small>}{item.heading && <h5>{item.heading}</h5>}<p className="bb-answer">{marked(item.text, values)}</p></section>)}
    {found.sections.length > found.parts.length && <button type="button" className="bb-whole" onClick={() => setWhole(!whole)}>{whole ? 'Show only the matching part' : 'Show the whole document'}</button>}</>
}

/**
 * Corrects one answer from start to finish: what is wrong, the right words, then a look at exactly what residents will get.
 * Saving is the last step for staff. The window then checks the bot and closes the fix itself.
 * item: an answer to check. fix: one that was started before. check(question): what residents get now, null when the bot does not have it, undefined when it cannot tell.
 */
export function FixWindow({ item, fix, mayApprove, names, check, onChanged, onRight, onClose, onNext, left, onDocuments }) {
  const box = useRef(null), title = useRef(null)
  const question = fix?.question ?? item.q, said = fix?.bad_answer ?? item.a ?? '', before = useMemo(() => plainAnswer(said), [said])
  const amounts = useMemo(() => amountsIn(before), [before]), values = amounts.map(entry => entry.value)
  const [stage, setStage] = useState(!fix || !fix.answer ? 'what' : 'review')
  const [how, setHow] = useState('words') // the way staff chose to correct it, so Back returns there
  const [typed, setTyped] = useState(() => Object.fromEntries(amounts.map(entry => [entry.value, ''])))
  const [text, setText] = useState(fix?.answer ?? before)
  const [saved, setSaved] = useState(fix ? { id: fix.id, status: fix.status, answer: fix.answer, approved: fix.approved } : null) // what the database has
  const [error, setError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const [sure, setSure] = useState(true) // the bot was checked
  const [found, setFound] = useState(null)
  const working = stage === 'working', ended = ['done', 'sent', 'held', 'undone'].includes(stage)
  const dirty = !ended && !working && (text !== (saved?.answer ?? before) || Object.values(typed).some(Boolean))
  const isDone = saved?.status === 'fixed', same = text.trim() === (saved?.answer ?? '')

  useEffect(() => { const el = box.current; el.showModal(); return () => el.close() }, [])
  useEffect(() => { title.current?.focus() }, [stage])
  useEffect(() => {
    let here = true
    const [source] = sourcesOf(said, names)
    if (!source) { setFound({}); return }
    readDocument(source.name).then(sections => here && setFound({ name: source.name, sections, parts: partsAbout(sections, source.pages, question, values) }), failure => here && setFound({ name: source.name, error: failure.message }))
    return () => { here = false }
    // The answer does not change while the window is open.
  }, [])

  const swaps = new Map(Object.entries(typed).filter(([, value]) => value.trim()).map(([old, value]) => [Number(old), valueOf(value)]))
  const badAmount = Object.values(typed).some(value => value.trim() && !/^\s*₱?\s*(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?\s*$/.test(value))
  const { gone, added } = amountsChanged(before, text)
  const stillSays = stage === 'done' && found?.parts?.some(part => hasValue(part.text, gone)) && gone.length > 0 && added.length > 0

  function leave() { if (working) return; if (dirty && !leaving) setLeaving(true); else onClose() }
  function start(way) { setError(''); setHow(way); setStage(way) }

  /** Saves, and for the Captain or Administrator also checks the bot and closes. A step that was saved is not done again after an error. */
  async function save() {
    const words = text.trim(); let now = saved
    const keep = next => { now = { ...now, ...next }; setSaved(now) }
    setError(''); setStage('working')
    try {
      if (!now) keep({ id: await saveFix('open', item.ids, gone.length && added.length ? 'fee' : 'unclear'), status: 'open' })
      if (now.status === 'fixed') { await saveFix('reopen', now.id); keep({ status: 'open' }) }
      if (words !== now.answer) { await saveFix('answer', now.id, words); keep({ answer: words, approved: mayApprove }) }
      if (!now.approved && mayApprove) { await saveFix('approve', now.id); keep({ approved: true }) }
      if (!now.approved) { setStage('sent'); return }
      const given = await check(question)
      if (given === null || (given !== undefined && !given.includes(words))) throw new Error('It is saved, but the bot does not give the new answer yet. Please wait a few seconds, then try again.')
      setSure(given !== undefined)
      await saveFix('close', now.id, false); keep({ status: 'fixed' }); setStage('done')
    } catch (failure) { setError(failure.message); setStage('review') } finally { onChanged() }
  }
  /** Staff know it is wrong but do not have the right answer yet. */
  async function hold() {
    setError(''); setStage('working')
    try { if (!saved) setSaved({ id: await saveFix('open', item.ids, amounts.length ? 'fee' : 'unclear'), status: 'open', answer: null, approved: false }); setStage('held') }
    catch (failure) { setError(failure.message); setStage('what') } finally { onChanged() }
  }
  async function nothingWrong() {
    if (!saved) { onRight(item); onClose(); return }
    setError(''); setStage('working')
    try { await saveFix('close', saved.id, true); onChanged(); onClose() } catch (failure) { setError(failure.message); setStage('what'); onChanged() }
  }
  async function undo() {
    setError(''); setStage('working')
    try { await undoFix({ ...saved, question, bad_answer: said }); setStage('undone') } catch (failure) { setError(failure.message); setStage('review') } finally { onChanged() }
  }

  const step = { what: 0, amount: 1, words: 1, review: 2, working: 2 }[stage]
  const heading = { what: 'What is wrong with this answer?', amount: amounts.length > 1 ? 'What are the right amounts?' : 'What is the right amount?', words: 'Correct the answer', working: 'Saving and checking the bot',
    review: isDone ? 'Corrected answer' : saved?.answer && same && !saved.approved ? (mayApprove ? 'Is this correction right?' : 'Waiting for approval') : 'Residents will get this answer',
    done: 'Done. Residents now get the corrected answer.', sent: 'Sent for approval', held: 'Residents are no longer given this answer', undone: 'The correction was taken back' }[stage]
  const main = (label, run, off = false) => <button type="button" className="bb-btn main" disabled={off} onClick={run}>{label}</button>
  const plain = (label, run) => <button type="button" className="bb-btn" onClick={run}>{label}</button>
  const closing = onNext ? <>{plain('Close', onClose)}{main(`Next answer (${left} left)`, onNext)}</> : main('Close', onClose)
  const choice = (label, note, run) => <button type="button" className="bb-choice" onClick={run}><span><strong>{label}</strong><small>{note}</small></span><ArrowRight size={17} aria-hidden="true" /></button>
  const [was, will] = useMemo(() => changes(before, text.trim()), [before, text])
  const paper = <div className="bb-side"><h4>What the document says{found?.name && <small>{found.name}</small>}</h4><div className="bb-side-text" tabIndex={0} role="region" aria-label="Document text"><InDocument found={found} values={values} /></div></div>

  return <dialog ref={box} className="bb-window bb-theme" aria-labelledby="bb-window-title" onCancel={event => { event.preventDefault(); leave() }}>
    <header><div><small>Question</small><p>{question}</p></div><button type="button" className="bb-round" aria-label="Close" title="Close" disabled={working} onClick={leave}><X size={18} /></button></header>
    {step != null && !isDone && <ol className="bb-way" aria-label="Steps">{['What is wrong', 'Correct it', 'Look and save'].map((name, index) => <li key={name} className={index < step ? 'past' : ''} aria-current={index === step ? 'step' : undefined}><i aria-hidden="true">{index < step ? <Check size={13} /> : index + 1}</i>{name}</li>)}</ol>}
    <div className="bb-window-body">
      <h3 id="bb-window-title" ref={title} tabIndex={-1}>{heading}</h3>
      {error && <p className="bb-note bad" role="alert">{error}</p>}

      {stage === 'what' && <div className="bb-pair"><div className="bb-side"><h4>The bot said</h4><div className="bb-side-text" tabIndex={0} role="region" aria-label="The bot's answer"><p className="bb-answer">{before || 'The answer text was not kept.'}</p></div>
        <div className="bb-choices">
          {amounts.length > 0 && choice('The fee is wrong', 'You only type the right amount.', () => start('amount'))}
          {choice(amounts.length ? 'Something else is wrong or missing' : 'Something is wrong or missing', 'You edit the words of the answer.', () => start('words'))}
          {choice('Nothing is wrong', 'Residents keep getting this answer.', nothingWrong)}
          {!saved && choice('It is wrong, but I do not have the right answer yet', 'Residents are sent to the Barangay Hall until you finish.', hold)}
        </div></div>{paper}</div>}

      {stage === 'amount' && <form id="bb-amounts" className="bb-pair" onSubmit={event => { event.preventDefault(); if (!swaps.size || badAmount) return; setText(swapAmounts(before, swaps)); setStage('review') }}>
        <div className="bb-side">{amounts.length > 1 && <p>Change only the ones that are wrong.</p>}
          {amounts.map((entry, index) => <label className="bb-amount" key={entry.value}><span>{marked(entry.line, [entry.value])}</span><span className="bb-amount-row">{typed[entry.value].trim() ? <s>{peso(entry.value)}</s> : <span>{peso(entry.value)}</span>}<ArrowRight size={16} aria-hidden="true" /><b aria-hidden="true">₱</b><input inputMode="decimal" autoFocus={index === 0} aria-label={`Right amount instead of ${peso(entry.value)}`} placeholder={entry.value.toFixed(2)} value={typed[entry.value]} onChange={event => setTyped({ ...typed, [entry.value]: event.target.value })} /></span></label>)}
          {badAmount && <p className="bb-note warn" role="alert">Please type a number only, such as 100 or 1,500.50.</p>}
          <button type="button" className="bb-whole" onClick={() => { if (!badAmount) setText(swapAmounts(before, swaps)); start('words') }}>I need to change the words too</button></div>{paper}</form>}

      {stage === 'words' && <div className="bb-pair"><div className="bb-side"><textarea value={text} onChange={event => setText(event.target.value)} autoFocus aria-label="The answer residents will get" />
        <small className={text.length > LIMIT ? 'over' : ''}>{text.length > LIMIT ? `Please shorten it by ${text.length - LIMIT} characters.` : 'Residents will read these exact words. Please leave out names and contact numbers of residents.'}{said.length === 300 && ' The end of the old answer was not kept, so please complete it.'}</small></div>{paper}</div>}

      {['review', 'working'].includes(stage) && <><div className="bb-pair even" aria-busy={working}><div className="bb-side"><h4>Before</h4><div className="bb-side-text" tabIndex={0} role="region" aria-label="Before"><Changed parts={was} as="del" /></div></div>
        <div className="bb-side new"><h4>After</h4><div className="bb-side-text" tabIndex={0} role="region" aria-label="After"><Changed parts={will} as="ins" /></div></div></div>
        <p className="bb-window-note" role="status">{working ? 'Please wait. This takes a few seconds.' : isDone ? 'This is what residents get now.' : saved?.answer && same && !saved.approved && !mayApprove ? 'The Captain or the Administrator needs to approve this. Until then, residents are sent to the Barangay Hall.'
          : mayApprove ? 'When you save, the bot is checked and this closes by itself.' : 'The Captain or the Administrator approves it first. Until then, residents are sent to the Barangay Hall.'}</p></>}

      {stage === 'done' && <><div className="bb-side new"><div className="bb-side-text" tabIndex={0} role="region" aria-label="The corrected answer"><p className="bb-answer">{text.trim()}</p></div></div>
        <p className="bb-window-note">{sure ? 'The bot was checked and gives this answer.' : 'It is saved, but the bot could not be checked. Please ask it this question in Test the bot.'}</p>
        {stillSays && <p className="bb-note warn">The document still says {gone.map(peso).join(', ')}. Please replace it when the new copy is ready. <button type="button" onClick={onDocuments}>Go to Documents</button></p>}</>}
      {stage === 'sent' && <p>The Captain or the Administrator will see it under Waiting. After approval, residents get your answer. Until then, they are sent to the Barangay Hall.</p>}
      {stage === 'held' && <p>Residents who ask this are sent to the Barangay Hall. When you have the right answer, open it again under Waiting.</p>}
      {stage === 'undone' && <p>The bot answers from the documents again. The answer is back under To check.</p>}
    </div>
    {leaving ? <footer className="ask" role="alertdialog" aria-label="Leave without saving?"><p>Leave without saving?</p>{plain('Leave', onClose)}{main('Keep working', () => setLeaving(false))}</footer>
      : !working && <footer>
        {stage === 'what' && plain('Cancel', leave)}
        {['amount', 'words'].includes(stage) && <>{plain('Back', () => { setText(saved?.answer ?? before); setStage(saved?.answer ? 'review' : 'what') })}{stage === 'amount' ? <button type="submit" form="bb-amounts" className="bb-btn main" disabled={!swaps.size || badAmount}>Next</button> : main('Next', () => setStage('review'), text.trim().length < 3 || text.length > LIMIT || text.trim() === before)}</>}
        {stage === 'review' && <>{isDone && same && saved.approved && mayApprove && <button type="button" className="bb-btn left" onClick={undo}>Take it back</button>}
          {plain(saved?.answer && same ? 'Change it' : 'Back', () => setStage(saved?.answer ? 'words' : how))}
          {(isDone || (saved?.answer && !saved.approved && !mayApprove)) && same ? main('Close', onClose) : main(!mayApprove ? 'Send for approval' : saved?.approved && same ? 'Finish' : saved?.answer && same ? 'Approve' : 'Save', save)}</>}
        {stage === 'done' && <><button type="button" className="bb-btn left" onClick={undo}>Undo</button>{closing}</>}
        {['sent', 'held', 'undone'].includes(stage) && closing}
      </footer>}
  </dialog>
}
