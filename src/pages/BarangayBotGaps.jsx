import { useEffect, useRef, useState } from 'react'
import { Ban, Check, CircleCheck, FilePlus, Loader2, MessageCircle, PenLine, Upload, X } from 'lucide-react'
import { readDocument, saveFix, undoFix } from '../lib/barangayBotData'
import { plainAnswer, relevantParts } from '../lib/fixAnswer'
import { Answer, DocText, Glide, useSide } from './BarangayBotSide'
import { UpdateDocument } from './BarangayBotDocFix'
import { Retest } from './BarangayBotRetest'
import { Rules, useAnswerRules } from './BarangayBotRules'
import { keepDraft, readDraft } from '../lib/answerRules'

const LIMIT = 2000
const HALL = 'Residents are sent to the Barangay Hall for now.'
const NOTHING = /^\s*(This isn't in our documents|Wala po ito sa documents|I could not find this|Wala pa po ito)/i // the bot's reply when it has no answer

/** Where a question without an answer is, for its card in Waiting and Done. */
export function gapPlace(fix, mayApprove) {
  if (fix.status === 'right') return fix.answer ? { tag: 'Taken back', tone: 'plain', now: 'The answer staff wrote is no longer used.', button: '' }
    : { tag: 'Not for the barangay', tone: 'plain', now: 'This question is no longer listed.', button: 'Answer it after all' }
  if (fix.status === 'fixed') return { tag: 'Answered', tone: 'confirmed', now: fix.approved ? 'Residents get the answer staff wrote.' : 'The bot answers this from the documents.', button: fix.approved ? 'View' : '' }
  if (!fix.answer) return { tag: 'Needs an answer', tone: 'bad', now: HALL, button: 'Add the answer', main: true }
  if (!fix.approved) return { tag: 'Waiting for approval', tone: 'warn', now: `${HALL}${mayApprove ? '' : ' Waiting for the Captain or the Administrator.'}`, button: mayApprove ? 'Review and approve' : 'View', main: mayApprove }
  return { tag: 'Last check', tone: 'warn', now: 'Residents already get this answer. One last check, then it closes.', button: 'Check and close', main: true }
}

/** The database names its steps for wrong answers. These are the same steps for a question without an answer. */
export const gapStep = (did, fix) => ({ Reported: 'Started', 'Reported again': 'Started again', 'Closed it as fixed': 'Closed it as answered', 'Marked it correct after all': fix.answer ? 'Took the answer back' : 'Removed it from the list' })[did] ?? did

/**
 * Closes one question without an answer. Staff fix or add a document, ask the bot again, or say it is not for the barangay.
 * An answer written before can still be read and changed.
 * item: a gap from the list. fix: one that was started before.
 * Asking the bot closes nothing until staff approve the reply.
 * check(question): what residents get from the staff answers. ask(question): asks the bot, and gives { answered, text }.
 */
export function GapWindow({ item, fix, mayApprove, mayAdd, names, check, ask, onKept, onChanged, onClose, onNext, left, onDocuments, onRight, library, tryOn, use, onNewVersion, onAddDocument, again: back, doc, written, similarMeaning, onOpenAnswer, onLine }) {
  const box = useRef(null), title = useRef(null), side = useSide(), news = useRef(null)
  const question = fix?.question ?? item.q, said = fix ? fix.bad_answer : item.a
  const [kept, setKept] = useState(() => fix?.status === 'fixed' ? '' : readDraft(question)) // written before, waiting for the document
  const [stage, setStage] = useState(back ? 'retest' : kept || (fix?.answer && fix.status !== 'right') ? 'review' : 'what')
  const [text, setText] = useState(kept || (fix?.answer ?? ''))
  const [saved, setSaved] = useState(fix ? { id: fix.id, status: fix.status, answer: fix.answer, approved: fix.approved } : null) // what the database has
  const [error, setError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const [heard, setHeard] = useState(null) // what the bot said when asked after saving; null until staff ask
  const [sure, setSure] = useState(true)
  const [reply, setReply] = useState(null) // what the bot said when it was asked again
  const [asking, setAsking] = useState(false)
  const [doing, setDoing] = useState('')
  const [found, setFound] = useState(null)
  const [pick, setPick] = useState(null) // staff choose; nothing is chosen for them
  const addFile = useRef(null)
  const working = stage === 'working' || asking, saving = stage === 'working' && doing !== 'Asking the bot', words = text.trim(), same = words === (saved?.answer ?? ''), isDone = saved?.status === 'fixed'
  const dirty = ['words', 'review'].includes(stage) && !same && words !== kept
  const forget = () => { keepDraft(question, null); setKept('') }

  useEffect(() => { const el = box.current; el.showModal(); return () => el.close() }, [])
  useEffect(() => { title.current?.focus() }, [stage])
  useEffect(() => {
    let here = true
    Promise.all(names.map(async name => (await readDocument(name)).map(part => ({ ...part, name }))))
      .then(all => here && setFound(all.flat()), failure => here && setFound({ error: failure.message }))
    return () => { here = false }
    // The question and the documents do not change while the window is open.
  }, [])

  // The bot's reply is brought into view once it has opened.
  useEffect(() => { const later = setTimeout(() => news.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 340); return () => clearTimeout(later) }, [asking, reply])
  const close = () => side.close(onClose)
  // Only for a reply that says something, and before a fix is started. Nothing is written for residents or published.
  const canBeRight = !!onRight && !!item && !saved && !!said && !NOTHING.test(said) && !['failed', 'refused'].includes(item.cause)
  const right = () => { onRight(item); close() }
  // Text that is not saved is kept in this browser, so closing never loses it. Only text that cannot be kept is asked about.
  function leave() {
    if (saving) return // a save takes a moment; a question to the bot can be left
    if (dirty && !leaving) { if (text.trim().length < 3 || !keepForLater()) { setLeaving(true); return } onKept?.() }
    close()
  }
  /** Runs one action with the waiting screen. After an error the window returns to the step it came from, and nothing already saved is done twice. */
  async function run(label, back, action, beside) { // beside: the window stays as it is while this runs
    setError('')
    if (beside) setAsking(true); else { setDoing(label); setStage('working') }
    let now = saved
    const keep = next => { now = { ...now, ...next }; setSaved(now) }
    const opened = async () => {
      if (!now) keep({ id: await saveFix('open', item.ids, 'unclear'), status: 'open', answer: null, approved: false })
      else if (now.status !== 'open') { await saveFix('reopen', now.id); keep({ status: 'open' }) }
    }
    try { setStage(await action({ now: () => now, keep, opened })) } catch (failure) { setError(failure.message); setStage(back) } finally { setAsking(false); onChanged() }
  }
  const save = () => run('Saving', 'review', async ({ now, keep, opened }) => {
    const fresh = !(saved?.approved && words === saved.answer)
    await opened()
    if (words !== now().answer) { await saveFix('answer', now().id, words); keep({ answer: words, approved: mayApprove }) }
    if (!now().approved && mayApprove) { await saveFix('approve', now().id); keep({ approved: true }) }
    forget()
    if (!now().approved) return 'sent'
    if (fresh) { setHeard(null); return 'review' } // staff look, and ask the bot, before it closes
    await saveFix('close', now().id, false); keep({ status: 'fixed' })
    return 'done'
  })
  // After saving, the bot is asked only when staff press the button.
  const askSaved = () => run('Asking the bot', 'review', async () => {
    const given = await check(question)
    if (given === null || (given !== undefined && !given.includes(words))) throw new Error('It is saved, but the bot does not give this answer yet. Please wait a few seconds, then try again.')
    setSure(given !== undefined); setHeard(given ?? '')
    return 'review'
  })
  // Asking only shows the reply. The question closes when staff approve it.
  const again = () => { setReply(null); return run('Asking the bot', stage, async () => { setReply(await ask(question)); return stage }, true) }
  const askNow = () => { setError(''); setReply(null); setStage('ask'); return run('Asking the bot', 'ask', async () => { setReply(await ask(question)); return 'ask' }, true) }
  const approve = () => run('Saving', stage, async ({ now, keep, opened }) => { await opened(); await saveFix('close', now().id, false); forget(); keep({ status: 'fixed' }); return 'approved' })
  const dismiss = () => run('Saving', 'what', async ({ now, keep, opened }) => { await opened(); await saveFix('close', now().id, true); keep({ status: 'right' }); return 'dismissed' })
  const hold = () => run('Saving', 'what', async ({ opened }) => { await opened(); return 'held' })
  const undo = () => run('Taking it back', 'review', async ({ now }) => { await undoFix({ ...now(), question, bad_answer: said ?? null }); return 'undone' })
  const restore = () => run('Taking it back', 'dismissed', async ({ opened }) => { await opened(); return 'held' })

    // Checked while staff write and before it is approved. A saved answer that only is shown again is left alone.
  const rules = useAnswerRules({ id: saved?.id, question, answer: words, written, sections: found, approving: mayApprove, similar: similarMeaning, off: !['words', 'review'].includes(stage) || isDone || words.length < 3 })
  function keepForLater() {
    if (!keepDraft(question, words)) { setError('This computer did not keep it. Please copy the text before you close.'); return false }
    setKept(words); return true
  }
  const ruled = <Rules rules={rules} approving={mayApprove} onOpen={onOpenAnswer} onUpdate={onNewVersion ? () => { setError(''); if (keepForLater()) setStage('update') } : null}
    onLater={() => { if (keepForLater()) close() }} />
  const stopped = !!rules.blocked && !(saved?.approved && same)
  const step = { what: 0, ask: 1, update: 1, retest: 1, words: 1, review: 2 }[stage]
  // The document the new version was chosen for, or else the one that says most about the question.
  const file = library?.find(entry => entry.name === doc && entry.versioned)
  const closest = Array.isArray(found) ? relevantParts(found, question, '', '').best[0]?.name : undefined
  const heading = { what: 'What do you want to do?', ask: 'Ask the bot again', words: 'Change the answer', update: 'Update a document', retest: 'Does the document answer it now?', working: doing,
    review: isDone ? 'The answer residents get' : rules.blocked && !(saved?.approved && same) ? 'Not saved yet' : saved?.approved && same ? 'Look, then close the question' : saved?.answer && same && !saved.approved ? (mayApprove ? 'Is this answer right?' : 'Waiting for approval') : 'Residents will get this answer',
    done: 'Done. Residents now get this answer.', sent: 'Sent for approval', held: 'It stays in your list', approved: 'Approved. The question is closed.', dismissed: 'Removed from the list', undone: 'The answer was taken back' }[stage]
  const main = (label, act, off = false) => <button type="button" className="bb-btn main" disabled={off || asking} onClick={act}>{label}</button>
  const plain = (label, act) => <button type="button" className="bb-btn" disabled={asking} onClick={act}>{label}</button>
  const closing = onNext ? <>{plain('Close', close)}{main(`Next question (${left} left)`, () => side.swap(onNext))}</> : main('Close', close)
  const askFirst = item?.cause === 'failed'
  const paper = <DocText parts={found} question={question} answer={words} />
  const matching = <DocText parts={found} question={question} answer={words} className="bb-match" />
  const bot = <section className="bb-botnow" aria-busy={asking}>
    <header><h4>What the bot says now</h4>{!asking && <button type="button" className={`bb-ai${askFirst && !reply ? ' first' : ''}`} onClick={again}>{reply ? 'Ask once more' : 'Ask the bot again'}</button>}</header>
    <Glide outer={news}>
      {asking ? <div className="bb-offer writing" role="status"><p className="bb-offer-head"><Loader2 size={15} aria-hidden="true" />Asking the bot. This can take a few seconds.</p><i /><i /><i /></div>
        : reply ? <div className="bb-offer ready"><p className="bb-offer-head"><CircleCheck size={16} aria-hidden="true" />{reply.answered ? 'The bot has an answer now' : 'The bot still has no answer'}</p><Answer text={reply.text} />
          <small>{reply.answered ? 'Nothing changes until you approve it.' : 'Please fix or add a document that has it.'}</small>
          {reply.answered && stage === 'words' && <div><button type="button" className="bb-btn small" onClick={() => setText(plainAnswer(reply.text).slice(0, LIMIT))}>Use as my answer</button></div>}</div> : null}
    </Glide>
    {!reply && !asking && <p className="bb-hint">{askFirst ? 'The bot ran into an error last time. Ask it again first.' : 'You read the reply first. The question closes only when you approve it.'}</p>}
  </section>
  const was = said && <section className="bb-was-said"><h4>What the bot said</h4><Answer text={plainAnswer(said)} /></section>
  const plate = <div className="bb-plate"><small>What the bot said</small><Answer text={plainAnswer(said ?? '') || 'The answer text was not kept.'} /></div>
  const options = [ // key, the choice, what it does, what the button does, its picture, the words on the button
    onLine ? ['line', 'Fix the document', 'Type what is right, test it, approve it.', () => side.swap(() => onLine(question, said ?? '')), PenLine]
      : onNewVersion && ['new', 'Fix the document', 'Upload the corrected file.', () => { setError(''); setStage('update') }, Upload],
    onAddDocument && ['add', 'Add a new document', 'After it is approved, ask the bot again.', () => addFile.current.click(), FilePlus, 'Choose the file'],
    ['ask', 'Ask the bot again', 'See what it answers now.', askNow, MessageCircle],
    canBeRight && ['right', 'This answer is correct', 'Residents keep getting it.', right, CircleCheck, 'Keep this answer'],
    saved?.status !== 'right' && ['not', 'Not for the barangay', 'It is not about barangay services.', dismiss, Ban, 'Remove from the list'],
  ].filter(Boolean), chosen = options.find(([key]) => key === pick)
  const link = (label, act) => <button type="button" className="bb-whole" onClick={act}>{label}</button>
  const shown = (label, body) => <section className="bb-was-said new" aria-label={label}><Answer text={body} /></section>

  return <dialog ref={box} style={side.style} className={side.className} aria-labelledby="bb-window-title" onCancel={event => { event.preventDefault(); leave() }} {...side.outside(leave)}>
    <header><div><small>Unanswered question{step != null && !isDone && ` · Step ${step + 1} of 3`}</small><p>{question}</p></div>{side.fill}<button type="button" className="bb-round" aria-label="Close" title="Close" disabled={saving} onClick={leave}><X size={18} /></button></header>{side.grip}
    <div className="bb-window-body">
      <h3 id="bb-window-title" ref={title} tabIndex={-1}>{heading}</h3>
      {error && <p className="bb-note bad" role="alert">{error}</p>}
      {stage === 'what' && <div className="bb-again"><div className="bb-again-cols">
        <section className="bb-again-left">{plate}
          <div className="bb-do" role="radiogroup" aria-labelledby="bb-window-title" onKeyDown={event => { if (event.key === 'Enter' && chosen) { event.preventDefault(); chosen[3]() } }}>
            {options.map(([key, label, note, , Icon]) => <label key={key}><input type="radio" name="bb-what" checked={pick === key} onChange={() => setPick(key)} />
              <i aria-hidden="true"><Icon size={17} /></i><span><strong>{label}{askFirst && key === 'ask' && <em>Suggested</em>}</strong><small>{askFirst && key === 'ask' ? 'The bot ran into an error last time.' : note}</small></span><Check className="bb-do-on" size={16} strokeWidth={2.4} aria-hidden="true" /></label>)}</div>
          <div className="bb-links">
            {onLine && onNewVersion && link('Upload a file instead', () => { setError(''); setStage('update') })}
            {!saved && link('I don’t have the answer yet', hold)}
          </div>
          {onAddDocument && <input ref={addFile} type="file" hidden accept=".pdf,.txt,.md" onChange={event => { const picked = event.target.files[0]; event.target.value = ''; if (picked) onAddDocument(picked) }} />}
        </section>
        <aside className="bb-again-right">{matching}</aside></div></div>}
      {stage === 'ask' && <div className="bb-again"><div className="bb-again-cols">
        <section className="bb-again-left">{plate}
          <div className={`bb-plate${asking ? ' bb-qbusy' : ''}`} role="status"><small>What the bot says now{reply && <em className={reply.answered ? 'ok' : 'bad'}>{reply.answered ? 'It has an answer now' : 'Still no answer'}</em>}</small>
            {asking ? <p>Asking the bot. This can take a few seconds.</p> : reply ? <Answer text={reply.text} /> : <p>There is no reply yet.</p>}</div>
          {!asking && <div className="bb-links">{link('Ask once more', askNow)}</div>}
          {reply && <p className="bb-hint">{reply.answered ? 'Nothing changes until you approve it.' : 'Please fix or add a document that has it.'}</p>}
        </section>
        <aside className="bb-again-right">{matching}</aside></div></div>}
      {stage === 'words' && <div className="bb-pair"><div className="bb-side bb-form">{was}
        <section className="bb-qa"><h4>Your answer<em className={text.length > LIMIT ? 'over' : ''}>{text.length} / {LIMIT}</em></h4>
          <textarea value={text} onChange={event => setText(event.target.value)} autoFocus aria-label="The answer residents will get" placeholder="Write the answer in short, clear sentences." />
          <small className={text.length > LIMIT ? 'over' : ''}>{text.length > LIMIT ? `Please shorten it by ${text.length - LIMIT} characters.` : 'Please leave out names and contact numbers of residents.'}</small></section>
        {ruled}{bot}</div>{paper}</div>}
      {stage === 'update' && <div className="bb-pair"><div className="bb-side bb-form">{was}<UpdateDocument names={names} preset={closest} onFile={onNewVersion} /></div>{paper}</div>}
      {stage === 'retest' && (file ? <Retest question={question} before={plainAnswer(said ?? '')} file={file} ask={tryOn} use={use} mayApprove={mayApprove} onFixed={approve} onWrong={() => setStage(kept ? 'review' : 'what')} onLater={close} onFile={onNewVersion} />
        : <p>The new version could not be found. Please look in the Documents tab.</p>)}
      {stage === 'working' && <p role="status">Please wait. This can take a few seconds.</p>}
      {stage === 'review' && <>{shown('The answer', words)}{heard && !isDone && same && saved?.approved && <section className="bb-botnow"><h4>What the bot says now</h4><Answer text={heard} /></section>}{ruled}{!stopped && <p className="bb-window-note">{isDone ? 'This is what residents get now.' : saved?.answer && same && !saved.approved && !mayApprove ? `The Captain or the Administrator needs to approve this. ${HALL}`
        : saved?.approved && same ? (heard === null ? 'Residents get this now. Ask the bot again to check it, then close the question.' : 'Residents get this now. Close the question when you are happy with it.') : mayApprove ? 'When you save, residents get this answer. You then look once more and close the question.' : 'The Captain or the Administrator approves it first. Until then, residents are sent to the Barangay Hall.'}</p>}
        {kept && <p className="bb-window-note">This is the answer you kept. <button type="button" className="bb-whole" onClick={() => { forget(); setText(saved?.answer ?? ''); setStage(saved?.answer ? 'review' : 'what') }}>Discard it</button></p>}</>}
      {stage === 'done' && <>{shown('The answer', words)}<p className="bb-window-note">{sure ? 'The bot was checked and gives this answer.' : 'It is saved, but the bot could not be checked. Please ask it this question in Test the bot.'}</p></>}
      {stage === 'approved' && <>{reply && shown('The reply you approved', plainAnswer(reply.text))}<p className="bb-window-note">It is under Done. The bot answers it from the documents.</p></>}
      {stage === 'sent' && <p>The Captain or the Administrator will see it. After approval, residents get your answer. Until then, they are sent to the Barangay Hall.</p>}
      {stage === 'held' && <p>Residents who ask this are sent to the Barangay Hall. When you have the answer, open it in Reports.</p>}
      {stage === 'dismissed' && <p>This question will not be listed again. You can still find it in Reports under Done.</p>}
      {stage === 'undone' && <p>The question is back in Reports.</p>}
    </div>
    {leaving ? <footer className="ask" role="alertdialog" aria-label="Leave without saving?"><p>Leave without saving?</p>{plain('Leave', close)}{main('Keep working', () => setLeaving(false))}</footer>
      : stage !== 'working' && <footer>
        {stage === 'what' && <>{!chosen && <small className="bb-waitwhy">Choose one</small>}{main(chosen ? chosen[5] ?? chosen[1] : 'Continue', () => chosen[3](), !chosen)}</>}
        {stage === 'ask' && <>{plain('Back', () => { setReply(null); setStage('what') })}{main('Approve and close', approve, !reply?.answered)}</>}
        {stage === 'words' && <>{plain('Back', () => { if (saved?.answer && saved.status !== 'right') { setText(saved.answer); setStage('review') } else setStage('what') })}{main('Next', () => setStage('review'), words.length < 3 || text.length > LIMIT || !!rules.same.length)}</>}
        {stage === 'review' && <>{isDone && same && saved.approved && mayApprove && <button type="button" className="bb-btn left" onClick={undo}>Take it back</button>}
          {plain(saved?.answer && same ? 'Change it' : 'Back', () => setStage('words'))}
          {(isDone || (saved?.answer && !saved.approved && !mayApprove)) && same ? main('Close', close) : saved?.approved && same && heard === null ? main('Ask the bot again', askSaved) : main(!mayApprove && !(saved?.approved && same) ? 'Send for approval' : saved?.approved && same ? 'Close the question' : saved?.answer && same ? 'Approve' : 'Save', save, !!rules.blocked && !(saved?.approved && same))}</>}
        {stage === 'done' && <><button type="button" className="bb-btn left" onClick={undo}>Undo</button>{closing}</>}
        {stage === 'dismissed' && <><button type="button" className="bb-btn left" onClick={restore}>Undo</button>{closing}</>}
        {['update', 'retest'].includes(stage) && plain('Back', () => setStage('what'))}
        {['approved', 'sent', 'held', 'undone'].includes(stage) && closing}
      </footer>}
  </dialog>
}
