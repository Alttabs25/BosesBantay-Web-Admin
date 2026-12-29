import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, ArrowUpRight, Check, Copy, FileText, MessageCircle, Plus, RotateCcw, Search, SquarePen, ThumbsDown, ThumbsUp, X } from 'lucide-react'
import ConfirmDialog from '../components/ConfirmDialog'
import { can } from '../config/permissions'
import { useAuth } from '../context/AuthContext'
import Reader from './BarangayBotReader'
import { titleOf as docTitle } from './BarangayBotDocs'
import { markRight, saveReason, REASONS, rateAnswer, readDocument, readDocuments, readFixes, readInsights, saveFix, isAnswer, isGapFix, openGaps, sameQuestion } from '../lib/barangayBotData'
import { documentState, documentsOf, readFaqs, saveFaq, suggest } from '../lib/barangayFaq'
import { inbox } from '../lib/barangayInbox'
import { checkAnswer, writtenAnswers } from '../lib/answerRules'
import { Changes, UpdateWindow } from './BarangayBotUpdate'
import { DocList, Segments } from './BarangayBotDocs'
import { supabase } from '../lib/supabaseClient'
import { FaqList, FaqWindow } from './BarangayBotFaq'
import InboxList, { titleOf } from './BarangayBotInbox'
import { FixRow, FixWindow } from './BarangayBotFixes'
import { JobCard, JobLine } from './BarangayBotJob'
import { GapWindow, gapPlace, gapStep } from './BarangayBotGaps'
import { Card, DayBars, Dots, Empty, Guide, HourLine, Mark, Reply, Ribbon, Ring, Rising, Roll, Tabs, calm, plural, seconds } from './BarangayBotParts'
import '@fontsource-variable/geist'
import './BarangayBot.css'

// The numbers and the list of documents come from the database, so they show even when the bot is off.
// Test questions and document changes go to the Barangay Bot service (bot-v2 in the app repository, port 8765)
// through the Web Admin's local-only proxy. The Services App runs it on this computer.
const base = '/api/barangay-bot'
const OFF = 'The bot is turned off. Please turn it on in the Services App, then try again.'
const DONE = { approve: ['approved', 'closed'], close: ['closed'], return: ['returned'], restore: ['restored'] } // the states that mean a step of a line update was done
const EVERY = 20000 // how often the page reads new questions
// Shown in the test chat until residents have asked enough clear questions of their own.
function askedNote({ count, last }) {
  if (!count) return 'From your documents'
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(last).setHours(0, 0, 0, 0)) / 864e5)
  return `Asked ${count === 1 ? 'once' : `${count} times`}, ${count === 1 ? '' : 'last '}${days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`}`
}

// What a resident would ask about each topic. The names are the ones the service uses in insights.py.
const ABOUT = {
  'Community tax (cedula)': 'How do I get a cedula?', 'Barangay clearance': 'How do I get a barangay clearance?', 'Barangay certificate': 'How do I get a barangay certificate?',
  'Business permit': 'What do I need for a business permit?', 'Complaints and blotter': 'How do I file a complaint?', 'Garbage and cleanliness': 'When is garbage collected?',
  'Facility rental': 'How do I rent a barangay facility?', 'Health and medical': 'What health services does the barangay have?', 'Officials and office hours': 'What are the office hours of the barangay hall?',
  'Fees and payments': 'How much are the barangay fees?', 'Senior, PWD, solo parent': 'What help is there for seniors, PWDs and solo parents?', 'Scholarship and jobs': 'Does the barangay have scholarships or jobs?',
}

const PART = 8 // answers listed at a time
const HOLD = 8000 // how long Correct can be undone

const ENOUGH = 3 // asks, before a question or a topic is worth showing
const MOST = { answered: ['Answered', 'confirmed'], no_answer: ['No answer yet', 'bad'], not_helpful: ['Not helpful', 'warn'] }
const testsOn = () => { try { return sessionStorage.getItem('bb-tests') === '1' } catch { return false } }
const TestsSwitch = ({ on, change }) => <label className="bb-tests"><input type="checkbox" checked={on} onChange={event => change(event.target.checked)} /><span>Include staff tests</span></label>
// Whether staff tests are counted, and how many there were. It sits at the foot of the help panel.
const StaffTests = ({ on, change, staff, ratings }) => <div className="bb-staff" role="group" aria-label="Staff tests in the last 7 days">
  <TestsSwitch on={on} change={change} />
  <p>Last 7 days: <b>{staff?.asked ?? 0}</b> asked, <b>{staff?.answered ?? 0}</b> answered, <b>{staff?.not_helpful ?? 0}</b> not helpful.{ratings && <> Ratings counted: <b>{ratings.up}</b> helpful, <b>{ratings.down}</b> not helpful.</>}</p>
</div>

// One circular arrow with a clear gap between its tail and its point; lucide's own nearly closes the circle.
const RefreshArrow = ({ spin }) => <svg className={`lucide lucide-rotate-cw${spin ? ' spin' : ''}`} width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 13A8 8 0 1 1 12 5h3" /><path d="m12 1.8 3.4 3.2L12 8.2" /></svg>

export default function BarangayBot({ active = true }) {
  const { user } = useAuth()
  const allowed = action => can(user?.role, 'knowledgeBase', action)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [files, setFiles] = useState(null)
  const [maxTurns, setMaxTurns] = useState(10)
  const [job, setJob] = useState(null) // the document being added, approved or removed, or how that ended
  const [find, setFind] = useState('')
  const [copied, setCopied] = useState(-1)
  const [insights, setInsights] = useState(null)
  const [tab, setTab] = useState('inbox') // the section on screen
  const [pick, setPick] = useState('inbox') // the selected tab: it moves at once, and the section follows after its short exit
  const [way, setWay] = useState(0) // 1 when moving to a tab on the right, -1 to the left, 0 before the first switch
  const leave = useRef(0)
  const view = useRef(null)
  const [refreshing, setRefreshing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [online, setOnline] = useState(false) // the bot answers
  const [dataError, setDataError] = useState('')
  const [updated, setUpdated] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [chatOpen, setChatOpen] = useState(false)
  const [tried, setTried] = useState({ questions: [], good: [], ready: false }) // questions the bot already answered from the documents as they are now
  const [starters, setStarters] = useState([]) // chosen when the chat opens, so they never move under the pointer
  const [dropping, setDropping] = useState(false)
  const [tests, setTests] = useState(testsOn) // staff tests are counted, until this browser tab is closed
  function countTests(on) {
    try { sessionStorage.setItem('bb-tests', on ? '1' : '') } catch { /* it then lasts until the page is reloaded */ }
    setTests(on); loadData()
  }
  const [only, setOnly] = useState('all')
  const [checked, setChecked] = useState([]) // answers marked correct that are not saved yet
  const [undo, setUndo] = useState(null) // the one that can still be undone
  const [open, setOpen] = useState(null) // the answer being corrected: { item } or { fix }
  const [gap, setGap] = useState(null) // the question being answered: { item } or { fix }
  const [fixes, setFixes] = useState(null)
  const [faqs, setFaqs] = useState(null) // null: not read yet, or the database does not have the FAQ
  const [drafts, setDrafts] = useState([]) // answers the bot wrote from the documents, for staff to publish
  const [meant, setMeant] = useState(null) // what residents ask, grouped by meaning by the bot
  useEffect(() => {
    if (!online) return
    let here = true
    call(`/api/topics${tests ? '?tests=true' : ''}`).then(response => response.json()).then(found => here && Array.isArray(found.topics) && setMeant(found), () => {}) // an older bot has no groups
    return () => { here = false }
  }, [online, tab, tests])
  // The topic of a question as the bot grouped it. Without the bot, the topic saved with the question stays.
  const plainly = text => (text ?? '').toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim()
  const topicNames = new Map((meant?.topics ?? []).filter(item => item.doc).flatMap(item => item.questions.flatMap(row => (row.all ?? [row.question, ...row.also]).map(text => [plainly(text), item.topic]))))
  const label = (question, topic) => topicNames.get(plainly(question)) ?? topic
  const [entry, setEntry] = useState(null) // the FAQ entry being written: { faq }, { idea } or {}
  const [faqFind, setFaqFind] = useState('')
  const [faqBusy, setFaqBusy] = useState(false)
  const [faqError, setFaqError] = useState('')
  const [reading, setReading] = useState(null) // the answer open at the side: its id, or its question just after saving
  const [many, setMany] = useState(PART) // how many answers are listed
  const held = useRef(null)
  const undoButton = useRef(null)
  const [knowledge, setKnowledge] = useState(null) // the versions the bot itself searches, or null when it cannot be asked
  const [canStop, setCanStop] = useState(false) // an older service has no way to stop a document
  const [docOpen, setDocOpen] = useState('') // the document whose versions open by themselves
  const [paper, setPaper] = useState(null) // the document being read
  const [paperOpen, setPaperOpen] = useState(false)
  const paperFrom = useRef(null)
  const paperClose = useRef(null)
  const [checkError, setCheckError] = useState('')
  const opener = useRef(null)
  const box = useRef(null)
  const field = useRef(null)
  const busy = useRef(false)
  const working = useRef(false) // a document is being added, approved or removed

  async function call(path, options = {}) {
    // The service checks the role of the signed-in officer on every request.
    const { data } = await supabase.auth.getSession()
    // status: what the service said. lost: there was no reply, so the step may have been done.
    const problem = (text, more) => Object.assign(new Error(text), more)
    let response
    try { response = await fetch(base + path, { ...options, headers: { ...options.headers, Authorization: `Bearer ${data.session?.access_token || ''}` } }) }
    catch (failure) {
      if (failure.name === 'AbortError') throw failure
      throw problem(failure.name === 'TimeoutError' ? 'The bot took too long to reply. Please try again.' : navigator.onLine ? OFF : 'This computer is not connected. Please check the internet, then try again.', { lost: true })
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null), { status } = response
      if ([502, 504].includes(status) || (status === 503 && !body?.error)) throw problem(OFF, { lost: true, status })
      throw problem(body?.error || (status >= 500 ? 'The bot could not finish this. Please try again.' : 'The chatbot service did not accept this request.'), { status, lost: status >= 500 && !body?.error })
    }
    return response
  }
  // Written answers, for the rules that keep them from contradicting each other.
  const written = writtenAnswers(faqs, fixes)
  const [problem, setProblem] = useState(null) // why an answer was not approved
  async function refusal(id) {
    const row = faqs?.find(item => item.id === id)
    if (!row) return null
    const names = files?.filter(file => file.status === 'approved').map(file => file.name) ?? []
    let sections = null
    try { sections = (await Promise.all(names.map(name => readDocument(name)))).flat() } catch { return { id, text: 'The documents could not be read, so it cannot be compared. Please try again.', lines: [] } }
    const answer = row.faq_draft?.answer ?? row.answer, question = row.faq_draft?.question ?? row.question
    const found = checkAnswer({ id, question, answer, written, sections, different: true, approving: true })
    return found.blocked ? { id, text: found.blocked, lines: [...found.clash.map(({ other }) => `Different from: ${other.question}`), ...found.missing] } : null
  }
  /** The same question in other words, found by meaning. A bot without this returns nothing, and word matching is used. */
  async function similarMeaning(question, others) {
    if (!others.length) return []
    const found = await (await call('/api/similar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question: question.trim().slice(0, 300), others: others.slice(0, 200).map(text => text.slice(0, 300)) }) })).json()
    return Array.isArray(found) ? found : []
  }
  /** Leaves a window to edit the answer that is already there. */
  function openAnswer(entry) {
    setGap(null); setOpen(null)
    const faq = faqs?.find(item => item.id === entry.id)
    if (faq) { go('answers'); setEntry({ faq }); return }
    const fix = fixes?.find(item => item.id === entry.id)
    if (fix) (isGapFix(fix) ? setGap : setOpen)({ fix })
  }
  // Fixes of single document lines. null: this bot or database cannot do it yet, so the page does not offer it.
  const [updates, setUpdates] = useState(null)
  const [lineFix, setLineFix] = useState(null) // { question, said }
  const changed = useRef(0) // how many steps were done here, so a list read before one of them is not shown after it
  const loadUpdates = () => { const seen = changed.current; return call('/api/updates').then(response => response.json()).then(found => { if (seen === changed.current) setUpdates(Array.isArray(found) ? found : null) }, failure => { if (!failure.lost) setUpdates(null) }) }
  useEffect(() => { loadUpdates() }, [tab])
  /** Does one step of a line update and returns the update as it is now. When the reply is lost or the step was already done, the list says what really happened. */
  async function updateStep(update, step, body) {
    let list
    try { list = await (await call(`/api/updates/${update.id}/${step}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(90000) })).json() }
    catch (failure) {
      if (!failure.lost && failure.status !== 409) throw failure
      list = await call('/api/updates', { signal: AbortSignal.timeout(15000) }).then(response => response.json()).catch(() => null)
      if (list) { changed.current++; setUpdates(list) }
      if (!DONE[step].includes(list?.find(item => item.id === update.id)?.state)) throw failure
    }
    changed.current++; setUpdates(list)
    if (step === 'close') settle(update.data.question)
    else loadData()
    return list.find(item => item.id === update.id)
  }
  /** The question of a closed update leaves the list. The update itself is already saved, so a problem here never says otherwise. */
  async function settle(question) {
    try {
      const fix = fixes?.find(item => item.status === 'open' && sameQuestion(item.question, question))
      if (fix) await saveFix('close', fix.id, true)
      const ids = (insights?.check ?? []).filter(item => item.q && sameQuestion(item.q, question)).flatMap(item => item.ids)
      if (ids.length) await markRight(ids, insights?.reasons)
    } catch { setCheckError('The document change is saved and closed, but its question is still on this list. Please mark it as right.') }
    loadData()
  }
  // A step that goes on after its window is closed: { state, title, name }. It says what happened when the step ends.
  const [notice, setNotice] = useState(null)
  useEffect(() => { if (notice?.state !== 'done') return; const timer = setTimeout(() => setNotice(null), 6000); return () => clearTimeout(timer) }, [notice])
  async function follow(work, name, { doing, done, failed }) {
    setNotice({ state: 'busy', title: doing, name, from: Date.now() })
    try { await work; setNotice({ state: 'done', title: done, name }) }
    catch (failure) { setNotice({ state: 'failed', title: failed, name: failure.message }) }
  }
  const closeUpdates = (list, question) => follow((async () => { for (const update of list) await updateStep(update, 'close') })(), question, { doing: 'Closing the question', done: 'Question closed', failed: 'The question is not closed yet' })
  const textKept = () => setNotice({ state: 'done', title: 'Your text is kept', name: 'Open the question again to continue.' })
  const toDo = update => ['waiting', 'approved'].includes(update.state) || (update.state === 'returned' && Date.now() - new Date(update.steps.at(-1).at) < 7 * 864e5)
  const changes = (title, show, note) => updates && <Changes title={title} note={note} updates={updates.filter(show)} mayApprove={allowed('approve')} ask={tryVersion} onStep={updateStep} />
  const startLine = updates && ((question, said, at) => { const from = { open, gap }; setOpen(null); setGap(null); setChatOpen(false); setLineFix({ question, said, at, from }) })
  async function loadKnowledge() {
    try { const found = await (await call('/api/knowledge', { signal: AbortSignal.timeout(20000) })).json(); setKnowledge(found && !Array.isArray(found) && typeof found === 'object' ? found : null) }
    catch { setKnowledge(null) }
  }
  useEffect(() => { if (tab === 'documents') loadKnowledge() }, [tab, files])
  // Is the bot on? A site without the local proxy answers with a page instead, which also means no.
  async function loadBot() {
    try { const { max_turns, stop } = await (await fetch(base + '/api/config', { signal: AbortSignal.timeout(5000) })).json(); setMaxTurns(max_turns); setCanStop(Boolean(stop)); setOnline(true); setError(previous => previous === OFF ? '' : previous) }
    catch { setOnline(false) }
  }
  // When the database cannot be reached, what is on screen stays, with the time it was read.
  const asked = useRef(0), applied = useRef(0) // a slow read that began earlier never replaces a newer one
  async function loadData() {
    const turn = ++asked.current
    const [library, numbers, work, answers] = await Promise.allSettled([readDocuments(), readInsights(7, testsOn()), readFixes(), readFaqs()])
    if (turn < applied.current) return
    applied.current = turn
    if (answers.status === 'fulfilled') setFaqs(answers.value)
    if (work.status === 'fulfilled') setFixes(work.value)
    if (library.status === 'fulfilled') {
      const list = library.value, rows = [...(answers.value ?? []), ...(work.value ?? [])]
      // The bot knows which answers a changed line has nothing to do with. An older bot, or one that is off, says nothing, and they are all listed.
      if (rows.some(row => row.status !== 'right' && documentState(row, list) === 'changed')) {
        const kept = await call('/api/kept', { signal: AbortSignal.timeout(8000) }).then(response => response.json()).catch(() => null)
        if (Array.isArray(kept)) list.kept = kept
        if (turn < applied.current) return
      }
      setFiles(list)
    }
    if (numbers.status === 'fulfilled') { setInsights(numbers.value); setUpdated(new Date()) }
    setDataError((library.reason ?? numbers.reason ?? work.reason ?? answers.reason)?.message ?? '')
  }
  /** Staff compared the answer with the ordinance and it is right, so it leaves the list. It is saved a moment later, so it can be undone. */
  function correct(item) {
    saveHeld()
    setCheckError(''); setChecked(previous => [...previous, ...item.ids]); setUndo(item)
    held.current = { item, timer: setTimeout(saveHeld, HOLD) }
  }
  async function saveHeld() {
    if (!held.current) return
    const { item, timer } = held.current
    clearTimeout(timer); held.current = null; setUndo(previous => previous === item ? null : previous)
    try { await markRight(item.ids, insights?.reasons); await loadData() }
    catch (failure) { setCheckError(failure.message); await loadData() } finally { setChecked(previous => previous.filter(id => !item.ids.includes(id))) }
  }
  function takeBack() {
    if (!held.current) return
    const { item, timer } = held.current
    clearTimeout(timer); held.current = null; setUndo(null); setChecked(previous => previous.filter(id => !item.ids.includes(id)))
  }
  async function changeFaq(step, ...values) {
    setProblem(null)
    if (step === 'approve' || step === 'checked') {
      const why = await refusal(values[0])
      if (why) { setProblem(why); go('answers'); setReading(why.id); return }
    }
    setFaqBusy(true); setFaqError('')
    try { await saveFaq(step, ...values) } catch (failure) { setFaqError(failure.message) }
    await loadData(); setFaqBusy(false)
  }
  /** What residents get for this question now. null: not the correction yet. undefined: this bot version cannot tell. */
  async function afterFix(question) {
    const { data } = await supabase.auth.getSession()
    const response = await fetch(base + '/api/after-fix', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${data.session?.access_token || ''}` }, body: JSON.stringify({ question }) }).catch(() => null)
    if (response?.status === 404 || response?.status === 405) return undefined
    if (!response?.ok) throw new Error('It is saved, but the bot is off, so it could not be checked. Please turn it on in the Services App, then try again.')
    return (await response.json()).text
  }
  /** Asks the bot one question from a clean start. The answer is saved as a test. It closes no question until staff approve it. */
  async function askOnce(question) {
    let text
    try { text = await (await call('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, history: [] }) })).text() }
    catch (failure) { throw failure instanceof TypeError ? new Error(OFF) : failure }
    setTimeout(loadData, 2000) // the bot needs a moment to save it
    return { answered: isAnswer(text), text: text.replaceAll('**', '') }
  }
  const leaving = useRef(null)
  useEffect(() => { leaving.current = saveHeld })
  useEffect(() => () => leaving.current(), [])
  useEffect(() => { if (undo) undoButton.current?.focus() }, [undo])

  async function openPaper(event, name, version) {
    paperFrom.current = event.currentTarget; setPaper({ name, version }); setPaperOpen(true)
    setTimeout(() => paperClose.current?.focus(), 50)
    const same = previous => previous?.name === name && previous.version === version
    try { const sections = await readDocument(name, version); setPaper(previous => same(previous) ? { name, version, sections } : previous) }
    catch (failure) { setPaper(previous => same(previous) ? { name, version, error: failure.message } : previous) }
  }
  function closePaper() { setPaperOpen(false); paperFrom.current?.focus() }
  async function refresh() {
    setRefreshing(true)
    await Promise.all([loadBot(), loadData(), new Promise(done => setTimeout(done, 450))]) // long enough to see the spin after a click
    setRefreshing(false); setLoading(false)
  }
  useEffect(() => { if (active) refresh() }, [active])
  // Keeps the page current while it is on screen. It waits while a question or a document is being worked on.
  const quiet = useRef(null)
  useEffect(() => { quiet.current = async () => {
    if (document.hidden || busy.current || working.current || refreshing) return
    await Promise.all([loadBot(), loadData()])
  } })
  useEffect(() => { if (!active) return; const timer = setInterval(() => quiet.current(), EVERY); return () => clearInterval(timer) }, [active])
  useEffect(() => { const el = box.current; if (el) el.scrollTop = messages.length ? el.scrollHeight : 0 }, [messages])
  useEffect(() => { const el = field.current; if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight}px` } }, [input])

  const turns = messages.filter(message => message.role === 'user').length
  const full = turns >= maxTurns
  const approved = files?.filter(file => file.status === 'approved').length ?? 0
  const waiting = useMemo(() => files?.filter(file => file.status === 'pending') ?? [], [files])
  const shown = files?.filter(file => file.name.toLowerCase().includes(find.trim().toLowerCase())) ?? []

  async function copy(text, index) { try { await navigator.clipboard.writeText(text); setCopied(index); setTimeout(() => setCopied(-1), 1500) } catch { /* clipboard blocked */ } }
  // Nothing is suggested before the bot has answered it from the approved documents. After a document changes, the bot tries the questions again.
  const counts = meant && (!meant.tests || tests) ? meant : null // groups made only from tests are numbers only while tests are counted
  // Asked at least a few times; the ones that still need a good answer first, then by how often and how lately.
  const most = (counts?.topics ?? []).flatMap(item => item.questions.map(row => ({ ...row, topic: item.topic }))).filter(row => row.count >= ENOUGH)
    .sort((a, b) => (a.status === 'answered') - (b.status === 'answered') || (b.score ?? b.count) - (a.score ?? a.count)).slice(0, 6)
  const rising = meant && !meant.tests && !tests ? { ready: meant.topics.some(item => item.before > 0),
    topics: meant.topics.filter(item => item.doc && item.week > item.before).sort((a, b) => (b.week - b.before) - (a.week - a.before)).slice(0, 3).map(item => ({ topic: item.topic, count: item.week, before: item.before })) } : insights?.rising
  const people = insights?.asked?.map(item => item.question) ?? [], topicAsk = topic => meant?.topics.find(item => item.topic === topic)?.questions[0].question ?? insights?.asked?.find(item => item.topic === topic)?.question ?? ABOUT[topic] ?? `What can you tell me about ${topic}?`
  const candidates = JSON.stringify([...new Set([...people, ...(insights?.rising.topics.map(item => topicAsk(item.topic)) ?? [])])].slice(0, 12))
  const library = JSON.stringify(files?.filter(file => file.status === 'approved').map(file => file.name) ?? [])
  useEffect(() => {
    if (!active || !online || library === '[]') { setTried({ questions: [], good: [], ready: true }); return }
    let stop = false, timer, tries = 0
    async function load() {
      try {
        const found = await (await call('/api/starters', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ asked: JSON.parse(candidates) }) })).json()
        if (stop) return
        setTried({ questions: found.questions ?? [], good: found.good ?? [], ready: found.ready !== false })
        if (found.ready === false && ++tries < 60) timer = setTimeout(load, 4000)
      } catch { if (!stop) setTried({ questions: [], good: [], ready: true }) } // an older bot does not have them
    }
    load()
    return () => { stop = true; clearTimeout(timer) }
  }, [active, online, library, candidates]) // eslint-disable-line react-hooks/exhaustive-deps
  const examples = [...(insights?.asked ?? []).filter(item => tried.good.includes(item.question)), ...tried.questions.filter(question => !people.includes(question)).map(question => ({ question }))].slice(0, 4)
  // Drafts come from the bot, so they show while it is on. It writes them in the background, so the list is read again until it is complete.
  useEffect(() => {
    if (!active || !online || library === '[]') { setDrafts([]); return }
    let stop = false, timer, tries = 0
    async function load() {
      try {
        const found = await (await call('/api/drafts')).json()
        if (stop) return
        setDrafts(found.drafts ?? [])
        if (found.ready === false && ++tries < 60) timer = setTimeout(load, 5000)
      } catch { if (!stop) setDrafts([]) } // an older bot does not have them
    }
    load()
    return () => { stop = true; clearTimeout(timer) }
  }, [active, online, library]) // eslint-disable-line react-hooks/exhaustive-deps
  async function post(path, question, more) {
    return (await call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, ...more }) })).json()
  }
  async function dismiss(question) {
    setFaqError('')
    try { await post('/api/drafts/dismiss', question); setDrafts(previous => previous.filter(draft => draft.question !== question)) }
    catch (failure) { setFaqError(failure.message) }
  }
  /** Opens the FAQ window with a Tagalog version of an entry, for staff to check before it is saved. */
  async function addTagalog(faq) {
    setFaqBusy(true); setFaqError('')
    try { const found = await post('/api/tagalog', faq.question, { answer: faq.answer }); setEntry({ idea: { q: found.question, topic: faq.topic, answer: found.answer, doc: faq.faq_doc ?? '' }, again: Date.now() }) }
    catch (failure) { setFaqError(failure.message) } finally { setFaqBusy(false) }
  }
  // While the chat waits for its first question, new ones are added at the end, and one that lost its document goes away.
  const known = examples.map(item => item.question).join('\n')
  useEffect(() => { setStarters(previous => { const kept = previous.filter(item => tried.good.includes(item.question) || tried.questions.includes(item.question)); return [...kept, ...examples.filter(item => !kept.some(other => other.question === item.question))].slice(0, 4) }) }, [known]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Questions to ask next, which the same documents can answer. They come after the answer. An older bot does not have them, so nothing shows. */
  async function suggestNext(id) {
    try {
      const next = await (await call('/api/next', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })).json()
      if (Array.isArray(next)) setMessages(previous => previous.map(message => message.id === id ? { ...message, next } : message))
    } catch { /* the answer is complete without them */ }
  }
  const mark = (id, more) => setMessages(previous => previous.map(message => message.id === id ? { ...message, ...more } : message))
  // A Like is saved a few seconds later, so a wrong tap can be undone.
  const likes = useRef(new Map())
  function like(id) {
    if (likes.current.has(id)) return
    mark(id, { rated: 'up', liking: true, form: false, problem: '' })
    likes.current.set(id, setTimeout(async () => {
      likes.current.delete(id)
      try { await rateAnswer(id, 'up'); mark(id, { liking: false }); loadData() }
      catch { mark(id, { rated: undefined, liking: false, problem: 'This was not saved. Please try again.' }) }
    }, HOLD))
  }
  function unlike(id) {
    if (!likes.current.has(id)) return
    clearTimeout(likes.current.get(id)); likes.current.delete(id); mark(id, { rated: undefined, liking: false })
  }
  /** "3 likes from residents, 1 from staff". Staff likes show only while staff tests are counted. */
  function likesOf(...questions) {
    const found = (insights?.likes ?? []).filter(item => questions.some(question => sameQuestion(question, item.question)))
    const residents = found.filter(item => item.resident).length, staff = tests ? found.length - residents : 0
    return [residents && `${plural(residents, 'like')} from residents`, staff && `${residents ? staff : plural(staff, 'like')} from staff`].filter(Boolean).join(', ')
  }
  /** Sends the Dislike with its reason. Nothing is saved before this, so a wrong click costs nothing. */
  async function report(id, reason) {
    mark(id, { saving: true, problem: '' })
    try {
      await rateAnswer(id, 'down')
      if (insights?.reasons) await saveReason(id, reason ?? null)
      await loadData()
      mark(id, { rated: 'down', sent: true, why: reason, saving: false, form: false })
    } catch { mark(id, { saving: false, problem: 'The report was not sent. Please try again.' }) }
  }
  /** A report sent by mistake leaves the list. */
  async function withdraw(id) {
    mark(id, { saving: true, problem: '' })
    try { await markRight([id], insights?.reasons); await loadData(); mark(id, { rated: undefined, sent: false, why: undefined, saving: false }) }
    catch { mark(id, { saving: false, problem: 'This could not be taken back. Please try again.' }) }
  }
  /** Where a sent report is now, from what the database says. */
  function progress(id, question) {
    const waiting = checks.find(item => item.ids.includes(id))
    if (waiting) return { text: 'It is waiting in To fix.', item: waiting }
    if (insights?.missed_rows?.some(row => row.id === id)) return { text: 'It is in To fix, under "Questions with no answer".' }
    const fix = (fixes ?? []).find(entry => sameQuestion(entry.question, question))
    if (fix?.status === 'open') return { text: fix.answer && !fix.approved ? 'A correction is written and waits for approval.' : 'It is being fixed.', fix }
    if (fix?.status === 'fixed') return { text: 'Fixed. The bot was asked again and now gives the corrected answer. Ask again to see it.' }
    if (insights?.checked?.includes(id)) return { text: 'Checked: staff marked this answer as right.' }
    return { text: 'Saved.' }
  }
  function retry() { const last = [...messages].reverse().find(message => message.role === 'user'); if (last && !busy.current && !full) ask(last.text, messages.slice(0, -2)) }

  async function ask(question, earlier = messages) {
    if (busy.current) return
    busy.current = true; setSending(true); setError('')
    let answer = '' // its id, once the whole answer is here
    const history = earlier.map(message => ({ role: message.role, content: message.text }))
    setMessages([...earlier, { role: 'user', text: question }, { role: 'assistant', text: '' }])
    try {
      const response = await call('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, history }) })
      const id = response.headers.get('X-Question-Id') || ''
      setMessages(previous => [...previous.slice(0, -1), { role: 'assistant', text: '', id }])
      const reader = response.body.getReader(), decoder = new TextDecoder()
      let text = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        text += decoder.decode(value, { stream: true })
        setMessages(previous => [...previous.slice(0, -1), { role: 'assistant', text, id }])
      }
      answer = id
    } catch (failure) {
      setMessages(previous => previous.slice(0, -2))
      setError(failure instanceof TypeError ? 'Cannot reach the chatbot service. Please check that it is running, then retry.' : failure.message)
    } finally { busy.current = false; setSending(false); setTimeout(loadData, 1500) } // the bot needs a moment to save the question
    if (answer) suggestNext(answer)
  }
  function submit(event) { event.preventDefault(); if (!input.trim() || busy.current || full) return; const question = input.trim(); setInput(''); ask(question) }
  function newChat() { if (busy.current) return; setMessages([]); setInput(''); setError(''); setStarters(examples) }

  function go(next, show = 'all') {
    const order = tabs.map(([key]) => key)
    clearTimeout(leave.current)
    setOnly(show); setMany(PART)
    setPick(next); setWay(Math.sign(order.indexOf(next) - order.indexOf(tab)) || 1)
    leave.current = setTimeout(() => setTab(next), calm() ? 0 : 110)
  }
  useEffect(() => () => clearTimeout(leave.current), [])
  // On a phone the tabs stay in reach while scrolling, so a new section must start from its top.
  useEffect(() => { if (way && view.current.getBoundingClientRect().top < 76) view.current.scrollIntoView({ block: 'start' }) }, [tab, way])
  function openChat(event) { opener.current = event.currentTarget; setStarters(examples); setChatOpen(true) }
  /** Opens the test chat and asks one question from a clean start, so earlier messages cannot help the bot. */
  function tryIt(event, question) { if (busy.current) return; openChat(event); ask(question, []) }
  function closeChat() { setChatOpen(false); opener.current?.focus() }
  useEffect(() => { if (chatOpen) field.current?.focus({ preventScroll: true }) }, [chatOpen])

  function drop(event) { event.preventDefault(); setDropping(false); upload(event.dataTransfer.files[0]) }
  const checking = useRef(0) // another document step ends the questions asked after an approval
  function start(kind, name, title, more) { checking.current++; working.current = true; setJob({ kind, name, title, state: 'busy', from: Date.now(), ...more }) }
  function finish(title, text, state = 'done') { working.current = false; setJob(previous => ({ ...previous, title, text, state })) }
  /** Residents are answered from the chosen version. The others are kept. */
  function askUse(file, version) {
    setConfirm({ title: `Use version ${version}?`, message: `Residents will be answered from version ${version} of ${file.name} instead of version ${file.inUse}.${warning(file.name)}`, label: `Use version ${version}`, danger: false, run: () => useVersion(file.name, version) })
  }
  /** A question asked as if that version were in use. Residents see nothing and nothing is logged. */
  async function tryVersion(question, name, version) {
    return (await call('/api/try', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, name, version }) })).json()
  }
  async function useVersion(name, version) {
    setConfirm(null)
    if (working.current) return false
    start('approve', name, `Switching to version ${version}`)
    try {
      await call(`/api/docs/${encodeURIComponent(name)}/use`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ version }) })
      setFiles(await readDocuments()); await loadKnowledge(); loadData()
      finish(`Version ${version} is in use`, 'The bot answers from it now.')
      return true
    } catch (failure) { finish('The version was not changed', failure instanceof TypeError ? OFF : failure.message, 'failed') }
  }
  /** Sends the file. Unlike fetch, this tells when the whole file has arrived and the reading starts. */
  async function send(file, name) {
    const { data } = await supabase.auth.getSession()
    const form = new FormData(); form.append('file', file, name)
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest()
      request.open('POST', base + '/api/upload'); request.setRequestHeader('Authorization', `Bearer ${data.session?.access_token || ''}`)
      request.upload.onload = () => setJob(previous => ({ ...previous, step: 1 }))
      request.onerror = () => reject(new Error('The connection was lost. The document may still be added, so please check the library before you try again.'))
      request.onload = () => {
        let body = null; try { body = JSON.parse(request.responseText) } catch { /* not from the service */ }
        if (request.status === 200 && Array.isArray(body)) resolve(body)
        else reject(new Error([502, 503, 504].includes(request.status) ? OFF : body?.error || 'The chatbot service did not accept this file.'))
      }
      request.send(form)
    })
  }
  // target: the document this file is a new version of, whatever the file is called.
  // resume: the question being fixed, which is tried on the new version as soon as it is read.
  async function upload(file, sure, target, resume) {
    if (!file || working.current) return
    const name = target ?? file.name, known = files?.find(item => item.name === name)
    if (!sure && known && usedBy(name).length && !known.versioned) {
      setConfirm({ title: 'Replace this document?', message: `${name} is already in the library.${warning(name)}`, label: 'Replace', danger: false, run: () => upload(file, true, target, resume) })
      return
    }
    setDocOpen(known?.versioned ? name : '')
    go('documents')
    const wrong = target && file.name.split('.').pop().toLowerCase() !== target.split('.').pop().toLowerCase() ? `Please choose a ${target.split('.').pop().toUpperCase()} file, the same kind as ${target}.` : !/\.(pdf|txt|md)$/i.test(file.name) ? 'Please choose a PDF, TXT or MD file.' : file.size > 25 * 1024 * 1024 ? 'The file is too large. The limit is 25 MB.' : ''
    if (wrong) { setJob({ kind: 'add', name, title: 'The document was not added', text: wrong, state: 'failed' }); return }
    start('add', name, 'Adding your document', { step: 0, file, target, resume })
    try {
      await send(file, name)
      const library = await readDocuments(); setFiles(library)
      const added = library.find(item => item.name === name)
      if (added?.inUse && added.waiting) finish(`Version ${added.waiting} added`, `The bot still uses version ${added.inUse} until the new one is approved.`)
      else if (added?.status === 'pending') finish('Document added', 'It is waiting for approval. The bot will use it after that.')
      else finish('Document added', 'The bot can use it now.')
      if (resume && added?.waiting) (resume.gap ? setGap : setOpen)({ ...resume, again: true })
    } catch (failure) { finish('The document was not added', failure.message, 'failed'); loadData() }
  }
  async function approve(name) {
    if (working.current) return
    start('approve', name, 'Approving the document')
    try {
      await call(`/api/docs/${encodeURIComponent(name)}/approve`, { method: 'POST' })
      setFiles(await readDocuments()); loadKnowledge()
    } catch (failure) { finish('The document was not approved', failure instanceof TypeError ? OFF : failure.message, 'failed'); return }
    const list = missing.slice(0, 8)
    if (!list.length) { finish('Document approved', 'The bot can use it now.'); return }
    // The new document may cover what residents asked, so the bot is asked those questions again, one at a time. The approval is done, so other work can go on.
    let now = 0; const mine = ++checking.current
    working.current = false
    for (const [index, item] of list.entries()) {
      if (mine !== checking.current) return
      setJob(previous => ({ ...previous, title: 'Approved. Checking unanswered questions', text: `Asking the bot question ${index + 1} of ${list.length}.`, count: [index, list.length] }))
      try { if ((await askOnce(item.q)).answered) now++ } catch { if (mine === checking.current) finish('Document approved', 'The bot could not be asked the unanswered questions again. Please try them under "Questions with no answer" in To fix.'); return }
    }
    if (mine === checking.current) finish('Document approved', `The bot now answers ${now} of ${plural(list.length, 'question')} that had no answer. Open "Questions with no answer" in To fix to check and approve them.`)
  }
  async function remove(name) {
    if (working.current) return
    start('remove', name, 'Removing the document')
    try { await call('/api/docs/' + encodeURIComponent(name), { method: 'DELETE' }); setFiles(await readDocuments()); loadKnowledge(); finish('Document deleted', 'The bot no longer uses it.') }
    catch (failure) { finish('The document was not deleted', failure instanceof TypeError ? OFF : failure.message, 'failed') }
  }
  // On a small screen the card can be out of view, so it is brought to the person who started it.
  const jobPlace = useRef(null)
  useEffect(() => { if (job?.from && tab === 'documents') jobPlace.current?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' }) }, [job?.from, job?.state, tab])

  const gapFixes = fixes?.filter(isGapFix) ?? [], answerFixes = fixes?.filter(fix => !isGapFix(fix)) ?? []
  const fixing = answerFixes.filter(fix => fix.status === 'open')
  const beingFixed = question => fixing.some(fix => sameQuestion(fix.question, question))
  const checks = (insights?.check ?? []).filter(item => !item.ids.some(id => checked.includes(id)) && !(item.q && beingFixed(item.q)))
  const topics = insights?.top_topics ?? []
  // A question whose text was not kept cannot be asked again or answered, so it is only counted.
  const missing = useMemo(() => openGaps(insights?.missed_rows ?? [], fixes).filter(item => item.q && !item.ids.some(id => checked.includes(id))), [insights, fixes, checked])
  const cleared = (insights?.answered_since ?? []).filter(item => !gapFixes.some(fix => sameQuestion(fix.question, item.q)))
  const nextGaps = missing.filter(item => item.q && item.id !== gap?.item?.id && !sameQuestion(item.q, gap?.item?.q ?? gap?.fix?.question))
  const unanswered = insights ? insights.outcomes.not_in_documents + insights.outcomes.failed : 0
  const speed = insights?.speed.median
  const found = insights?.answered_rate ?? null
  const faqShown = faqs?.filter(faq => faq.approved && !faq.faq_hidden) ?? [], faqHidden = faqs?.filter(faq => faq.faq_hidden) ?? []
  const work = inbox({ checks, missing, fixes: fixes ?? [], cleared, faqs: faqs ?? [], files, ideas: suggest(insights?.popular, faqs, files), drafts: faqs ? drafts : [] }, isGapFix)
  // Corrected answers residents get, which are not in the FAQ already.
  const corrected = (fixes ?? []).filter(fix => fix.approved && fix.answer && fix.status !== 'right' && !faqs?.some(faq => faq.id === fix.id) && !documentState(fix, files))
    .filter(fix => `${fix.topic} ${fix.question} ${fix.answer}`.toLowerCase().includes(faqFind.trim().toLowerCase()))
  // The work, by what this officer has to do. Suggestions are optional, so they are not counted.
  const approver = allowed('approve')
  const optional = work.todo.filter(entry => entry.type === 'idea' || entry.type === 'suggested')
  const noAnswer = work.todo.filter(entry => entry.type === 'gap') // only counted, unless somebody reported it
  const reported = work.todo.filter(entry => entry.type === 'check' || (entry.type === 'gap' && entry.item.reported))
  const byResident = entry => entry.type === 'check' ? !entry.item.test : entry.item.reportedByResident
  const started = work.todo.filter(entry => !optional.includes(entry) && !noAnswer.includes(entry) && !reported.includes(entry))
  const groups = [
    ['Reported by residents', 'Say the answer is right, or fix it.', reported.filter(byResident)],
    ['Reported in staff tests', 'Marked as not helpful by staff, not by residents.', reported.filter(entry => !byResident(entry))],
    ['Approve these', 'Staff wrote them. Residents get them after you approve.', approver ? work.waiting : []],
    ['Finish these', 'Staff started these, or their document changed.', started],
  ].filter(([, , entries]) => entries.length)
  const needed = groups.flatMap(([, , entries]) => entries), mine = needed.length, away = approver ? 0 : work.waiting.length
  const dated = needed.map(entry => entry.at).filter(Boolean), oldest = dated.length ? Math.min(...dated) : 0 // a draft has no date
  const tabs = [
    ['inbox', 'To fix', mine],
    ['answers', 'Answers', 0],
    ['documents', 'Documents', waiting.length],
    ['overview', 'Overview'],
  ]
  // The answers residents get that rest on one document. They stop being used when it is changed or removed.
  const usedBy = name => [...faqShown, ...(fixes ?? []).filter(fix => fix.approved && fix.answer && fix.status !== 'right' && !faqs?.some(faq => faq.id === fix.id))].filter(row => documentsOf(row).includes(name))
  const warning = name => { const used = usedBy(name); return used.length ? ` ${plural(used.length, 'answer')} from staff ${used.length === 1 ? 'uses' : 'use'} this document: ${used.slice(0, 3).map(row => `"${row.question}"`).join(', ')}${used.length > 3 ? ' and others' : ''}. ${used.length === 1 ? 'It stops' : 'They stop'} being used until checked in To fix.` : '' }
  /** The document behind it changed, and staff say the answer still holds. Without the document it is kept as an FAQ answer of its own. */
  async function keep(fix, removed) {
    setFaqBusy(true); setFaqError('')
    try {
      if (removed) await saveFaq('save', { id: fix.id, question: fix.question, topic: fix.topic, answer: fix.answer, doc: null })
      else { if (!allowed('approve') && fix.status !== 'open') await saveFix('reopen', fix.id); await saveFix('answer', fix.id, fix.answer) }
    } catch (failure) { setFaqError(failure.message) } finally { await loadData(); setFaqBusy(false) }
  }
  const askApprove = name => setConfirm({ title: 'Approve this document?', message: `The bot will start to answer residents from ${name}.`, label: 'Approve', danger: false, run: () => approve(name) })
  const askRemove = name => setConfirm({ title: 'Delete this document?', message: `${name} will be deleted from the library, and the bot will stop answering from it. This cannot be undone.${warning(name)}`, label: 'Delete', danger: true, run: () => remove(name) })
  /** The bot stops answering from a document. It is kept, and "Use this" turns it back on. */
  const askStop = file => setConfirm({ title: 'Stop using this document?', message: `The bot will stop answering from ${file.name}. It is kept, and you can turn it back on from its versions.${warning(file.name)}`, label: 'Stop using', danger: false, run: () => stop(file.name) })
  async function stop(name) {
    setConfirm(null)
    if (working.current) return
    start('approve', name, 'Turning the document off')
    try {
      await call(`/api/docs/${encodeURIComponent(name)}/stop`, { method: 'POST' })
      setFiles(await readDocuments()); loadKnowledge(); loadData()
      finish('Not used now', 'The bot no longer answers from it.')
    } catch (failure) { finish('The document was not changed', failure instanceof TypeError ? OFF : failure.message, 'failed') }
  }
  /** The text the bot reads, as a file. It works even when the bot is off. */
  async function download(name, version) {
    try {
      const sections = await readDocument(name, version)
      const text = sections.map(item => [`Page ${item.page}`, item.heading, item.text].filter(Boolean).join('\n')).join('\n\n')
      const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })), download: `${name.replace(/\.\w+$/, '')}${version ? `_version${version}` : ''}.txt` })
      link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    } catch (failure) { setCheckError(failure.message) }
  }
  const adding = job?.state === 'busy'
  const picker = <input type="file" className="bb-sr" disabled={adding} accept=".pdf,.txt,.md" onChange={event => { const file = event.target.files[0]; event.target.value = ''; upload(file) }} />
  const clock = updated && `Updated ${updated.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })}`
  const uploadButton = (label, className = 'bb-btn') => allowed('create') && <label className={`${className} bb-tip${adding ? ' off' : ''}`} data-tip={adding ? 'Please wait for the current document' : label}><Plus size={16} aria-hidden="true" /><span>{label}</span>{picker}</label>
  const noData = <Empty title="The numbers could not be loaded">{dataError || 'Please refresh this page.'}</Empty>

  const dots = Math.max(1, Math.ceil((insights?.total ?? 0) / 160)) // questions for each dot, so a busy week still fits
  const helped = insights?.today.total ? Math.round(100 * (insights.today.total - insights.today.not_helped) / insights.today.total) : null
  const change = helped == null || found == null || Math.abs(helped - found) < 5 ? 'today' : helped > found ? 'better today' : 'lower today' // a few points is not a change
  const sees = { inbox: ['To fix', 'Answers residents reported as not helpful, and fixes to finish.'],
    answers: ['Answers', 'What residents are told. The bot gives these before it looks in the documents.'],
    documents: ['Documents', 'The bot answers only from approved documents.'],
    overview: ['Overview', 'What residents asked this week, and what still needs work.'] }[tab]

  // The work sections have the same shape: the list to work through, and what helps with it on the side.
  const section = (title, tools, list, aside) => {
    const main = <Card className="bb-list main"><div className="bb-list-head"><h3>{title}</h3>{tools}</div><div className="bb-scroll">{list}</div></Card>
    return <div className={`bb-board work${aside ? '' : ' single'}`}>{main}{aside && <aside>{aside}</aside>}</div>
  }
  const filters = (items) => <div className="bb-filter" role="group" aria-label="Show">{items.map(([key, label, count]) => <button type="button" key={key} aria-pressed={only === key} onClick={() => { setOnly(key); setMany(PART) }}>{label} <b>{count}</b></button>)}</div>
  const toFix = checks.filter(item => item.q && item.id !== open?.item?.id && item.q.toLowerCase() !== (open?.item?.q ?? open?.fix?.question ?? lineFix?.question ?? '').toLowerCase()), nextOne = toFix[0]
  const more = count => count > many && <button type="button" className="bb-btn small bb-more" onClick={() => setMany(many + PART)}>Show more ({count - many} left)</button>
  const state = only === 'gaps' ? 'gaps' : only === 'done' ? 'done' : only === 'waiting' && !approver ? 'waiting' : 'todo'
  const listed = { todo: needed, gaps: noAnswer }[state] ?? work[state]
  const inboxList = entries => <InboxList entries={entries} label={label} mayApprove={approver} mayAdd={allowed('create')} canFix={Boolean(fixes)} busy={faqBusy}
    onFix={setOpen} onGap={setGap} onRight={correct} onFaq={changeFaq} onKeep={keep} onDismiss={dismiss} onEdit={faq => setEntry({ faq })} onPublish={idea => setEntry({ idea })} />
  const when = (ts, style) => new Date(ts * 1000).toLocaleString('en', style)
  const stateNow = ({ name, version }) => {
    const file = files?.find(entry => entry.name === name), shown = version ?? file?.inUse ?? file?.waiting
    return !file ? null : shown && shown === file.inUse ? 'In use' : shown && shown === file.waiting ? 'Waiting for approval' : 'Not in use'
  }
  const documentRows = rows => <DocList search={<label className="bb-search"><Search size={15} aria-hidden="true" /><input value={find} onChange={event => setFind(event.target.value)} placeholder="Search documents" aria-label="Search documents" /></label>} files={rows} bot={knowledge} open={docOpen} onOpen={setDocOpen} used={name => usedBy(name).length} busy={adding}
    may={{ approve: allowed('approve'), add: allowed('create'), remove: allowed('delete') }} onRead={openPaper} onApprove={askApprove} onUse={askUse} onAdd={(file, name) => upload(file, false, name)} onStop={canStop ? askStop : null} onDownload={download} onRemove={askRemove} />
  // Waiting ones first, as they need somebody.
  const ordered = [...shown].sort((a, b) => Boolean(b.waiting ?? b.status === 'pending') - Boolean(a.waiting ?? a.status === 'pending'))

  return <div className="bb-page bb-theme"><div className="bb-frame">
    <header className="bb-top">
      <div key={tab}><h2>{sees[0]}</h2><p>{sees[1]}</p></div>
      <div className="bb-top-actions">{uploadButton('Add document')}<button type="button" className="bb-btn main" onClick={openChat}><MessageCircle size={16} aria-hidden="true" />Test the bot</button></div>
    </header>
    <div className="bb-bar">
      <Tabs items={tabs} value={pick} onChange={go} />
      <div className="bb-meta">
        <div className="bb-status"><div className="bb-state" role="status">{!loading && <span className={`bb-live ${online ? '' : 'off'}`}><i aria-hidden="true" />{online ? 'Online' : 'Offline'}</span>}{clock && <time className="bb-when">{clock}</time>}</div>
        <button type="button" className="bb-round bb-tip" onClick={refresh} disabled={refreshing} aria-label="Refresh" data-tip={loading || online ? ['Refresh', clock].filter(Boolean).join('. ') : ['The bot is off. Turn it on in the Services App', clock].filter(Boolean).join('. ')}><RefreshArrow spin={refreshing} /></button><Guide days={insights?.retention_days ?? 90}>{insights && <StaffTests on={tests} change={countTests} staff={insights.staff} ratings={insights.reasons ? insights.feedback : null} />}</Guide></div>
      </div>
    </div>

    <div className={`bb-view${way ? ' moved' : ''}${pick === tab ? '' : ' out'}`} style={{ '--way': way }} ref={view} id="bb-view" role="tabpanel" aria-labelledby={`bb-tab-${tab}`} key={tab}>
      {!insights && tab !== 'documents' && (loading ? <div className="bb-board" role="status" aria-label="Loading">{['hero', 'line', 'days', 'quarter', 'quarter', 'quarter', 'quarter'].map((kind, index) => <i key={index} className={`bb-ghost ${kind}`} />)}</div> : <Card>{noData}</Card>)}


      {insights && tab === 'overview' && <div className="bb-board">
        <Card className="hero" over={dots > 1 ? `This week, one dot for every ${dots} questions` : 'This week, one dot for each question'} title="Questions from residents">
          <Ribbon online={online || loading} />
          <div className="bb-hero"><p className="bb-figure"><strong><Roll value={insights.total} /></strong></p>
            <dl><div><dt><Mark className="start" tip="Filled dots: the bot answered"><i className="bb-dot" aria-hidden="true" />Answered</Mark></dt><dd>{insights.outcomes.answered}</dd></div><div><dt><Mark className="start link" tip="Hollow dots: see the list" onClick={() => go('inbox', 'gaps')}><i className="bb-dot open" aria-hidden="true" />Not answered</Mark></dt><dd>{unanswered}</dd></div></dl></div>
          <Dots total={insights.outcomes.answered + unanswered} filled={insights.outcomes.answered} each={dots} onOpen={() => go('inbox', 'gaps')} />
          <p className="bb-sub">{!insights.total ? 'No questions yet this week' : <><b>{insights.today.total}</b> came in today. <Mark className="start" tip="Stripes: the hall is closed"><i className="bb-key" aria-hidden="true" /><b>{insights.after_hours}</b></Mark> came in while the hall was closed.</>}</p>
        </Card>
        <Card className="line" title="Busiest hour"><HourLine hours={insights.hours} open={insights.open_hours} /></Card>
        <Card className="days" title="Last 7 days"><DayBars daily={insights.daily} since={insights.since} /></Card>

        <Card className="quarter" title="Asked more this week">
          {rising.topics.length ? <Rising topics={rising.topics} disabled={sending} canAsk={topic => tried.good.includes(topicAsk(topic))} onAsk={(event, topic) => tryIt(event, topicAsk(topic))} />
              : rising.ready ? <Empty title="No topic went up">Residents asked about the same as last week.</Empty>
                : <Empty title="Still collecting">This needs two weeks of questions to compare.</Empty>}
        </Card>
        <Card className="quarter" title="Answers found this week">
          <Ring percent={insights.answered_rate} inner={helped}><strong>{helped == null ? '–' : `${helped}%`}</strong><span><i className="bb-inner-key" aria-hidden="true" />{change}</span><strong>{speed == null ? '–' : `${seconds(speed)} sec`}</strong><span>usual wait</span></Ring>
        </Card>
        <Card className="quarter" title="Most asked topics">
          {counts?.topics.some(item => item.count >= ENOUGH) ? <><ol className="bb-rows">{counts.topics.filter(item => item.count >= ENOUGH).slice(0, 4).map(item => <li key={item.topic}><button type="button" onClick={() => go('answers')}><span><strong>{item.topic}</strong></span><b>{item.count}</b></button></li>)}</ol>{counts.tests && <p className="bb-sub">Staff tests only so far.</p>}</>
          : topics.length ? <ol className="bb-topics">{topics.slice(0, 4).map((item, index) => { const missed = item.missed ?? 0; return <li key={item.topic}><span>{item.topic}</span><b>{missed > 0 && <Mark tip={`Hollow: ${missed} not answered`}><i className="bb-dot open" aria-hidden="true" />{missed}</Mark>}{item.count}</b><div><i style={{ width: `${100 * (item.count - missed) / topics[0].count}%`, animationDelay: `${300 + index * 80}ms` }} />{missed > 0 && <s style={{ width: `${100 * missed / topics[0].count}%` }} />}</div></li> })}</ol> : <Empty title="No questions yet">Topics will appear here once residents ask.</Empty>}
        </Card>
        <Card className="quarter" title="Waiting for you" actions={[['Open To fix', ArrowUpRight, () => go('inbox')]]}>
          {mine + away ? <><p className="bb-sub bb-clear"><b>{mine}</b> need you{away > 0 && <>, <b>{away}</b> waiting for the Captain</>}.{oldest > 0 && ` The oldest is from ${when(oldest / 1000, { month: 'short', day: 'numeric' })}.`}</p>
            <ol className="bb-rows bb-next">{needed.slice(0, 2).map(entry => <li key={entry.key}><button type="button" onClick={() => go('inbox')}><span><strong>{titleOf(entry)}</strong></span></button></li>)}</ol></>
            : <Empty title="Nothing needs you">Reported answers will appear in To fix.</Empty>}
        </Card>
      </div>}

      {insights && tab === 'inbox' && section(
        state === 'todo' ? 'To fix' : state === 'gaps' ? 'Questions with no answer' : state === 'waiting' ? 'Waiting for the Captain' : 'Done',
        filters([['all', 'To fix', mine], ...(approver ? [] : [['waiting', 'Waiting for the Captain', away]]), ['done', 'Done', work.done.length]]),
        <>{undo && <p className="bb-note bb-undo" role="status"><span>Marked as right.</span><button type="button" ref={undoButton} onClick={takeBack}>Undo</button></p>}
          {state === 'todo' && changes('Document changes', toDo, 'Approve a change, then ask the bot again and close it.')}
          {state === 'todo' ? groups.map(([title, note, entries]) => { const here = entries.filter(entry => listed.indexOf(entry) < many)
            return here.length > 0 && <div className="bb-step" key={title}><h4>{title} <b>{entries.length}</b></h4><p>{note}</p>{inboxList(here)}</div> })
            : inboxList(listed.slice(0, many))}
          {more(listed.length)}
          {!listed.length && !(state === 'todo' && updates?.some(toDo)) && <Empty title={{ todo: 'Nothing needs you', gaps: 'No open questions', waiting: 'Nothing is waiting', done: 'Nothing done yet' }[state]}>{{ todo: 'Answers that residents report will appear here.', gaps: 'Questions the bot could not answer will be listed here.', waiting: 'Answers you sent for approval will appear here.', done: 'What was finished will appear here.' }[state]}</Empty>}
          </>,
        <>{[checkError, faqError].filter(Boolean).map(text => <p key={text} className="bb-note bad" role="alert">{text}</p>)}
          {state !== 'gaps' && noAnswer.length > 0 && <Card title="Questions with no answer"><p className="bb-sub">The bot could not answer <b>{plural(noAnswer.length, 'question')}</b> in the last 14 days. Nothing is required, but they show what the documents miss.</p><button type="button" className="bb-btn small" onClick={() => go('inbox', 'gaps')}>See the list</button></Card>}
          <Card title="Documents to compare with"><div className="bb-papers">{files?.filter(file => file.status === 'approved').map(({ name }) => <button type="button" className="bb-btn small" key={name} title={name} onClick={event => openPaper(event, name)}><FileText size={15} aria-hidden="true" /><span>{name}</span></button>)}</div></Card></>)}

      {insights && tab === 'answers' && section(
        'Answers', false,
        <div className="bb-answers">
          <div className="bb-tools"><Segments items={[['all', 'Published', faqShown.length + corrected.length], ['hidden', 'Hidden', faqHidden.length]]} value={only === 'hidden' ? 'hidden' : 'all'} onChange={key => { setOnly(key); setMany(PART) }} /><label className="bb-search"><Search size={15} aria-hidden="true" /><input type="search" value={faqFind} onChange={event => setFaqFind(event.target.value)} placeholder="Search answers" aria-label="Search answers" /></label>{faqs && allowed('create') && <button type="button" className="bb-btn main small" onClick={() => setEntry({})}><Plus size={15} aria-hidden="true" />Add</button>}</div>
          {faqError && <p className="bb-note bad" role="alert">{faqError}</p>}
          {!faqs && <Empty title="The FAQ is not turned on yet">It needs a database update before questions can be added.</Empty>}
          {faqs && (only === 'hidden' || faqShown.length > 0 || !corrected.length) && <FaqList key={only} likes={likesOf} faqs={only === 'hidden' ? faqHidden : faqShown} all={faqs} files={files} find={faqFind} sorting={only !== 'hidden'} busy={faqBusy} mayApprove={allowed('approve')} reading={reading} setReading={setReading} tryOn={tryVersion} problem={problem} written={written} names={files?.filter(file => file.status === 'approved').map(file => file.name) ?? []} onEdit={(faq, back) => setEntry({ faq, back: back ? faq.id : null })} onAct={changeFaq} onTagalog={online && allowed('create') ? addTagalog : null}
            onRemove={faq => setConfirm({ title: 'Remove this question?', message: faq.problem === 'faq' ? 'It will be deleted, and the bot will answer from the documents again. This cannot be undone.' : 'It will leave the FAQ. The bot keeps using this answer, because it corrects a wrong one.', label: 'Remove', danger: true, run: () => changeFaq('remove', faq.id) })}
            empty={only === 'hidden' ? <Empty title="Nothing is hidden">Hidden questions stay here until you show or remove them.</Empty> : <Empty title="No questions yet">Add one, or publish a suggested one below.</Empty>} />}
          {only !== 'hidden' && corrected.length > 0 && <div className="bb-group"><h4>Corrected answers</h4><ul>{corrected.map(fix => isGapFix(fix)
            ? <FixRow key={fix.id} fix={{ ...fix, topic: label(fix.question, fix.topic) }} place={gapPlace} say={gapStep} mayApprove={allowed('approve')} onOpen={() => setGap({ fix })} />
            : <FixRow key={fix.id} fix={{ ...fix, topic: label(fix.question, fix.topic) }} mayApprove={allowed('approve')} onOpen={() => setOpen({ fix })} />)}</ul></div>}
          {only !== 'hidden' && optional.length > 0 && <details className="bb-optional"><summary>Suggested: {plural(optional.length, 'answer')} you could publish</summary>{inboxList(optional)}</details>}</div>,
        meant && <Card className="bb-asked" title="Asked most">
          {most.length ? <><p className="bb-sub">{counts.tests ? 'Staff tests only. ' : ''}Those without a good answer come first.</p>
            <ul className="bb-most">{most.map(row => { const liked = likesOf(...(row.all ?? [row.question])); return <li key={row.question}><div><p>{row.question}</p><small>{[row.topic, `asked ${row.count} times`, liked].filter(Boolean).join(' · ')}{row.rising && <b> · Rising</b>}</small></div><em className={`bb-tag ${MOST[row.status]?.[1] ?? 'plain'}`}>{MOST[row.status]?.[0]}</em></li> })}</ul></>
            : <p className="bb-sub">{counts ? `Not enough questions yet. A question shows after ${ENOUGH} asks.` : 'No questions from residents yet. Turn on Include staff tests to see yours.'}</p>}</Card>)}

      {tab === 'documents' && section(
        'Library', false,
        files?.length ? <>{documentRows(ordered)}{changes('Changes to documents', () => true, 'Every line changed on this page. The official files stay as they were uploaded.')}</>
          : loading && !files ? <i className="bb-ghost" />
          : files ? <Empty title="No documents yet">Please add the first document.</Empty>
            : <Empty title="The documents could not be loaded">{dataError || 'Please refresh this page.'}</Empty>,
        <>{job ? <div className="bb-job-place" ref={jobPlace}><JobCard job={job} onClose={() => setJob(null)}>{job.kind === 'add' && (job.state === 'failed'
            ? <>{job.file && <button type="button" className="bb-btn main small" onClick={() => upload(job.file, true, job.target, job.resume)}><RotateCcw size={15} aria-hidden="true" />Try again</button>}<label className="bb-btn small">Choose another file{picker}</label></>
            : waiting.some(file => file.name === job.name) && (allowed('approve') ? <button type="button" className="bb-btn main small" onClick={() => askApprove(job.name)}><Check size={15} aria-hidden="true" />Approve</button> : <p>The Captain or the Administrator can approve it.</p>))}</JobCard></div>
          : allowed('create') && <label className={`bb-drop${dropping ? ' over' : ''}`} onDragOver={event => { event.preventDefault(); setDropping(true) }} onDragLeave={() => setDropping(false)} onDrop={drop}><Plus size={20} aria-hidden="true" /><strong>Add a document</strong><span>Drop a file here, or select one. PDF, TXT or MD, up to 25 MB.</span>{picker}</label>}</>)}
    </div>

    {active && job && !notice && tab !== 'documents' && createPortal(<JobLine job={job} onOpen={() => go('documents')} onClose={() => setJob(null)} />, document.body)}
    {notice && createPortal(<JobLine job={notice} onOpen={notice.state === 'failed' ? () => { setNotice(null); go('inbox') } : null} onClose={() => setNotice(null)} />, document.body)}
    {createPortal(<div className={`bb-scrim${paperOpen || chatOpen ? ' open' : ''}`} aria-hidden="true" onClick={() => paperOpen ? closePaper() : closeChat()} />, document.body)}
    {createPortal(<Reader paper={paper} title={paper ? docTitle(paper.name) : ''} status={paper && stateNow(paper)} open={paperOpen} closeRef={paperClose} onClose={closePaper} onDownload={() => download(paper.name, paper.version)} />, document.body)}
    {createPortal(<aside className={`bb-chat bb-theme${chatOpen ? ' open' : ''}`} role="dialog" aria-label="Test the bot" inert={!chatOpen} onKeyDown={event => { if (event.key === 'Escape') closeChat() }}>
      <header>
        <div><h3>Test the bot</h3><p>{turns ? `${turns} of ${maxTurns} questions used` : 'Ask what a resident would ask'}</p></div>
        <button type="button" className="bb-round" onClick={newChat} disabled={sending || !messages.length} aria-label="New chat" title="New chat"><SquarePen size={16} /></button>
        <button type="button" className="bb-round" onClick={closeChat} aria-label="Close" title="Close"><X size={18} /></button>
      </header>
      <div ref={box} className="bb-thread" aria-live="polite">
        {!messages.length && <div className="bb-welcome">
          <TestsSwitch on={tests} change={countTests} />
          <h4>What would a resident ask?</h4>
          <p>Answers come only from approved documents, and each one shows its source.</p>
          {!loading && !online && <p className="bb-note warn" role="status">{OFF}</p>}
          {files && !files.length && <p className="bb-note warn" role="status">The library is empty. Please add a document first.</p>}
          {!!files?.length && <div className="bb-starters">{starters.map(item => <button type="button" key={item.question} disabled={sending || full} onClick={() => ask(item.question)}>{item.question}<small>{askedNote(item)}</small></button>)}
            {online && approved > 0 && !starters.length && !tried.ready && <p className="bb-finding" role="status">Finding questions your documents can answer</p>}</div>}
        </div>}
        {messages.map((message, index) => message.role === 'user'
          ? <article className="bb-me" key={index}><p>{message.text}</p></article>
          : <article className="bb-bot" key={index}>{message.text ? <>
            <Reply text={message.text} />
            {(!sending || index !== messages.length - 1) && <div className="bb-actions">
              <button type="button" onClick={() => copy(message.text, index)}>{copied === index ? <Check size={14} /> : <Copy size={14} />}{copied === index ? 'Copied' : 'Copy'}</button>
              {index === messages.length - 1 && <button type="button" onClick={retry}><RotateCcw size={14} />Ask again</button>}
              {message.id && <span>
                <button type="button" className="bb-like" aria-label="This answer helped" title="Helpful" disabled={message.saving || message.sent} aria-pressed={message.rated === 'up'} onClick={() => like(message.id)}><ThumbsUp size={15} /></button>
                <button type="button" aria-label="This answer did not help" title="Not helpful" disabled={message.saving} aria-pressed={message.rated === 'down' || Boolean(message.form)} onClick={() => { if (message.sent) return; unlike(message.id); mark(message.id, { form: !message.form, problem: '' }) }}><ThumbsDown size={15} /></button>
              </span>}
            </div>}
            {message.form && <div className="bb-report" role="group" aria-labelledby={`report-${message.id}`}>
              <p id={`report-${message.id}`}><b>What was wrong?</b><small>Optional. Pick one.</small></p>
              {insights?.reasons && <div className="bb-why">{Object.entries(REASONS).map(([key, name]) => <button type="button" key={key} aria-pressed={message.why === key} disabled={message.saving} onClick={() => mark(message.id, { why: message.why === key ? undefined : key })}><i aria-hidden="true">{message.why === key && <Check size={11} strokeWidth={3} />}</i>{name}</button>)}</div>}
              <div className="bb-report-end"><button type="button" className="bb-quiet" disabled={message.saving} onClick={() => mark(message.id, { form: false, why: undefined })}>Cancel</button><button type="button" className="bb-btn main small" disabled={message.saving} onClick={() => report(message.id, message.why)}>{message.saving ? 'Sending' : 'Send report'}</button></div></div>}
            {message.sent && (() => { const now = progress(message.id, messages[index - 1]?.text)
              return <div className="bb-report done" role="status"><p><Check size={14} aria-hidden="true" /><b>Report sent{message.why ? `: ${REASONS[message.why]}` : ''}.</b> {now.text}</p>
                {(now.item || now.fix) && fixes && <div className="bb-report-end"><button type="button" className="bb-btn small" disabled={message.saving} onClick={() => mark(message.id, { sent: false, form: true })}>Change reason</button>
                  {now.item && <button type="button" className="bb-btn small" disabled={message.saving} onClick={() => withdraw(message.id)}>Take it back</button>}
                  <button type="button" className="bb-btn main small" onClick={() => setOpen(now.fix ? { fix: now.fix } : { item: now.item })}>Open and fix</button></div>}</div> })()}
            {message.rated === 'up' && !message.form && <p className="bb-report-thanks" role="status"><Check size={13} aria-hidden="true" />Thank you. Noted as helpful.{message.liking && <button type="button" className="bb-quiet" onClick={() => unlike(message.id)}>Undo</button>}</p>}
            {message.problem && <p className="bb-note bad" role="alert">{message.problem}</p>}
            {message.next?.length > 0 && index === messages.length - 1 && !full && <div className="bb-starters bb-next"><p>You can also ask</p>{message.next.map(question => <button type="button" key={question} disabled={sending} onClick={() => ask(question)}>{question}</button>)}</div>}
          </> : <div className="bb-thinking" role="status">Searching the documents</div>}</article>)}
        {error && <div className="bb-note bad" role="alert"><p>{error}</p><button type="button" onClick={refresh}>Retry</button></div>}
      </div>
      <p className="bb-counted" role="status">{tests ? 'These tests are counted in analytics.' : 'These tests are not counted in analytics.'}</p>
      <form className="bb-composer" onSubmit={submit}>
        <div className="bb-field">
          <textarea ref={field} aria-label="Question for Barangay Bot" placeholder={full ? 'Please start a new chat.' : 'Type a question'} value={input} disabled={full} onChange={event => setInput(event.target.value)} maxLength={2000} rows={1} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) submit(event) }} />
          <button aria-label="Send question" disabled={sending || full || !input.trim()}><ArrowUp size={18} /></button>
        </div>
        <p>The bot can make mistakes. Please confirm official details with the barangay hall.</p>
      </form>
    </aside>, document.body)}

    {entry && createPortal(<FaqWindow key={entry.faq?.id ?? entry.again ?? entry.idea?.id ?? 'new'} {...entry} written={written} similarMeaning={similarMeaning} faqs={faqs ?? []} topics={[...Object.keys(ABOUT), 'Other']} names={files?.filter(file => file.status === 'approved').map(file => file.name) ?? []} mayApprove={allowed('approve')} drafts={drafts} ask={askOnce} onStart={draft => setEntry({ idea: { q: draft.question, answer: draft.answer, doc: draft.doc, topic: draft.topic }, again: Date.now() })} check={afterFix} onChanged={loadData} onClose={() => { setEntry(null); if (entry.back) setReading(entry.back) }} onView={question => { setEntry(null); setTab('answers'); setOnly('all'); setReading(question) }} onAnother={allowed('create') ? () => setEntry({ again: Date.now() }) : null} />, document.body)}
    {gap && createPortal(<GapWindow key={gap.fix?.id ?? gap.item.id} {...gap} onKept={textKept} library={files} tryOn={tryVersion} use={useVersion} onNewVersion={allowed('create') ? (name, picked) => { const at = gap; setGap(null); upload(picked, true, name, { ...at, gap: true, doc: name }) } : null} onAddDocument={allowed('create') ? picked => { setGap(null); upload(picked) } : null} mayApprove={allowed('approve')} mayAdd={allowed('create')} written={written} similarMeaning={similarMeaning} onOpenAnswer={openAnswer} onLine={startLine} onRight={insights?.reasons ? correct : null} names={files?.filter(file => file.status === 'approved').map(file => file.name) ?? []} check={afterFix} ask={askOnce} onChanged={loadData} onClose={() => setGap(null)}
      onNext={nextGaps.length ? () => setGap({ item: nextGaps[0] }) : null} left={nextGaps.length} onDocuments={() => { setGap(null); go('documents') }} />, document.body)}
    {lineFix && createPortal(<UpdateWindow key={lineFix.question} {...lineFix} call={call} mayApprove={allowed('approve')} onSent={list => { changed.current++; setUpdates(list) }} onStep={updateStep} onAway={follow} onDone={closeUpdates} onKept={textKept} ask={tryVersion} onClose={() => setLineFix(null)}
      onBack={() => { const { from } = lineFix; setLineFix(null); setOpen(from.open); setGap(from.gap) }} onNext={nextOne ? () => { setLineFix(null); setOpen({ item: nextOne }) } : null} left={toFix.length}
      onFile={allowed('create') ? (name, picked) => { const { from } = lineFix; setLineFix(null); upload(picked, true, name, { ...(from.gap ? { ...from.gap, gap: true } : from.open), doc: name }) } : null}
      reader={name => { const file = files?.find(entry => entry.name === name), shown = file && { name, version: file.inUse }; return { title: docTitle(name), status: shown && stateNow(shown), version: file?.versioned ? file.inUse : undefined, onDownload: () => download(name, file?.inUse) } }} />, document.body)}
    {open && createPortal(<FixWindow key={open.fix?.id ?? open.item.id} {...open} written={written} similarMeaning={similarMeaning} onOpenAnswer={openAnswer} onLine={startLine} onAddDocument={allowed('create') ? picked => { setOpen(null); setChatOpen(false); upload(picked) } : null} library={files} ask={tryVersion} use={useVersion} mayApprove={allowed('approve')} names={files?.filter(file => file.status === 'approved').map(file => file.name) ?? []} check={afterFix} onKept={textKept} onChanged={loadData} onRight={correct} onClose={() => setOpen(null)}
      onNext={nextOne ? () => setOpen({ item: nextOne }) : null} left={toFix.length} onDocuments={() => { setOpen(null); setChatOpen(false); go('documents') }} onNewVersion={allowed('create') ? (name, picked) => { const at = open; setOpen(null); setChatOpen(false); upload(picked, true, name, { ...at, doc: name }) } : null} />, document.body)}
    <ConfirmDialog open={Boolean(confirm)} onClose={() => setConfirm(null)} onConfirm={() => { confirm.run() }} title={confirm?.title} message={confirm?.message} confirmLabel={confirm?.label} cancelLabel="Cancel" danger={confirm?.danger} />
  </div></div>
}
