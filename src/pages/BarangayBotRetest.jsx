import { useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Check, PenLine, RotateCw, Send, Upload, X } from 'lucide-react'
import { sameQuestion } from '../lib/barangayBotData'
import { amountsIn, plainAnswer } from '../lib/fixAnswer'
import { docName } from './BarangayBotSide'

/** How the new answer differs from the old one. Amounts are what matter most. */
const UNITS = [['per hour', 'per hour|kada oras|bawat oras'], ['per day', 'per day|kada araw|bawat araw'], ['per copy', 'per copy|kada kopya|bawat kopya'], ['per month', 'per month|kada buwan|bawat buwan'], ['per year', 'per year|per annum|kada taon|bawat taon']]
const valuesIn = text => amountsIn(text).map(entry => entry.value)
export const unitsIn = text => UNITS.filter(([, words]) => new RegExp(words, 'i').test(text)).map(([name]) => name)

/** What matters about a new answer: its amounts first, then what each amount is charged by. */
export function difference(before, after) {
  if (before.replace(/\s+/g, ' ') === after.replace(/\s+/g, ' ')) return { text: 'Same answer', tone: 'confirmed' }
  const numbers = text => valuesIn(text).sort((a, b) => a - b).join()
  if (numbers(before) !== numbers(after)) return { text: 'The amounts changed', tone: 'warn' }
  const had = unitsIn(before), has = unitsIn(after), added = has.filter(unit => !had.includes(unit)), gone = had.filter(unit => !has.includes(unit))
  if (added.length) return { text: `Now says ${added.join(' and ')}`, tone: 'warn' }
  if (gone.length) return { text: `No longer says ${gone.join(' and ')}`, tone: 'warn' }
  return { text: valuesIn(after).length ? 'Same amounts, new wording' : 'New wording', tone: 'plain' }
}

/** The new answer, lightly marked where it now says an amount or a unit that the old one did not. */
function fresh(old, now) {
  if (!old) return now
  const had = unitsIn(old), before = valuesIn(old)
  const words = [...UNITS.filter(([name]) => !had.includes(name)).map(([, words]) => words), '(?:₱|PHP)\\s?\\d[\\d,]*(?:\\.\\d+)?']
  return now.split(new RegExp(`(${words.join('|')})`, 'iu')).map((piece, index) => index % 2 && !valuesIn(piece).every(amount => before.includes(amount)) || (index % 2 && unitsIn(piece).some(unit => !had.includes(unit))) ? <ins key={index}>{piece}</ins> : piece)
}

const ASKING = /^(?:how much (?:is|are|for)?|how (?:do|can) (?:i|we) (?:get|apply for|request|reserve)?|what (?:do i need|are the requirements) (?:for|to get)?|magkano(?: po)?(?: ba)?(?: pa)?(?: ang| yung)?|(?:paano|pano)(?: po)?(?: ba)?(?: mag[- ]?| kumuha ng| makakuha ng)?|ano(?: po)?(?: ang)?(?: mga)? kailangan(?: para)?(?: sa| ng)?)\s*/i
const trimmed = text => text.replace(/[?.!,;:]+$/g, '').replace(/^(?:(?:a|an|the|ang|ng|pa|po|ba|na)\s+)+/i, '').trim()

const RESERVE = /^(?:mag[- ]?)?(?:pa[- ]?)?(?:reserve|reserba|rent|arkila)(?: ng| ang| the| a)?\s+/i
const cased = text => text === text.toUpperCase() ? text.toLowerCase().replace(/\b\p{L}/gu, letter => letter.toUpperCase()) : text

/** What the question is about: named by the document's fee line when there is one, else by the question without its asking words. */
function subjectOf(question, line, heading) {
  const priced = /₱|\bPHP\b/i.test(line ?? '') ? trimmed(line.split(/₱|\bPHP\b/i)[0].split(',')[0].replace(/\b(?:additional|fee|fees|is|of|costs?)\s*$/i, '').trim()) : ''
  if (priced.length > 2 && priced.length < 60) return cased(priced)
  const asked = trimmed(trimmed(question).replace(ASKING, '').replace(RESERVE, ''))
  return asked.length > 2 ? cased(asked) : trimmed((heading ?? '').replace(/^(?:article|section)\s+[\divxl]+\.?\s*/i, '')) || trimmed(question)
}

/** Three to ask: the resident's own words, then the same in Tagalog and in English. */
export function threeQuestions(question, before, line, heading) {
  const about = subjectOf(question, line, heading), all = `${question} ${before}`
  const kind = /reserve|reserba|arkila|\brent/i.test(question) && !/magkano|how much/i.test(question) ? 'reserve' : /magkano|how much|\bfees?\b|bayad|₱/i.test(all) ? 'fee' : /kailangan|requirement|\bneed\b|\bbring\b|dala/i.test(question) ? 'need' : 'how'
  const [tl, en, spare] = {
    reserve: [`Paano magpa-reserve ng ${about}?`, `How do I reserve the ${about}?`, `Ano ang kailangan para magpa-reserve ng ${about}?`],
    fee: [`Magkano ang ${about}?`, `What is the fee for the ${about}?`, `May bayad ba ang ${about}?`],
    need: [`Ano ang kailangan para sa ${about}?`, `What do I need for the ${about}?`, `May kailangan bang dalhin para sa ${about}?`],
    how: [`Paano kumuha ng ${about}?`, `How do I get the ${about}?`, `Saan ako pupunta para sa ${about}?`],
  }[kind]
  const list = [{ q: question, a: before, tag: 'Reported question' }]
  for (const item of [{ q: tl, tag: 'Tagalog' }, { q: en, tag: 'English' }, { q: spare, tag: 'Another way' }]) {
    if (list.length < 3 && !list.some(listed => sameQuestion(listed.q, item.q))) list.push(item)
  }
  return list
}

/** Right or wrong, as staff say. value: true, false, or undefined while nobody has said. */
export const Marks = ({ question, value, onMark }) => <div className="bb-qmark" role="group" aria-label={`Is this answer right: ${question}`}>
  <button type="button" className="ok" aria-pressed={value === true} aria-label="Right" title="Right" onClick={() => onMark(true)}><Check size={16} strokeWidth={2.4} aria-hidden="true" /></button>
  <button type="button" className="no" aria-pressed={value === false} aria-label="Wrong" title="Wrong" onClick={() => onMark(false)}><X size={16} strokeWidth={2.4} aria-hidden="true" /></button></div>
export const Tally = ({ right, wrong, rest }) => <p role="status"><span className="ok">{right} right</span><span className="no">{wrong} wrong</span><span>{rest} not checked</span></p>

/** The new answer is what to read. The one before it stays as a single quiet line that opens when pressed. */
function Compare({ old, now }) {
  const [open, setOpen] = useState(false), tag = old ? difference(old, now) : null
  return <div className="bb-compare">
    {tag && <em className={`bb-qnote ${tag.tone}`}>{tag.text}</em>}
    <p className="bb-latest">{fresh(old, now)}</p>
    {old && old !== now && <button type="button" className={`bb-older${open ? ' open' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}><b>Before</b><span>{old}</span></button>}
  </div>
}

// What was asked and marked stays while the page is open, so Back, or closing the window, loses nothing. An answer that arrives later is kept too.
const NOTHING = { own: [], answers: {}, marks: {}, asking: [], problem: {} }, trials = new Map(), watching = new Set()
const watch = tell => { watching.add(tell); return () => watching.delete(tell) }
const without = (list, q) => { const { [q]: gone, ...rest } = list; return rest }

/**
 * Asks the bot again, one press at a time: ask, read, say if it is right, then close it or fix it.
 * file: the document with its versions. line, heading: where the document speaks of this. ask(question, name, version) -> { text }.
 * foot: the window's own footer, where the buttons go so that they stay in one place. use(name, version): puts the version in use. onFix: opens the line fix. onFile(name, file): a new file for the document.
 */
export function Retest({ question, before, line, heading, file, ask, use, mayApprove, onFixed, onWrong, onLater, onFix, onFile, paper, foot }) {
  const [version] = useState(file.waiting ?? file.inUse)
  const live = file.inUse === version
  const suggested = useMemo(() => threeQuestions(question, before, line, heading), [question, before, line, heading])
  const key = JSON.stringify([file.name, version, file.changed, question])
  // own: questions staff add. answers and marks: what the bot said to each question, and what staff said about it.
  const { own, answers, marks, asking, problem } = useSyncExternalStore(watch, () => trials.get(key) ?? NOTHING)
  const change = next => { const now = trials.get(key) ?? NOTHING; trials.set(key, { ...now, ...next(now) }); watching.forEach(tell => tell()) }
  const [typed, setTyped] = useState(''), [switching, setSwitching] = useState(false)
  const upload = useRef(null)
  const rows = [...own, ...suggested]
  const wrong = rows.filter(row => marks[row.q] === false)
  const mark = (q, value) => change(now => ({ marks: { ...now.marks, [q]: value } }))
  async function run(q) {
    if (asking.includes(q)) return
    change(now => ({ asking: [...now.asking, q], marks: without(now.marks, q), problem: without(now.problem, q), answers: without(now.answers, q) }))
    try { const found = await ask(q, file.name, version); change(now => ({ answers: { ...now.answers, [q]: plainAnswer(found.text) } })) }
    catch (failure) { change(now => ({ problem: { ...now.problem, [q]: failure instanceof TypeError ? 'The bot is off. Please start it, then try again.' : failure.message } })) }
    change(now => ({ asking: now.asking.filter(other => other !== q) }))
  }
  function add() {
    const q = typed.trim()
    if (q.length < 4) return
    const same = rows.find(row => sameQuestion(row.q, q))
    if (!same) change(now => ({ own: [{ q, tag: 'Your question' }, ...now.own] }))
    setTyped(''); run(same?.q ?? q)
  }
  async function switchNow() { setSwitching(true); await use(file.name, version); setSwitching(false) }
  // Closing needs the resident's question to be right, and nothing flagged wrong.
  const passed = marks[question] === true && !wrong.length
  const right = rows.filter(row => marks[row.q] === true).length
  const close = () => { trials.delete(key); onFixed() }
  const tally = <Tally right={right} wrong={wrong.length} rest={rows.length - right - wrong.length} />
  const buttons = <>
    <button type="button" className="bb-btn" onClick={onWrong}><ArrowLeft size={15} aria-hidden="true" />Back</button>
    {wrong.length > 0 && onFile && <button type="button" className={`bb-btn${onFix ? '' : ' main'}`} onClick={() => upload.current.click()}><Upload size={15} aria-hidden="true" />Upload a document</button>}
    {wrong.length > 0 && onFix && <button type="button" className="bb-btn main" onClick={onFix}><PenLine size={15} aria-hidden="true" />Edit the line</button>}
    {!wrong.length && (live ? <button type="button" className="bb-btn main" disabled={!passed} title={passed ? undefined : 'First ask the reported question and mark it right'} onClick={close}><Check size={15} aria-hidden="true" />Close the issue</button>
      : mayApprove ? <button type="button" className="bb-btn main" disabled={!passed || switching} onClick={switchNow}>{switching ? 'Switching' : `Use version ${version}`}</button>
        : <button type="button" className="bb-btn main" disabled={!passed} onClick={onLater}>Leave it for approval</button>)}
  </>
  return <div className="bb-again">
    {!live && <p className="bb-note warn">Version {version} of {docName(file.name)} is waiting. Residents do not get its answers yet.</p>}
    <div className={`bb-again-cols${paper ? '' : ' one'}`}>
      <section className="bb-again-left" aria-labelledby="bb-again-questions">
        <h4 id="bb-again-questions">Questions</h4>
        <div className="bb-again-add"><input className="bb-again-own" value={typed} onChange={event => setTyped(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') add() }} maxLength={300} placeholder="Type your own question" aria-label="Type your own question" />
          <button type="button" className="bb-btn small" disabled={typed.trim().length < 4} onClick={add} aria-label="Ask your question"><Send size={15} aria-hidden="true" />Ask</button></div>
        <ul className="bb-qlist">{rows.map(row => { const answer = answers[row.q], old = row.q === question ? before : '' // only the reported question has one: what the resident was told, however often it is asked again
          return <li key={row.q} className={answer === undefined ? 'waiting' : ''}>
            <div className="bb-qhead"><small className={row.q === question ? 'reported' : ''}>{row.q === question ? 'Reported' : row.tag}</small>
              {answer !== undefined && <Marks question={row.q} value={marks[row.q]} onMark={value => mark(row.q, value)} />}</div>
            <strong>{row.q}</strong>
            {answer === undefined && <button type="button" className="bb-qask" disabled={asking.includes(row.q)} onClick={() => run(row.q)} aria-label={`Ask: ${row.q}`}><Send size={15} aria-hidden="true" />{asking.includes(row.q) ? 'Asking…' : problem[row.q] ? 'Try again' : 'Ask'}</button>}
            {problem[row.q] && <p className="bb-note bad" role="alert">{problem[row.q]}</p>}
            {answer !== undefined && <div className="bb-qanswer" aria-live="polite"><Compare old={old} now={answer} />
              <button type="button" className="bb-qagain" disabled={asking.includes(row.q)} onClick={() => run(row.q)} aria-label={`Ask again: ${row.q}`}><RotateCw size={13} aria-hidden="true" />Ask again</button></div>}
            {asking.includes(row.q) && answer === undefined && <span className="bb-qbusy" role="status">The bot is answering</span>}
          </li> })}</ul>
      </section>
      {paper && <aside className="bb-again-right">{paper}</aside>}
    </div>
    {foot === undefined ? <div className="bb-again-end">{tally}<div>{buttons}</div></div> : foot && createPortal(<>{tally}{buttons}</>, foot)}
    {onFile && <input ref={upload} type="file" hidden accept={`.${file.name.split('.').pop()}`} onChange={event => { const next = event.target.files[0]; event.target.value = ''; if (next) onFile(file.name, next) }} />}
  </div>
}
