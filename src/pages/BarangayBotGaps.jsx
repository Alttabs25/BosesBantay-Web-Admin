import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, X } from 'lucide-react'
import { readDocument, saveFix, undoFix } from '../lib/barangayBotData'
import { partsLike } from '../lib/fixAnswer'

const LIMIT = 2000
const HALL = 'Residents are sent to the Barangay Hall for now.'

/** Where a question without an answer is, for its card in Waiting and Done. */
export function gapPlace(fix, mayApprove) {
  if (fix.status === 'right') return fix.answer ? { tag: 'Taken back', tone: 'plain', now: 'The answer staff wrote is no longer used.', button: '' }
    : { tag: 'Not for the barangay', tone: 'plain', now: 'This question is no longer listed.', button: 'Answer it after all' }
  if (fix.status === 'fixed') return { tag: 'Answered', tone: 'confirmed', now: fix.approved ? 'Residents get the answer staff wrote.' : 'The bot answers this from the documents.', button: fix.approved ? 'View' : '' }
  if (!fix.answer) return { tag: 'Needs an answer', tone: 'bad', now: HALL, button: 'Continue', main: true }
  if (!fix.approved) return { tag: 'Needs approval', tone: 'warn', now: `${HALL}${mayApprove ? '' : ' Waiting for the Captain or the Administrator.'}`, button: mayApprove ? 'Review' : 'View', main: mayApprove }
  return { tag: 'Almost done', tone: 'warn', now: 'Residents already get this answer. One last check, then it closes.', button: 'Finish', main: true }
}

/** The database names its steps for wrong answers. These are the same steps for a question without an answer. */
export const gapStep = (did, fix) => ({ Reported: 'Started', 'Reported again': 'Started again', 'Closed it as fixed': 'Closed it as answered', 'Marked it correct after all': fix.answer ? 'Took the answer back' : 'Removed it from the list' })[did] ?? did

/** The parts of all approved documents that look like they are about this question. */
export function Nearby({ found }) {
  if (!found) return <p>Looking in the documents.</p>
  if (found.error) return <p>{found.error}</p>
  if (!found.parts.length) return <p>Nothing about this was found in the documents.</p>
  return found.parts.map(part => <section key={`${part.name}-${part.id}`}><small>{part.name}{part.page != null && `, page ${part.page}`}</small>{part.heading && <h5>{part.heading}</h5>}<p className="bb-answer">{part.text}</p></section>)
}

/**
 * Closes one question without an answer. Staff write the answer, add a document, or say it is not for the barangay.
 * item: a gap from the list. fix: one that was started before.
 * check(question): what residents get from the staff answers. ask(question): asks the bot, and gives { answered, text }.
 */
export function GapWindow({ item, fix, mayApprove, mayAdd, names, check, ask, onChanged, onClose, onNext, left, onDocuments }) {
  const box = useRef(null), title = useRef(null)
  const question = fix?.question ?? item.q, said = fix ? fix.bad_answer : item.a
  const [stage, setStage] = useState(fix?.answer && fix.status !== 'right' ? 'review' : 'what')
  const [text, setText] = useState(fix?.answer ?? '')
  const [saved, setSaved] = useState(fix ? { id: fix.id, status: fix.status, answer: fix.answer, approved: fix.approved } : null) // what the database has
  const [error, setError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const [sure, setSure] = useState(true)
  const [reply, setReply] = useState(null) // what the bot said when it was asked again
  const [doing, setDoing] = useState('')
  const [found, setFound] = useState(null)
  const working = stage === 'working', words = text.trim(), same = words === (saved?.answer ?? ''), isDone = saved?.status === 'fixed'
  const dirty = ['words', 'review'].includes(stage) && !same

  useEffect(() => { const el = box.current; el.showModal(); return () => el.close() }, [])
  useEffect(() => { title.current?.focus() }, [stage])
  useEffect(() => {
    let here = true
    Promise.all(names.map(async name => (await readDocument(name)).map(part => ({ ...part, name }))))
      .then(all => here && setFound({ parts: partsLike(all.flat(), question) }), failure => here && setFound({ error: failure.message }))
    return () => { here = false }
    // The question and the documents do not change while the window is open.
  }, [])

  function leave() { if (working) return; if (dirty && !leaving) setLeaving(true); else onClose() }
  /** Runs one action with the waiting screen. After an error the window returns to the step it came from, and nothing already saved is done twice. */
  async function run(label, back, action) {
    setError(''); setDoing(label); setStage('working')
    let now = saved
    const keep = next => { now = { ...now, ...next }; setSaved(now) }
    const opened = async () => {
      if (!now) keep({ id: await saveFix('open', item.ids, 'unclear'), status: 'open', answer: null, approved: false })
      else if (now.status !== 'open') { await saveFix('reopen', now.id); keep({ status: 'open' }) }
    }
    try { setStage(await action({ now: () => now, keep, opened })) } catch (failure) { setError(failure.message); setStage(back) } finally { onChanged() }
  }
  const save = () => run('Saving and checking the bot', 'review', async ({ now, keep, opened }) => {
    await opened()
    if (words !== now().answer) { await saveFix('answer', now().id, words); keep({ answer: words, approved: mayApprove }) }
    if (!now().approved && mayApprove) { await saveFix('approve', now().id); keep({ approved: true }) }
    if (!now().approved) return 'sent'
    const given = await check(question)
    if (given === null || (given !== undefined && !given.includes(words))) throw new Error('It is saved, but the bot does not give this answer yet. Please wait a few seconds, then try again.')
    setSure(given !== undefined)
    await saveFix('close', now().id, false); keep({ status: 'fixed' })
    return 'done'
  })
  const again = () => run('Asking the bot', 'what', async ({ now, keep, opened }) => {
    const result = await ask(question); setReply(result)
    if (result.answered && now()) { await opened(); await saveFix('close', now().id, false); keep({ status: 'fixed' }) }
    return 'asked'
  })
  const dismiss = () => run('Saving', 'what', async ({ now, keep, opened }) => { await opened(); await saveFix('close', now().id, true); keep({ status: 'right' }); return 'dismissed' })
  const hold = () => run('Saving', 'what', async ({ opened }) => { await opened(); return 'held' })
  const undo = () => run('Taking it back', 'review', async ({ now }) => { await undoFix({ ...now(), question, bad_answer: said ?? null }); return 'undone' })
  const restore = () => run('Taking it back', 'dismissed', async ({ opened }) => { await opened(); return 'held' })

  const step = { what: 0, words: 1, review: 2 }[stage]
  const heading = { what: 'How should this be answered?', words: 'Write the answer', working: doing,
    review: isDone ? 'The answer residents get' : saved?.answer && same && !saved.approved ? (mayApprove ? 'Is this answer right?' : 'Waiting for approval') : 'Residents will get this answer',
    done: 'Done. Residents now get this answer.', sent: 'Sent for approval', held: 'It is now under Waiting', dismissed: 'Removed from the list', undone: 'The answer was taken back',
    asked: reply?.answered ? 'The bot answers this now' : 'The bot still has no answer' }[stage]
  const main = (label, act, off = false) => <button type="button" className="bb-btn main" disabled={off} onClick={act}>{label}</button>
  const plain = (label, act) => <button type="button" className="bb-btn" onClick={act}>{label}</button>
  const closing = onNext ? <>{plain('Close', onClose)}{main(`Next question (${left} left)`, onNext)}</> : main('Close', onClose)
  const choice = (label, note, act) => <button type="button" className="bb-choice" onClick={act}><span><strong>{label}</strong><small>{note}</small></span><ArrowRight size={17} aria-hidden="true" /></button>
  const askAgain = choice('Ask the bot again', 'If it answers now, this closes by itself.', again)
  const askFirst = item?.cause === 'failed'
  const paper = <div className="bb-side"><h4>What the documents say</h4><div className="bb-side-text" tabIndex={0} role="region" aria-label="Document text"><Nearby found={found} /></div></div>
  const shown = (label, body) => <div className="bb-side new"><div className="bb-side-text" tabIndex={0} role="region" aria-label={label}><p className="bb-answer">{body}</p></div></div>

  return <dialog ref={box} className="bb-window bb-theme" aria-labelledby="bb-window-title" onCancel={event => { event.preventDefault(); leave() }}>
    <header><div><small>Question</small><p>{question}</p></div><button type="button" className="bb-round" aria-label="Close" title="Close" disabled={working} onClick={leave}><X size={18} /></button></header>
    {step != null && !isDone && <ol className="bb-way" aria-label="Steps">{['Choose', 'Write', 'Look and save'].map((name, index) => <li key={name} className={index < step ? 'past' : ''} aria-current={index === step ? 'step' : undefined}><i aria-hidden="true">{index < step ? <Check size={13} /> : index + 1}</i>{name}</li>)}</ol>}
    <div className="bb-window-body">
      <h3 id="bb-window-title" ref={title} tabIndex={-1}>{heading}</h3>
      {error && <p className="bb-note bad" role="alert">{error}</p>}
      {stage === 'what' && <div className="bb-pair"><div className="bb-side"><div className="bb-choices">
        {askFirst && askAgain}
        {choice('Write the answer', 'Residents will read your exact words.', () => { setError(''); setStage('words') })}
        {mayAdd && choice('Add a document', 'After it is approved, the bot is asked this again.', onDocuments)}
        {!askFirst && askAgain}
        {saved?.status !== 'right' && choice('This is not for the barangay', 'It leaves the list and stays out.', dismiss)}
        {!saved && choice('I do not have the answer yet', 'Residents are sent to the Barangay Hall until you finish.', hold)}
      </div></div>{paper}</div>}
      {stage === 'words' && <div className="bb-pair"><div className="bb-side"><textarea value={text} onChange={event => setText(event.target.value)} autoFocus aria-label="The answer residents will get" placeholder="Write the answer in short, clear sentences." />
        <small className={text.length > LIMIT ? 'over' : ''}>{text.length > LIMIT ? `Please shorten it by ${text.length - LIMIT} characters.` : 'Please leave out names and contact numbers of residents.'}</small></div>{paper}</div>}
      {stage === 'working' && <p role="status">Please wait. This can take a few seconds.</p>}
      {stage === 'review' && <>{shown('The answer', words)}<p className="bb-window-note">{isDone ? 'This is what residents get now.' : saved?.answer && same && !saved.approved && !mayApprove ? `The Captain or the Administrator needs to approve this. ${HALL}`
        : mayApprove ? 'When you save, the bot is checked and this closes by itself.' : 'The Captain or the Administrator approves it first. Until then, residents are sent to the Barangay Hall.'}</p></>}
      {stage === 'done' && <>{shown('The answer', words)}<p className="bb-window-note">{sure ? 'The bot was checked and gives this answer.' : 'It is saved, but the bot could not be checked. Please ask it this question in Test the bot.'}</p></>}
      {stage === 'asked' && <>{shown('What the bot said', reply.text)}<p className="bb-window-note">{reply.answered ? 'It is now under Done. An answer with a fee also goes to Answers to check.' : 'Please write the answer, or add a document that has it.'}</p></>}
      {stage === 'sent' && <p>The Captain or the Administrator will see it under Waiting. After approval, residents get your answer. Until then, they are sent to the Barangay Hall.</p>}
      {stage === 'held' && <p>Residents who ask this are sent to the Barangay Hall. When you have the answer, open it under Waiting.</p>}
      {stage === 'dismissed' && <p>This question will not be listed again. You can still find it under Done.</p>}
      {stage === 'undone' && <p>The question is back under To answer.</p>}
    </div>
    {leaving ? <footer className="ask" role="alertdialog" aria-label="Leave without saving?"><p>Leave without saving?</p>{plain('Leave', onClose)}{main('Keep working', () => setLeaving(false))}</footer>
      : !working && <footer>
        {stage === 'what' && plain('Cancel', leave)}
        {stage === 'words' && <>{plain('Back', () => { if (saved?.answer && saved.status !== 'right') { setText(saved.answer); setStage('review') } else setStage('what') })}{main('Next', () => setStage('review'), words.length < 3 || text.length > LIMIT)}</>}
        {stage === 'review' && <>{isDone && same && saved.approved && mayApprove && <button type="button" className="bb-btn left" onClick={undo}>Take it back</button>}
          {plain(saved?.answer && same ? 'Change it' : 'Back', () => setStage('words'))}
          {(isDone || (saved?.answer && !saved.approved && !mayApprove)) && same ? main('Close', onClose) : main(!mayApprove && !(saved?.approved && same) ? 'Send for approval' : saved?.approved && same ? 'Finish' : saved?.answer && same ? 'Approve' : 'Save', save)}</>}
        {stage === 'done' && <><button type="button" className="bb-btn left" onClick={undo}>Undo</button>{closing}</>}
        {stage === 'dismissed' && <><button type="button" className="bb-btn left" onClick={restore}>Undo</button>{closing}</>}
        {stage === 'asked' && (reply.answered ? closing : <>{plain('Close', onClose)}{main('Write the answer', () => setStage('words'))}</>)}
        {['sent', 'held', 'undone'].includes(stage) && closing}
      </footer>}
  </dialog>
}
