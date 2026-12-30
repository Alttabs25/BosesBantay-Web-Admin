import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, Loader2, Sparkles, TextSelect, Upload, X } from 'lucide-react'
import { Answer, docName, useSide } from './BarangayBotSide'
import { Segments } from './BarangayBotDocs'
import { Beside } from './BarangayBotBeside'
import { Marks, Tally, unitsIn } from './BarangayBotRetest'
import Reader from './BarangayBotReader'
import { Empty } from './BarangayBotParts'
import { keepLine, readLine } from '../lib/answerRules'
import { amountsIn, linesAbout, plainAnswer } from '../lib/fixAnswer'
import { readDocument } from '../lib/barangayBotData'

const at = time => new Date(time).toLocaleString('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const DID = { sent: 'Sent for approval', returned: 'Sent back', approved: 'Approved', restored: 'Returned to the old line', closed: 'Checked and closed' }
const post = (call, path, body) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }).then(response => response.json())
const off = failure => failure instanceof TypeError ? 'The bot is off. Please start it, then try again.' : failure.message

// The words of `to` that `from` does not have are marked (longest common run of words).
function Marked({ from, to }) {
  const parts = text => text.split(/(\s+)/), bare = word => word.replace(/[.,;:!?]+$/, '').toLowerCase()
  const a = parts(from).filter(word => word.trim()).map(bare), b = parts(to), words = b.map((word, index) => ({ word, index })).filter(item => item.word.trim())
  const table = Array.from({ length: a.length + 1 }, () => new Array(words.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = words.length - 1; j >= 0; j--) table[i][j] = a[i] === bare(words[j].word) ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1])
  const kept = new Set()
  for (let i = 0, j = 0; i < a.length && j < words.length;) { if (a[i] === bare(words[j].word)) { kept.add(words[j].index); i++; j++ } else if (table[i + 1][j] >= table[i][j + 1]) i++; else j++ }
  // Words marked next to each other are one mark, with the spaces between them.
  const out = []
  b.forEach((word, index) => {
    const added = word.trim() ? !kept.has(index) : !kept.has(index - 1) && !kept.has(index + 1) && !!b[index + 1]?.trim()
    const last = out.at(-1)
    if (last && last.added === added) last.text += word
    else out.push({ added, text: word })
  })
  return out.map((run, index) => run.added && run.text.trim() ? <mark key={index}>{run.text}</mark> : run.text)
}
const Rows = ({ rows }) => <dl className="bb-ba">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
const Line = ({ before, after }) => <Rows rows={[['Before', before], ['After', <Marked from={before} to={after} />]]} />

const flagged = item => item.old || item.wrong?.length > 0
const Wrong = ({ item }) => (item.wrong?.length ? item.wrong : item.old ? ['It still gives the old amount.'] : []).map(reason => <p key={reason} className="bb-wrong">{reason}</p>)

/** The answers of the test, as they were when the change was sent. */
const Tested = ({ tested }) => <ul className="bb-tested">{tested.map(item => <li key={item.question}><strong>{item.question}</strong><Wrong item={item} /><p>{plainAnswer(item.after)}</p>{item.mark && <small className="bb-marked"><Check size={13} strokeWidth={2.4} aria-hidden="true" />Marked right</small>}</li>)}</ul>

// A line that states money can be picked. A line that is only the number is read with the line above, which names it (as the bot does).
const AMOUNT = /(?:₱|\bPHP\b|\bPhp\b|\bP)\s?\d|\d\.\d{2}(?!\d)|\d\s?(?:pesos?|piso)\b/
const rowsOf = sections => sections.flatMap((section, index) => section.text.split('\n').map(text => ({ text: text.trim(), page: section.page, heading: section.heading, section: index })))
  .filter(row => row.text)
  .map((row, index, all) => AMOUNT.test(row.text) ? { ...row, line: index && row.text.replace(/[^A-Za-z]/g, '').length < 4 ? `${all[index - 1].text}\n${row.text}` : row.text } : row)

const flatter = text => text.replace(/\s+/g, ' ').trim()
// The words selected on screen as the document stores them, in whole lines, since that is what gets replaced.
function stored(sections, page, words) {
  const find = new RegExp(flatter(words).split(' ').map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'))
  for (const section of sections.filter(item => item.page === page)) {
    const hit = find.exec(section.text)
    if (!hit) continue
    const from = section.text.lastIndexOf('\n', hit.index) + 1, end = section.text.indexOf('\n', hit.index + hit[0].length)
    return section.text.slice(from, end < 0 ? section.text.length : end).trim()
  }
  return null
}
const times = (sections, text) => new Set(sections.flatMap(section => section.text.includes(text) ? [`${section.page} ${section.heading}`] : [])).size
const LONGEST = 400 // what the bot takes in one change

// A question typed in capitals reads as normal text.
const readable = text => text.replace(/[^A-Z]/g, '').length > text.replace(/[^a-z]/g, '').length ? text.charAt(0).toUpperCase() + text.slice(1).toLowerCase() : text
const meaning = text => { const values = amountsIn(text).map(entry => entry.value).sort((a, b) => a - b); return values.length ? `${values} ${unitsIn(text).sort()}` : '' }

const TAGALOG = /\b(?:magkano|ang|ng|sa|po|ba|paano|pano|saan|ano|anong|kailan|yung|mga|pa|may|pwede)\b/i
/** The three ways it was asked: as the resident did, in English and in Taglish. An answer that looks wrong is always shown, also when it is a fourth. */
function threeOf(result, question) {
  const all = [...result.changed, ...(result.kept ?? []).map(item => ({ ...item, after: item.answer }))]
  const first = all.find(item => item.kind === 'Original') ?? all.find(item => item.question === question) ?? all[0]
  if (!first) return []
  const about = meaning(plainAnswer(first.after)), rest = all.filter(item => item !== first)
  const like = (kind, tagalog) => rest.find(item => item.kind === kind) ?? rest.find(item => !item.kind && TAGALOG.test(item.question) === tagalog && meaning(plainAnswer(item.after)) === about)
  const rows = [['Original', first], ['English', like('English', false)], ['Taglish', like('Taglish', true)]].filter(([, item]) => item)
  return [...rows, ...rest.filter(item => flagged(item) && !rows.some(([, shown]) => shown === item)).map(item => ['Also asked', item])]
}
/** Whether the change reaches into another line, such as "Fee ₱50" inside "Fee ₱500". */
const reaches = (sections, text) => (sections ?? []).some(section => { for (let at = section.text.indexOf(text); at >= 0; at = section.text.indexOf(text, at + text.length)) if (/\S[^\S\n]*$/.test(section.text.slice(0, at)) || /^[^\S\n]*\S/.test(section.text.slice(at + text.length))) return true; return false })

/** The answers with the new text, for staff to mark right or wrong. A line on top only says whether one looks wrong. */
function Verdict({ result, question, from, sections, marks, onMark }) {
  const rows = threeOf(result, question), bad = rows.filter(([, item]) => flagged(item)).length
  return <section className="bb-verdict bb-found" aria-live="polite">
    <p className={`bb-result${bad ? ' warn' : ''}`}><strong>{bad ? `${bad} ${bad === 1 ? 'answer looks' : 'answers look'} wrong.` : 'Nothing looks wrong.'}</strong></p>
    {reaches(sections, from) && <p className="bb-result warn" role="alert"><strong>This text is also inside a longer line.</strong><span>That line changes too. To avoid it, go back and select the whole line.</span></p>}
    {result.written.map(item => <p key={item.id} className="bb-result warn" role="alert"><strong>A written answer may still give the old amount.</strong><span>“{item.question}”. It will come to Reports after you approve this change.</span></p>)}
    {result.elsewhere.length > 0 && <p className="bb-result warn" role="alert"><strong>The same line is in another document.</strong><span>{result.elsewhere.map(docName).join(', ')}</span></p>}
    <ul className="bb-qlist">{rows.map(([kind, item]) => <li key={item.question}>
      <div className="bb-qhead"><small className={kind === 'Original' ? 'reported' : ''}>{kind}</small><Marks question={item.question} value={marks[item.question]} onMark={value => onMark(item.question, value)} /></div>
      <strong>{readable(item.question)}</strong><Wrong item={item} /><p className="bb-says">{plainAnswer(item.after)}</p></li>)}</ul>
  </section>
}

/** Fixes the one line a wrong answer came from on two screens: its new words, then the test with the approval. The document opens only to select another part. */
export function UpdateWindow({ question, said, call, onSent, onStep, onAway, onDone, onKept, ask, onClose, mayApprove, reader, at: start, onBack, onNext, left, onFile }) {
  const box = useRef(null), field = useRef(null), title = useRef(null), body = useRef(null), side = useSide()
  const [stage, setStage] = useState('new') // new, pick (another part of the document) or test
  const [typed, setTyped] = useState('')
  const [kept, setKept] = useState(() => readLine(question)) // words typed before and not sent yet
  const [chosen, setChosen] = useState(kept ? { name: kept.name, page: kept.page, line: kept.line } : start ?? null) // { name, page, line }: the line shown in the window before, or the one the bot finds
  const [finding, setFinding] = useState(!start && !kept)
  const [selected, setSelected] = useState(null) // what was dragged over: { page, line } or { problem }
  const [all, setAll] = useState(false) // selecting opens on the related section only
  const [written, setWritten] = useState(kept?.written ?? null) // the new words, once they differ from the selected text
  const [sections, setSections] = useState(null)
  const [tested, setTested] = useState(null) // { key, result }
  const [marked, setMarked] = useState({ key: '', by: {} }) // right or wrong, for this change only: another text is marked anew
  const [running, setRunning] = useState('') // the change being tested
  const [failed, setFailed] = useState('') // the line whose test did not run
  const [sent, setSent] = useState(null) // the update once it is sent, and then approved
  const [now, setNow] = useState(''), [fine, setFine] = useState(undefined) // what the bot says after the approval, and whether staff say it is right
  const earlier = useRef([]), upload = useRef(null) // changes approved in this window that were still not right: they close with the question
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [opened, setOpened] = useState(0), [broken, setBroken] = useState(false) // tries to open the document
  const task = useRef(null) // sending or approving, which goes on when the window is closed
  const view = useState(false), moved = useRef(false) // the window slides in only once
  const picked = useRef(!!kept) // the officer's own pick is not replaced by the first search
  // Closing never waits and never asks: the typed words are kept, and what is being saved goes on, with a line on the page that says how it ended.
  const leave = then => {
    if (task.current) onAway(task.current, question, { doing: mayApprove ? 'Approving the change' : 'Sending the change', done: mayApprove ? 'Change approved' : 'Change sent for approval', failed: mayApprove ? 'The change was not approved yet' : 'The change was not sent' })
    else if (!sent && changed && after.trim().length >= 3) onKept()
    then()
  }
  const close = () => leave(() => side.close(onClose)), back = onBack && (() => leave(() => side.swap(onBack)))
  const go = next => { moved.current = true; setError(''); setNote(''); setStage(next) }
  const pick = next => { picked.current = true; setChosen(next) }
  const [gone, setGone] = useState('') // kept words whose line is no longer in the document
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  // The line is found as soon as the panel opens.
  function refind() {
    setFinding(true)
    post(call, '/api/updates/draft', { question, typed: '' }).then(found => { if (here.current && !picked.current && found.pick != null) setChosen(linesAbout(found.choices.map(choice => ({ ...choice, text: choice.line })), question, plainAnswer(said))[0] ?? found.choices[found.pick]) })
      .catch(failure => { if (here.current) setError(off(failure)) }).finally(() => { if (here.current) setFinding(false) })
  }
  useEffect(() => { if (!start && !kept) refind() }, [question]) // eslint-disable-line react-hooks/exhaustive-deps
  const name = chosen?.name
  const lineWas = useRef(chosen?.line)
  useEffect(() => { if (lineWas.current !== chosen?.line) { lineWas.current = chosen?.line; setWritten(null); setKept(null) } }, [chosen?.line])
  const after = written ?? chosen?.line ?? ''
  const changed = !!chosen && after.trim() !== chosen.line.trim()
  // Kept while it is typed, so a closed window or a closed browser loses nothing.
  useEffect(() => { if (!sent && chosen) keepLine(question, changed && after.trim().length >= 3 ? { ...chosen, written: after } : null) }, [after, chosen, sent]) // eslint-disable-line react-hooks/exhaustive-deps
  // Draft with AI writes what was typed properly, in the style of the old text. Only the lines that were changed are sent.
  const polish = () => run('Drafting.', async () => {
    if (!changed) return setNote('First type what is right in After, even roughly. Then press Draft with AI.')
    const old = chosen.line.split('\n'), now = after.trim().split('\n'), byLine = old.length === now.length
    const write = async (text, before) => (await post(call, '/api/updates/polish', { text, before })).text || text
    try {
      const next = byLine ? (await Promise.all(now.map((line, index) => line === old[index] || line.trim().length < 3 ? line : write(line, old[index])))).join('\n') : await write(after.trim(), chosen.line)
      setWritten(next)
      setNote(next === after.trim() ? 'It already reads well.' : 'Drafted. Please read it before you test it.')
    } catch (failure) { if (failure.message === 'The chatbot service did not accept this request.') return setNote('Draft with AI starts working after the bot update is switched on.'); throw failure }
  })
  const picking = stage === 'pick' && !!chosen // another part is selected in the document reader, in the same place
  useEffect(() => { if (!picking) setAll(false) }, [picking])
  useEffect(() => { const el = box.current; el.showModal(); return () => el.close() }, [picking])
  useEffect(() => { (stage === 'new' && field.current ? field : title).current?.focus({ preventScroll: true }); body.current?.scrollTo(0, 0) }, [stage, !!chosen]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!name) return
    let here = true
    setSections(null); setBroken(false)
    readDocument(name).then(found => {
      if (!here) return
      setSections(found)
      // The document changed since the words were kept: they stay readable below, and the line is chosen again.
      if (kept && !sent && !found.some(section => section.text.includes(kept.line))) { setGone(kept.written); keepLine(question, null); picked.current = false; setChosen(start ?? null); if (!start) refind() }
    }).catch(() => { if (here) { setSections([]); setBroken(true) } })
    return () => { here = false }
  }, [name, opened])

  async function run(words, work) {
    setError(''); setNote(''); setBusy(words)
    try { await work() } catch (failure) { setError(off(failure)) }
    setBusy('')
  }
  const draft = () => run('Finding the line.', async () => {
    const made = await post(call, '/api/updates/draft', { question, typed: typed.trim() })
    if (made.pick == null && !made.choices.length) return setNote('No line with an amount was found in the documents. Please upload a document that has it.')
    picked.current = true; setChosen(made.choices[made.pick ?? 0])
  })

  const ready = changed && after.trim().length >= 3
  const key = ready ? JSON.stringify([chosen.name, chosen.line, after.trim()]) : ''
  const result = key && tested?.key === key ? tested.result : null
  const testing = !!key && running === key
  const rows = result ? threeOf(result, question).map(([, item]) => item) : [], marks = marked.key === key ? marked.by : {}
  const no = rows.filter(item => marks[item.question] === false).length, yes = rows.filter(item => marks[item.question]).length
  // The original has to be right, nothing may be wrong, and an answer with a warning needs its own mark.
  const passed = !no && !!marks[rows[0]?.question] && rows.every(item => !flagged(item) || marks[item.question])
  async function test() {
    go('test')
    if ((result && !no) || testing) return // after a wrong answer the same text can be tested again
    setTested(null); setMarked({ key, by: {} }); setRunning(key); setFailed(''); setError('')
    try { setTested({ key, result: await post(call, '/api/updates/test', { name: chosen.name, old: chosen.line, new: after.trim(), question }) }) }
    catch (failure) { setFailed(key); setError(off(failure)) }
    setRunning(now => now === key ? '' : now)
  }
  const askNow = () => run('Asking the bot.', async () => { setFine(undefined); setNow((await ask(question, sent.data.name, sent.data.version_to)).text) })
  // Still wrong after the approval: the same steps again, starting from the text that is in the document now.
  function again() {
    earlier.current.push(sent); setKept(null)
    setChosen({ ...chosen, line: after.trim() }); setWritten(null); setSent(null); setNow(''); setFine(undefined); setTested(null); setOpened(opened + 1); go('new')
  }
  // One press for whoever may approve: it is sent, then approved, and the history shows both. Everyone else only sends it.
  const sameLine = item => item.data.old === chosen.line && item.data.new === after.trim() && item.data.name === chosen.name
  async function send() {
    let update = sent
    if (!update) {
      let list
      try { list = await post(call, '/api/updates', { name: chosen.name, old: chosen.line, new: after.trim(), question, typed: typed.trim(), tested: threeOf(result, question).map(([kind, item]) => ({ kind, question: item.question, after: item.after, old: !!item.old, wrong: item.wrong ?? [], mark: !!marks[item.question] })) }) }
      catch (failure) { // no reply: it may have arrived, and it is never sent twice
        list = failure.lost ? await call('/api/updates').then(response => response.json()).catch(() => null) : null
        if (!list?.some(item => item.state === 'waiting' && sameLine(item))) throw failure
      }
      onSent(list)
      update = list.find(item => item.state === 'waiting' && item.data.old === chosen.line && item.data.new === after.trim()) ?? { state: 'waiting' }
      setSent(update); keepLine(question, null)
    }
    if (mayApprove && update.id) setSent(await onStep(update, 'approve'))
  }
  const publish = () => run(mayApprove ? 'Approving. You can close this window; it goes on.' : 'Sending. You can close this window; it goes on.', async () => { task.current = send(); try { await task.current } finally { task.current = null } })
  // The question closes on the page, so the officer can go on at once.
  const finish = then => { onDone([...earlier.current, sent], question); then() }

  const working = words => <p className="bb-working" role="status"><Loader2 size={15} aria-hidden="true" className="turning" />{words}</p>
  const say = (action, placeholder) => <div className="bb-say"><input id="bb-update-say" value={typed} onChange={event => setTyped(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && typed.trim().length > 1 && !busy) draft() }} maxLength={300} placeholder={placeholder} />
    <button type="button" className="bb-btn" disabled={typed.trim().length < 2 || !!busy} onClick={draft}>{action}</button></div>
  const leftButton = (label, act) => <button type="button" className="bb-btn left" disabled={!!busy} onClick={act}>{label}</button>
  const approved = sent?.state === 'approved', canApprove = !!sent?.id && !approved && mayApprove
  const holding = sections?.filter(section => chosen && section.text.includes(chosen.line)) ?? [], printed = holding.find(section => section.page === chosen.page) ?? holding[0] // the section shown beside the steps
  const heading = approved ? 'Done. Residents get the new text.' : sent && !canApprove ? 'Sent for approval' : stage === 'test' ? 'Test and approve' : 'Change the text'
  const select = () => { document.getSelection()?.removeAllRanges(); setSelected(null); go('pick') }
  const confirm = () => { pick({ name: chosen.name, page: selected.page, line: selected.line }); setSelected(null); go('new') }
  const copies = chosen && sections ? times(sections, chosen.line) : 0
  function onText({ page, words }) {
    const line = page == null ? null : stored(sections, page, words)
    setSelected(line == null ? { problem: 'Please select within one part of one page.' } : line.length > LONGEST ? { problem: 'That is too much for one change. Please select a shorter part.' } : { page, line })
  }
  if (picking) {
    const has = !!selected?.line, count = has && sections ? times(sections, selected.line) : 0
    const marks = [{ text: chosen.line, page: chosen.page, tone: 'suggest' }, ...(has ? [{ text: selected.line, page: selected.page, tone: 'picking' }] : [])]
    // The related section is the one that holds the current text, on all of its pages.
    const holds = sections?.filter(section => section.text.includes(chosen.line)) ?? []
    const home = holds.find(section => section.page === chosen.page) ?? holds[0]
    const related = sections && (home ? sections.filter(section => home.heading ? section.heading === home.heading : section.page === home.page) : [])
    const touch = window.matchMedia('(pointer: coarse)').matches
    const [say, how, dot] = selected?.problem ? [selected.problem, 'Then press Use this part.', 'warn']
      : has ? ['Use this part?', `Press Use this part. To change it, ${touch ? 'tap another line' : 'drag again'}.`, 'picking']
        : ['Select the part to fix', touch ? 'Tap the line that is wrong.' : 'Drag over the lines that are wrong, or click one.', 'picking']
    const foot = <div className="bb-pickfoot">
      {has && <p className="bb-chosen">{selected.line}</p>}
      {count > 1 && <p className="bb-hint">It appears {count} times. Every copy changes.</p>}
      <div className="bb-pickgo"><button type="button" className="bb-btn" onClick={() => { setSelected(null); go('new') }}>Back</button>
        <button type="button" className="bb-btn main" disabled={!has} onClick={confirm}>Use this part</button></div></div>
    const lead = <p className="bb-picklead" role="status"><i className={dot} aria-hidden="true" /><b>{say}</b><small>{how}</small></p>
    const tools = <Segments items={[['related', 'Related section'], ['all', 'Whole document']]} value={all ? 'all' : 'related'} onChange={key => setAll(key === 'all')} />
    return <dialog key="reader" ref={box} className="bb-picker" aria-label="Choose the text to change" onCancel={event => { event.preventDefault(); setSelected(null); go('new') }}>
      <Reader {...reader(chosen.name)} paper={{ name: chosen.name, sections: all ? sections : related, version: reader(chosen.name).version }} part={!all}
        empty={broken ? <Empty title="The document could not be opened"><button type="button" className="bb-retry" onClick={() => setOpened(opened + 1)}>Try again</button></Empty> : all ? undefined : <Empty title="No related section was found">Press Whole document to look through all of it.</Empty>} open onClose={() => { setSelected(null); go('new') }} marks={marks} onText={onText} foot={foot} lead={lead} tools={tools} />
    </dialog>
  }
  const shut = () => finish(() => side.close(onClose)), waitMark = now && !fine && 'Mark the answer first'
  const [label, act, why] = approved ? fine === false ? ['Fix it again', again] : onNext ? [`Close and open next (${left})`, () => finish(() => side.swap(onNext)), waitMark] : ['Close question', shut, waitMark]
      : sent && !canApprove ? ['Done', close]
        : stage === 'new' ? ['Test it', test, !ready && (chosen ? 'Nothing changed yet' : 'Find the line first')]
          : !result ? [failed && failed === key ? 'Try again' : 'Test it', test, testing && 'Testing']
            : no ? ['Change the text', () => go('new')]
              : [mayApprove ? 'Approve' : 'Send for approval', publish, !passed && (marks[rows[0]?.question] ? 'Mark the answer with a warning' : 'Mark the original answer first')]
  const judging = stage === 'test' && !!result && !sent

  return <dialog key="window" ref={box} style={side.style} className={`${side.className} fixing${moved.current ? ' swapped' : ''}`} aria-labelledby="bb-update-title" onCancel={event => { event.preventDefault(); close() }} {...side.outside(close)}>
    <header><div><small>Fix the document{!sent && ` · Step ${stage === 'test' ? 2 : 1} of 2`}</small><p>{question}</p></div>{side.fill}<button type="button" className="bb-round" aria-label="Close" title="Close" onClick={close}><X size={18} /></button></header>{side.grip}
    <div className="bb-window-body bb-form bb-fixbody" ref={body}>
      <h3 id="bb-update-title" ref={title} tabIndex={-1}>{heading}</h3>
      {!chosen && (finding ? working('Finding the line.') : <div className="bb-saywhat"><label htmlFor="bb-update-say">Type what is right, to find the line</label>{say('Find the line', 'For example: 60 pesos per hour')}</div>)}
      {chosen && <div className="bb-again"><div className="bb-again-cols">
        <section className="bb-again-left" key={stage}>
          {stage === 'new' && <>{kept && changed ? <p className="bb-how" role="status">Your text from before is back. Press <b>Test it</b> when it is ready.</p> : <p className="bb-how">Type what is right in <b>After</b>, then press <b>Test it</b>.</p>}
            {gone && <p className="bb-hint" role="status">The document changed since you typed this, so the line was chosen again: “{gone}”</p>}
            <Rows rows={[['Before', <>{chosen.line}<span className="bb-assistline"><button type="button" className="bb-assist" onClick={select}><TextSelect size={13} aria-hidden="true" />Select another part</button></span></>], ['After', <>
              <textarea className="bb-newline" ref={field} value={after} onChange={event => { setWritten(event.target.value); setNote('') }} maxLength={1200} aria-label="The text after the change" />
              <span className="bb-assistline">{written !== null && changed && <button type="button" className="bb-undo-line" onClick={() => { setWritten(null); setNote('') }}>Undo</button>}
                <button type="button" className="bb-assist" disabled={!!busy} onClick={polish}><Sparkles size={13} aria-hidden="true" />Draft with AI</button></span></>]]} />
            {copies > 1 && <p className="bb-hint">This text appears {copies} times. Every copy changes.</p>}</>}
          {stage === 'test' && !approved && <>
            {(!result || sent) && <Line before={chosen.line} after={after.trim()} />}
            {testing && working('The bot is answering. Residents are not affected.')}
            {result && !sent && <Verdict result={result} question={question} from={chosen.line} sections={sections} marks={marks} onMark={(q, value) => setMarked({ key, by: { ...marks, [q]: value } })} />}
            {sent && <p className="bb-how">{canApprove ? <>It is sent. Press <b>Approve</b> to give it to residents.</> : 'The Captain or the Administrator approves it under Reports. Residents get the current text until then.'}</p>}</>}
          {approved && <Line before={chosen.line} after={after.trim()} />}
          {approved && !now && <button type="button" className="bb-btn small" disabled={!!busy} onClick={askNow}>Ask the bot again</button>}
          {approved && now && <div className="bb-plate bb-nowsays"><div className="bb-qhead"><small>What the bot says now</small><Marks question={question} value={fine} onMark={setFine} /></div><Answer text={plainAnswer(now)} /></div>}
          {note && <p className="bb-hint" role="status">{note}</p>}
          {error && <p className="bb-note bad" role="alert">{error}</p>}
          {busy && working(busy)}
        </section>
        <aside className="bb-again-right">{printed ? <Beside key={approved ? 'new' : 'old'} view={view} name={chosen.name} item={approved ? { ...printed, text: printed.text.replaceAll(chosen.line, after.trim()) } : printed} lines={[approved ? after.trim() : chosen.line]} tone={approved ? 'done' : 'suggest'} />
          : <div className="bb-side bb-match"><div className="bb-saidbar"><h4>What the document says</h4></div><p>{broken ? <>The document could not be opened. <button type="button" className="bb-retry" onClick={() => setOpened(opened + 1)}>Try again</button></> : sections ? 'This part could not be shown.' : 'Opening the document.'}</p></div>}</aside></div></div>}
      {!chosen && <>{note && <p className="bb-hint" role="status">{note}</p>}{error && <p className="bb-note bad" role="alert">{error}</p>}{busy && working(busy)}</>}
    </div>
    <footer className={judging ? 'bb-tally' : undefined}>
      {judging && <Tally right={yes} wrong={no} rest={rows.length - yes - no} />}
      {approved ? <>{leftButton('Check later', close)}{onNext && fine !== false && <button type="button" className="bb-btn" disabled={!!waitMark || !!busy} onClick={shut}>Close question</button>}</> : canApprove ? leftButton('Approve later', close) : sent ? null
        : judging ? no ? onFile && <button type="button" className="bb-btn" disabled={!!busy} onClick={() => upload.current.click()}><Upload size={15} aria-hidden="true" />Upload a document</button> : <button type="button" className="bb-btn" disabled={!!busy} onClick={() => go('new')}>Back</button>
        : stage === 'test' ? leftButton('Back', () => go('new')) : leftButton(back ? 'Back' : 'Cancel', back ?? close)}
      {why && <small className="bb-waitwhy">{why}</small>}
      <button type="button" className="bb-btn main" disabled={!!why || !!busy} onClick={act}>{label}</button>
    </footer>
    {onFile && chosen && <input ref={upload} type="file" hidden accept={`.${chosen.name.split('.').pop()}`} onChange={event => { const next = event.target.files[0]; event.target.value = ''; if (next) onFile(chosen.name, next) }} />}
  </dialog>
}

/** One update with what it changes, its test, its history, and the next step for this officer. inDoc: listed inside its document, so it opens from one line. */
export function Change({ update, mayApprove, ask, onStep, inDoc }) {
  const [comment, setComment] = useState(null), [now, setNow] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const { state, data, steps } = update, last = steps.at(-1)
  async function run(work) { setBusy(true); setError(''); try { await work() } catch (failure) { setError(off(failure)) } setBusy(false) }
  const go = (step, body) => run(() => onStep(update, step, body))
  const button = (label, act, main) => <button type="button" className={`bb-btn small${main ? ' main' : ''}`} disabled={busy} onClick={act}>{label}</button>
  const tag = <em className={`bb-tag ${{ waiting: 'warn', approved: 'warn', returned: 'bad', restored: 'plain', closed: 'confirmed' }[state]}`}>{{ waiting: 'Waiting for approval', approved: 'Check and close', returned: 'Sent back', restored: 'Old line in use', closed: 'Done' }[state]}</em>
  const body = <>
    <Line before={data.old} after={data.new} />
    {state === 'returned' && <p>{last.comment}</p>}
    {data.tested?.length > 0 && <details><summary>Test answers ({data.tested.length})</summary><Tested tested={data.tested} /></details>}
    <details><summary>History ({steps.length} {steps.length === 1 ? 'step' : 'steps'})</summary><ol>{[...steps].reverse().map((step, index) => <li key={index}><span>{DID[step.action]}{step.self ? ' (own change)' : ''}{step.comment ? `: ${step.comment}` : ''}</span><small>{step.by}, {at(step.at)}</small></li>)}</ol>
      {data.said && <p>Typed: “{data.said}”</p>}</details>
    {now && <section className="bb-botnow"><h4>What the bot says now</h4><Answer text={plainAnswer(now)} /></section>}
    {error && <p className="bb-note bad" role="alert">{error}</p>}
    {comment != null && <label className="bb-pick">Why is it sent back?<input value={comment} maxLength={300} autoFocus onChange={event => setComment(event.target.value)} /></label>}
    <div className="bb-item-end">
      {state === 'waiting' && mayApprove && (comment == null ? <>{button('Send back', () => setComment(''))}{button(busy ? 'Please wait' : 'Approve', () => go('approve'), true)}</>
        : <>{button('Cancel', () => setComment(null))}{button('Send back', () => go('return', { comment: comment.trim() }), true)}</>)}
      {state === 'waiting' && !mayApprove && <p>Waiting for the Captain or the Administrator.</p>}
      {state === 'approved' && <>{mayApprove && button('Return to the old line', () => go('restore'))}
        {now ? button('Close', () => go('close'), true) : button(busy ? 'Asking the bot' : 'Ask the bot again', () => run(async () => setNow((await ask(data.question, data.name, data.version_to)).text)), true)}</>}
      {state === 'closed' && mayApprove && button('Return to the old line', () => go('restore'))}
    </div></>
  if (inDoc) return <details className="bb-past" open={state === 'waiting' || state === 'approved'}>
    <summary>{tag}<strong>{data.question}</strong><time dateTime={last.at}>page {data.page}, {at(last.at)}</time></summary>
    <div className="bb-item"><p className="bb-item-top"><span>{DID[last.action]} by {last.by}</span></p>{body}</div></details>
  return <li className="bb-item">
    <p className="bb-item-top">{tag}<span>{docName(data.name)}, page {data.page}</span><time dateTime={last.at}>{at(last.at)}, {last.by}</time></p>
    <strong>{data.question}</strong>
    {body}</li>
}

/** The changes of one document, sorted under the version each one made. A change that made none of these versions is listed last. */
export function byVersion(versions, updates) {
  const made = (update, entry) => update.data.version_to === entry.n && update.steps.some(step => step.action === 'approved' && Math.abs(new Date(step.at) - new Date(entry.added)) < 6e5)
  const under = versions.map(entry => [entry, updates.filter(update => made(update, entry))])
  const rest = updates.filter(update => !under.some(([, list]) => list.includes(update)))
  const open = rest.filter(update => ['waiting', 'returned'].includes(update.state))
  return { open, under: new Map(under.map(([entry, list]) => [entry.n, list])), earlier: rest.filter(update => !open.includes(update)) }
}

export function Changes({ title, note, updates, ...rest }) {
  if (!updates.length) return null
  return <section className="bb-changes"><header><h4>{title} <span>{updates.length}</span></h4>{note && <p>{note}</p>}</header>
    <ul>{updates.map(update => <Change key={update.id} update={update} {...rest} />)}</ul></section>
}
