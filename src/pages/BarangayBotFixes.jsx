import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Check, CircleCheck, MessageCircle, PenLine, Upload, X } from 'lucide-react'
import { Segments } from './BarangayBotDocs'
import { Answer, docName, useSide } from './BarangayBotSide'
import { Beside } from './BarangayBotBeside'
import { UpdateDocument } from './BarangayBotDocFix'
import { Rules, useAnswerRules } from './BarangayBotRules'
import { keepDraft, readDraft } from '../lib/answerRules'
import { Retest, unitsIn } from './BarangayBotRetest'
import { readDocument, saveFix, undoFix } from '../lib/barangayBotData'
import { amountsIn, changes, hasValue, linesAbout, partsAbout, peso, plainAnswer, sourcesOf, swapAmounts, valueOf } from '../lib/fixAnswer'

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
  if (!fix.answer) return { tag: 'Needs the right answer', tone: 'bad', now: 'Residents are sent to the Barangay Hall for now.', button: 'Correct the answer', main: true }
  if (!fix.approved) return { tag: 'Waiting for approval', tone: 'warn', now: `Residents are sent to the Barangay Hall for now.${mayApprove ? '' : ' Waiting for the Captain or the Administrator.'}`, button: mayApprove ? 'Review and approve' : 'View', main: mayApprove }
  return { tag: 'Last check', tone: 'warn', now: 'Residents already get the corrected answer. One last check, then it closes.', button: 'Check and close', main: true }
}

/** One card in Waiting or Done: where it stands first, and the steps taken on request. */
export function FixRow({ fix, mayApprove, onOpen, place = placeOf, say = did => did, extra, also }) {
  const { tag, tone, now, button, main } = place(fix, mayApprove), last = fix.history.at(-1), steps = fix.history.length
  const { gone, added } = fix.answer ? amountsChanged(fix.bad_answer, fix.answer) : { gone: [], added: [] }
  return <li className="bb-item">
    <p className="bb-item-top"><em className={`bb-tag ${tone}`}>{tag}</em><span>{fix.topic}</span><time dateTime={last.at}>{at(last.at)}, {last.who}</time></p>
    <strong>{fix.question}</strong>
    {fix.status !== 'right' && gone.length > 0 && added.length > 0 && <p className="bb-swap"><s>{gone.map(peso).join(', ')}</s><ArrowRight size={14} aria-label="changed to" /><b>{added.map(peso).join(', ')}</b></p>}
    <p>{now}</p>
    {extra}
    <div className="bb-item-end"><details><summary>History ({steps} {steps === 1 ? 'step' : 'steps'})</summary><ol>{[...fix.history].reverse().map((step, index) => <li key={index}><span>{say(step.did, fix)}</span><small>{step.who}, {at(step.at)}</small></li>)}</ol></details>
      {also}{button && <button type="button" className={`bb-btn small${main ? ' main' : ''}`} onClick={onOpen}>{button}</button>}</div></li>
}

const Changed = ({ parts, as: Tag }) => <p className="bb-answer">{parts.map(([text, changed], index) => changed && text.trim() ? <Tag key={index}>{text}</Tag> : text)}</p>

const marked = (text, values) => text.split(/(\d[\d,]*(?:\.\d+)?)/).map((piece, index) => index % 2 && values.includes(valueOf(piece)) ? <mark key={index}>{piece}</mark> : piece)

/** What the document says about this, with the bot's amounts marked: the matching part, or all of it. */
function InDocument({ found, values, bare }) {
  const [all, setAll] = useState(false)
  const list = found?.sections ? (all ? found.sections : found.parts) : []
  return <div className="bb-side"><div className="bb-saidbar">{!bare && <h4>What the document says</h4>}{found?.sections && <Segments items={[['related', 'Related'], ['all', 'All']]} value={all ? 'all' : 'related'} onChange={key => setAll(key === 'all')} />}</div>
    <div className="bb-side-text" tabIndex={0} role="region" aria-label="Document text">
      {!found ? <p>Opening the document.</p> : found.error ? <p>{found.error}</p> : !found.name ? <p>This answer did not name a document. Please check it with the paper copy.</p>
        : <>{!list.length && <p>The matching part was not found. Choose All to read the whole document.</p>}
          {list.map(item => <section key={item.id}><small>{docName(found.name)}{item.page != null && `, page ${item.page}`}</small>{item.heading && <h5>{item.heading}</h5>}<p className="bb-answer">{marked(item.text, values)}</p></section>)}</>}
    </div></div>
}

/** The printed lines an answer is about, with the section they sit in. A line that is only an amount is read with the line above, which names it. */
function placeIn(found, question, answer) {
  const list = found?.sections ? (found.parts.length ? found.parts : found.sections) : []
  const lines = list.flatMap(item => item.text.split('\n').map(line => line.trim()).filter(Boolean).map((text, index, all) => ({ item, index, text: index && amountsIn(text).length > 0 && text.replace(/[^a-zñ]/gi, '').length < 4 ? `${all[index - 1]}\n${text}` : text })))
  const [best, ...others] = linesAbout(lines, question, answer)
  return best ? { item: best.item, lines: [best, ...others].filter(line => line.item === best.item).sort((a, b) => a.index - b.index).map(line => line.text) } : null
}

/** A printed line often ends in the middle of its sentence, so it is shown with the lines around it that finish the sentence. */
function wholeSentence(text, line) {
  const rows = text.split('\n'), first = line.split('\n')[0].trim()
  let from = rows.findIndex(row => row.trim() === first)
  if (from < 0) return line
  let to = from + line.split('\n').length - 1
  const open = row => row.trim() && !/[.;:!?](\s+(and|or))?$/i.test(row.trim()), goesOn = row => /^\s*[a-zñ,)]/.test(row ?? '')
  while (from > 0 && goesOn(rows[from]) && open(rows[from - 1]) && to - from < 4) from--
  while (to + 1 < rows.length && open(rows[to]) && goesOn(rows[to + 1]) && to - from < 5) to++
  return rows.slice(from, to + 1).join('\n')
}

/** A hint for staff, who still decide: whether the document has the amounts of the answer, and what they are charged by. */
function against(before, found, spot) {
  const said = amountsIn(before).map(entry => entry.value)
  if (!spot || !said.length) return null
  const missing = said.filter(value => !found.sections.some(part => hasValue(part.text, [value])))
  if (missing.length) return { tone: 'warn', text: `${missing.map(peso).join(', ')} is not in the document` }
  const has = unitsIn(before), units = unitsIn(spot.lines.join(' ')).filter(unit => !has.includes(unit))
  if (units.length) return { tone: 'warn', text: `The document says ${units.join(' and ')}` }
  return said.every(value => hasValue(spot.item.text, [value])) ? { tone: 'ok', text: 'Same amounts as the document' } : null
}

/** The document beside the work, or why it cannot be shown. */
function Matching({ found, values, spot, view, onRetry }) {
  if (spot) return <Beside name={found.name} item={spot.item} lines={[...new Set(spot.lines.map(line => wholeSentence(spot.item.text, line)))]} view={view} />
  return <div className="bb-side bb-match"><div className="bb-saidbar"><h4>What the document says</h4></div>
    {!found ? <p>Opening the document.</p> : found.error ? <p role="alert">{found.error} <button type="button" className="bb-retry" onClick={onRetry}>Try again</button></p> : !found.name ? <p>This answer did not name a document. Please check the paper copy.</p> : <InDocument found={found} values={values} bare />}
  </div>
}

/**
 * Corrects one answer from start to finish: what is wrong, the right words, then a look at exactly what residents will get.
 * Saving is the last step for staff. The window then checks the bot and closes the fix itself.
 * item: an answer to check. fix: one that was started before. check(question): what residents get now, null when the bot does not have it, undefined when it cannot tell.
 */
export function FixWindow({ item, fix, mayApprove, names, check, onKept, onChanged, onRight, onClose, onNext, left, onDocuments, library, ask, use, again, onNewVersion, doc, onAddDocument, written, similarMeaning, onOpenAnswer, onLine }) {
  const write = saveFix, takeBack = undoFix
  const box = useRef(null), title = useRef(null), side = useSide()
  const close = () => side.close(onClose)
  const question = fix?.question ?? item.q, said = fix?.bad_answer ?? item.a ?? '', before = useMemo(() => plainAnswer(said), [said])
  const amounts = useMemo(() => amountsIn(before), [before]), values = amounts.map(entry => entry.value)
  const [kept, setKept] = useState(() => fix?.status === 'fixed' ? '' : readDraft(question)) // written before, waiting for the document
  const [stage, setStage] = useState(again ? 'retest' : kept ? 'review' : !fix || !fix.answer ? 'what' : 'review')
  const [how, setHow] = useState('words') // the way staff chose to correct it, so Back returns there
  const [typed, setTyped] = useState(() => Object.fromEntries(amounts.map(entry => [entry.value, ''])))
  const [text, setText] = useState(kept || (fix?.answer ?? before))
  const [saved, setSaved] = useState(fix ? { id: fix.id, status: fix.status, answer: fix.answer, approved: fix.approved } : null) // what the database has
  const [error, setError] = useState('')
  const [leaving, setLeaving] = useState(false)
  const [heard, setHeard] = useState(null) // what the bot said when asked after saving; null until staff ask
  const [sure, setSure] = useState(true) // the bot was checked
  const [asking, setAsking] = useState(false)
  const [found, setFound] = useState(null)
  const [pick, setPick] = useState(null), // staff choose; nothing is chosen for them
    newFile = useRef(null), addFile = useRef(null) // what staff say is wrong
  const [upload, setUpload] = useState(false), [tries, setTries] = useState(0)
  const view = useState(false), [foot, setFoot] = useState(null) // the whole section or its line, and the footer that Ask the bot again fills
  const working = stage === 'working', ended = ['done', 'sent', 'held', 'undone', 'kept'].includes(stage)
  const dirty = !ended && !working && (text !== (kept || (saved?.answer ?? before)) || Object.values(typed).some(Boolean))
  const isDone = saved?.status === 'fixed', same = text.trim() === (saved?.answer ?? '')

  useEffect(() => { const el = box.current; el.showModal(); return () => el.close() }, [])
  useEffect(() => { title.current?.focus() }, [stage])
  useEffect(() => {
    let here = true
    const [source] = sourcesOf(said, names)
    if (!source) { setFound({}); return }
    setFound(null)
    readDocument(source.name).then(sections => here && setFound({ name: source.name, sections, parts: partsAbout(sections, source.pages, question, values) }), failure => here && setFound({ name: source.name, error: failure.message }))
    return () => { here = false }
    // The answer does not change while the window is open.
  }, [tries]) // eslint-disable-line react-hooks/exhaustive-deps

  const swaps = new Map(Object.entries(typed).filter(([, value]) => value.trim()).map(([old, value]) => [Number(old), valueOf(value)]))
  const badAmount = Object.values(typed).some(value => value.trim() && !/^\s*₱?\s*(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?\s*$/.test(value))
  const { gone, added } = amountsChanged(before, text)
  const stillSays = stage === 'done' && found?.parts?.some(part => hasValue(part.text, gone)) && gone.length > 0 && added.length > 0

  // Text that is not saved is kept in this browser, so closing never loses it. Only text that cannot be kept is asked about.
  function leave() {
    if (working && !asking) return // a save takes a moment; a question to the bot can be left
    if (dirty && !leaving) { if (text.trim().length < 3 || !keepForLater()) { setLeaving(true); return } onKept?.() }
    close()
  }
  function start(way) { setError(''); setHow(way); setStage(way) }

  const forget = () => { keepDraft(question, null); setKept('') }
  function keepForLater() {
    if (!keepDraft(question, text.trim())) { setError('This computer did not keep it. Please copy the text before you close.'); return false }
    setKept(text.trim()); return true
  }
  /** Saves first and closes only when staff say so, after they see that the bot gives the answer. A step that was saved is not done again after an error. */
  async function save() {
    const words = text.trim(); let now = saved
    const fresh = !(saved?.approved && words === saved.answer)
    const keep = next => { now = { ...now, ...next }; setSaved(now) }
    setError(''); setAsking(false); setStage('working')
    try {
      if (!now) keep({ id: await write('open', item.ids, gone.length && added.length ? 'fee' : 'unclear'), status: 'open' })
      if (now.status === 'fixed') { await write('reopen', now.id); keep({ status: 'open' }) }
      if (words !== now.answer) { await write('answer', now.id, words); keep({ answer: words, approved: mayApprove }) }
      if (!now.approved && mayApprove) { await write('approve', now.id); keep({ approved: true }) }
      forget()
      if (!now.approved) { setStage('sent'); return }
      if (fresh) { setHeard(null); setStage('review'); return } // staff look, and ask the bot, before it closes
      await write('close', now.id, false); keep({ status: 'fixed' }); setStage('done')
    } catch (failure) { setError(failure.message); setStage('review') } finally { onChanged() }
  }
  /** After saving, the bot is asked only when staff press the button. */
  async function askSaved() {
    const words = text.trim()
    setError(''); setAsking(true); setStage('working')
    try {
      const given = await check(question)
      if (given === null || (given !== undefined && !given.includes(words))) throw new Error('It is saved, but the bot does not give the new answer yet. Please wait a few seconds, then try again.')
      setSure(given !== undefined); setHeard(given ?? '')
    } catch (failure) { setError(failure.message) } finally { setStage('review'); onChanged() }
  }
  /** Staff know it is wrong but do not have the right answer yet. */
  async function hold() {
    setError(''); setStage('working')
    try { if (!saved) setSaved({ id: await write('open', item.ids, amounts.length ? 'fee' : 'unclear'), status: 'open', answer: null, approved: false }); setStage('held') }
    catch (failure) { setError(failure.message); setStage('what') } finally { onChanged() }
  }
  async function nothingWrong() {
    const end = () => onNext ? setStage('kept') : close() // staff press Next answer themselves
    if (!saved) { forget(); onRight(item); end(); return }
    setError(''); setStage('working')
    try { await write('close', saved.id, true); forget(); onChanged(); end() } catch (failure) { setError(failure.message); setStage('what'); onChanged() }
  }
  async function undo() {
    setError(''); setStage('working')
    try { await takeBack({ ...saved, question, bad_answer: said }); setStage('undone') } catch (failure) { setError(failure.message); setStage('review') } finally { onChanged() }
  }

  const [all, setAll] = useState(null) // every approved document, to see that the correction is printed somewhere
  useEffect(() => {
    let here = true
    Promise.all(names.map(name => readDocument(name))).then(list => here && setAll(list.flat()), () => {})
    return () => { here = false }
  }, [])
  const rules = useAnswerRules({ id: saved?.id, question, answer: text.trim(), written, sections: all, before, approving: mayApprove, similar: similarMeaning, off: !['words', 'review'].includes(stage) || isDone || text.trim() === before })
  const ruled = <Rules rules={rules} approving={mayApprove} onOpen={onOpenAnswer} onUpdate={onNewVersion ? () => { setError(''); if (!keepForLater()) return; file ? newFile.current?.click() : setStage('update') } : null}
    onLater={() => { if (keepForLater()) close() }} />
  const step = { update: 1, amount: 1, words: 1, review: 2, working: 2 }[stage]
  const heading = { what: 'What do you want to do?', amount: amounts.length > 1 ? 'What are the right amounts?' : 'What is the right amount?', words: 'Correct the answer', update: 'Update a document', working: asking ? 'Asking the bot' : 'Saving',
    retest: 'Ask the bot again',
    review: isDone ? 'Corrected answer' : rules.blocked && !(saved?.approved && same) ? 'Not saved yet' : saved?.approved && same ? 'Look, then close the question' : saved?.answer && same && !saved.approved ? (mayApprove ? 'Is this correction right?' : 'Waiting for approval') : 'Residents will get this answer',
    done: 'Done. Residents now get the corrected answer.', sent: 'Sent for approval', held: 'Residents are no longer given this answer', undone: 'The correction was taken back', kept: 'Done. This question is closed.' }[stage]
  // The document this answer came from, when it can be tried against a version of it.
  const source = sourcesOf(said, names)[0], file = library?.find(entry => entry.name === (doc ?? source?.name) && entry.versioned)
  const main = (label, run, off = false) => <button type="button" className="bb-btn main" disabled={off} onClick={run}>{label}</button>
  const plain = (label, run) => <button type="button" className="bb-btn" onClick={run}>{label}</button>
  const closing = onNext ? <>{plain('Close', close)}{main(`Next answer (${left} left)`, () => side.swap(onNext))}</> : main('Close', close)
  // The document changed after this answer was given: asking the bot again is the first thing to try.
  const newer = !!file?.changed && !!(item?.last ?? fix?.history?.[0]?.at) && new Date(file.changed) > new Date(item?.last ?? fix.history[0].at)
  const newFileNow = () => file ? newFile.current.click() : start('update')
  const spot = useMemo(() => placeIn(found, question, before), [found, question, before]), hint = useMemo(() => against(before, found, spot), [before, found, spot])
  // The line fix starts on the line shown here, and takes this window's place without a slide.
  const fixLine = () => side.swap(() => onLine(question, said, spot && spot.item.text.includes(spot.lines[0]) ? { name: found.name, page: spot.item.page, line: spot.lines[0] } : null))
  const options = [ // key, the choice, what it does, what the button does, its picture, the words on the button
    onLine ? ['line', 'Fix the document', 'Change the line, test it, approve it.', fixLine, PenLine]
      : onNewVersion && ['new', 'Fix the document', 'Upload the corrected file.', newFileNow, Upload, 'Choose the file'],
    file?.waiting ? ['retest', 'Try the new version', `Version ${file.waiting} is waiting.`, () => setStage('retest'), MessageCircle]
      : file?.inUse && ['retest', 'Ask the bot again', 'See what it answers now.', () => setStage('retest'), MessageCircle],
    ['right', 'This answer is correct', 'Residents keep getting it.', nothingWrong, CircleCheck, 'Keep this answer'],
  ].filter(Boolean), chosen = options.find(([key]) => key === pick)
  const link = (label, run, open) => <button type="button" className="bb-whole" aria-expanded={open} onClick={run}>{label}</button>
  const [was, will] = useMemo(() => changes(before, text.trim()), [before, text])
  const paper = <InDocument found={found} values={values} />
  const botSaid = <section className="bb-was-said"><h4>What the bot said</h4><Answer text={before || 'The answer text was not kept.'} /></section>

  const matching = <Matching found={found} values={values} spot={spot} view={view} onRetry={() => setTries(tries + 1)} />

  return <dialog ref={box} style={side.style} className={`${side.className} fixing`} aria-labelledby="bb-window-title" onCancel={event => { event.preventDefault(); leave() }} {...side.outside(leave)}>
    <header><div><small>Answer to check{step != null && !isDone && ` · Step ${step + 1} of 3`}</small><p>{question}</p></div>{side.fill}<button type="button" className="bb-round" aria-label="Close" title="Close" disabled={working && !asking} onClick={leave}><X size={18} /></button></header>{side.grip}
    <div className="bb-window-body">
      <h3 id="bb-window-title" ref={title} tabIndex={-1}>{heading}</h3>
      {error && <p className="bb-note bad" role="alert">{error}</p>}

      {stage === 'what' && <div className="bb-again"><div className="bb-again-cols">
        <section className="bb-again-left">
          <div className="bb-plate"><small>What the bot said{hint && <em className={hint.tone}>{hint.text}</em>}</small><Answer text={before || 'The answer text was not kept.'} /></div>
          <div className="bb-do" role="radiogroup" aria-labelledby="bb-window-title" onKeyDown={event => { if (event.key === 'Enter' && chosen) { event.preventDefault(); chosen[3]() } }}>
            {options.map(([key, label, note, , Icon]) => <label key={key}><input type="radio" name="bb-what" checked={pick === key} onChange={() => setPick(key)} />
              <i aria-hidden="true"><Icon size={17} /></i><span><strong>{label}{newer && key === 'retest' && <em>Suggested</em>}</strong><small>{newer && key === 'retest' ? 'The document changed after this answer.' : note}</small></span><Check className="bb-do-on" size={16} strokeWidth={2.4} aria-hidden="true" /></label>)}</div>
          <div className="bb-links">
            {onLine && (onNewVersion || onAddDocument) && link('Upload a file instead', () => setUpload(!upload), upload)}
            {!saved && link('I don’t have the answer yet', hold)}
            {upload && <p>{onNewVersion && link(file ? `New version of ${docName(file.name)}` : 'New version of a document', newFileNow)}{onAddDocument && link('Add a new document', () => addFile.current.click())}</p>}
          </div>
          {file && onNewVersion && <input ref={newFile} type="file" hidden accept={`.${file.name.split('.').pop()}`} onChange={event => { const picked = event.target.files[0]; event.target.value = ''; if (picked) onNewVersion(file.name, picked) }} />}
          {onAddDocument && <input ref={addFile} type="file" hidden accept=".pdf,.txt,.md" onChange={event => { const picked = event.target.files[0]; event.target.value = ''; if (picked) onAddDocument(picked) }} />}
        </section>
        <aside className="bb-again-right">{matching}</aside></div></div>}

      {stage === 'amount' && <form id="bb-amounts" className="bb-pair" onSubmit={event => { event.preventDefault(); if (!swaps.size || badAmount) return; setText(swapAmounts(before, swaps)); setStage('review') }}>
        <div className="bb-side bb-form">{amounts.length > 1 && <p>Change only the ones that are wrong.</p>}
          {amounts.map((entry, index) => <label className="bb-amount" key={entry.value}><span>{marked(entry.line, [entry.value])}</span><span className="bb-amount-row">{typed[entry.value].trim() ? <s>{peso(entry.value)}</s> : <span>{peso(entry.value)}</span>}<ArrowRight size={16} aria-hidden="true" /><b aria-hidden="true">₱</b><input inputMode="decimal" autoFocus={index === 0} aria-label={`Right amount instead of ${peso(entry.value)}`} placeholder={entry.value.toFixed(2)} value={typed[entry.value]} onChange={event => setTyped({ ...typed, [entry.value]: event.target.value })} /></span></label>)}
          {badAmount && <p className="bb-note warn" role="alert">Please type a number only, such as 100 or 1,500.50.</p>}
          <button type="button" className="bb-whole" onClick={() => { if (!badAmount) setText(swapAmounts(before, swaps)); start('words') }}>I need to change the words too</button></div>{paper}</form>}

      {stage === 'words' && <div className="bb-pair"><div className="bb-side bb-form">{botSaid}<section className="bb-qa"><h4>Your correction<em className={text.length > LIMIT ? 'over' : ''}>{text.length} / {LIMIT}</em></h4>
        <textarea value={text} onChange={event => setText(event.target.value)} autoFocus aria-label="The answer residents will get" />
        <small className={text.length > LIMIT ? 'over' : ''}>{text.length > LIMIT ? `Please shorten it by ${text.length - LIMIT} characters.` : 'Residents will read these exact words. Please leave out names and contact numbers of residents.'}{said.length === 300 && ' The end of the old answer was not kept, so please complete it.'}</small></section>{ruled}</div>{paper}</div>}

      {stage === 'update' && <div className="bb-pair"><div className="bb-side bb-form">{botSaid}<UpdateDocument names={names} preset={source?.name} onFile={onNewVersion} /></div>{paper}</div>}

      {stage === 'review' && heard && !isDone && same && saved?.approved && <section className="bb-botnow"><h4>What the bot says now</h4><Answer text={heard} /></section>}
      {stage === 'review' && ruled}
      {stage === 'review' && file && onNewVersion && <input ref={newFile} type="file" hidden accept={`.${file.name.split('.').pop()}`} onChange={event => { const picked = event.target.files[0]; event.target.value = ''; if (picked) onNewVersion(file.name, picked) }} />}
      {['review', 'working'].includes(stage) && <><div className="bb-pair even" aria-busy={working}><div className="bb-side"><h4>Before</h4><div className="bb-side-text" tabIndex={0} role="region" aria-label="Before"><Changed parts={was} as="del" /></div></div>
        <div className="bb-side new"><h4>After</h4><div className="bb-side-text" tabIndex={0} role="region" aria-label="After"><Changed parts={will} as="ins" /></div></div></div>
        {!(stage === 'review' && rules.blocked && !(saved?.approved && same)) && <p className="bb-window-note" role="status">{working ? 'Please wait. This takes a few seconds.' : isDone ? 'This is what residents get now.' : saved?.answer && same && !saved.approved && !mayApprove ? 'The Captain or the Administrator needs to approve this. Until then, residents are sent to the Barangay Hall.'
          : saved?.approved && same ? (heard === null ? 'Residents get this now. Ask the bot again to check it, then close the question.' : 'Residents get this now. Close the question when you are happy with it.') : mayApprove ? 'When you save, residents get this answer. You then look once more and close the question.' : 'The Captain or the Administrator approves it first. Until then, residents are sent to the Barangay Hall.'}</p>}
        {kept && stage === 'review' && <p className="bb-window-note">This is the answer you kept. <button type="button" className="bb-whole" onClick={() => { forget(); setText(saved?.answer ?? before); setStage(saved?.answer ? 'review' : 'what') }}>Discard it</button></p>}</>}

      {stage === 'done' && <><section className="bb-was-said new" aria-label="The corrected answer"><Answer text={text.trim()} /></section>
        <p className="bb-window-note">{sure ? 'The bot was checked and gives this answer.' : 'It is saved, but the bot could not be checked. Please ask it this question in Test the bot.'}</p>
        {stillSays && <p className="bb-note warn">The document still says {gone.map(peso).join(', ')}. Please replace it when the new copy is ready. <button type="button" onClick={() => side.close(onDocuments)}>Go to Documents</button></p>}</>}
      {stage === 'retest' && file && <Retest question={question} before={before} line={spot?.lines[0]} heading={spot?.item.heading} file={file} ask={ask} use={use} mayApprove={mayApprove} onFixed={nothingWrong} onWrong={() => setStage(kept ? 'review' : 'what')} onLater={close} onFix={onLine ? fixLine : null} onFile={onNewVersion} paper={matching} foot={foot} />}
      {stage === 'sent' && <p>The Captain or the Administrator will see it. After approval, residents get your answer. Until then, they are sent to the Barangay Hall.</p>}
      {stage === 'held' && <p>Residents who ask this are sent to the Barangay Hall. When you have the right answer, open it again in Reports.</p>}
      {stage === 'kept' && <p>The bot keeps this answer.</p>}
      {stage === 'undone' && <p>The bot answers from the documents again. The answer is back in Reports.</p>}
    </div>
    {leaving ? <footer className="ask" role="alertdialog" aria-label="Leave without saving?"><p>Leave without saving?</p>{plain('Leave', close)}{main('Keep working', () => setLeaving(false))}</footer>
      : stage === 'retest' && file ? <footer className="bb-tally" ref={setFoot} />
      : !working && <footer>
        {stage === 'what' && <>{!chosen && <small className="bb-waitwhy">Choose one</small>}{main(chosen ? chosen[5] ?? chosen[1] : 'Continue', () => chosen[3](), !chosen)}</>}
        {['amount', 'words'].includes(stage) && <>{plain('Back', () => { setText(saved?.answer ?? before); setStage(saved?.answer ? 'review' : 'what') })}{stage === 'amount' ? <button type="submit" form="bb-amounts" className="bb-btn main" disabled={!swaps.size || badAmount}>Next</button> : main('Next', () => setStage('review'), text.trim().length < 3 || text.length > LIMIT || text.trim() === before)}</>}
        {stage === 'review' && <>{isDone && same && saved.approved && mayApprove && <button type="button" className="bb-btn left" onClick={undo}>Take it back</button>}
          {plain(saved?.answer && same ? 'Change it' : 'Back', () => setStage(saved?.answer ? 'words' : how))}
          {(isDone || (saved?.answer && !saved.approved && !mayApprove)) && same ? main('Close', close) : saved?.approved && same && heard === null ? main('Ask the bot again', askSaved) : main(!mayApprove ? 'Send for approval' : saved?.approved && same ? 'Close the question' : saved?.answer && same ? 'Approve' : 'Save', save, !!rules.blocked && !(saved?.approved && same))}</>}
        {stage === 'done' && <><button type="button" className="bb-btn left" onClick={undo}>Undo</button>{closing}</>}
        {stage === 'update' && plain('Back', () => setStage('what'))}
        {['sent', 'held', 'undone', 'kept'].includes(stage) && closing}
      </footer>}
  </dialog>
}
