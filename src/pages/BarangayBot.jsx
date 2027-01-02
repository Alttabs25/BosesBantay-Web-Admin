import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, ArrowUpRight, Check, ChevronLeft, ChevronRight, Copy, MessageCircle, Plus, RotateCcw, Search, SquarePen, ThumbsDown, ThumbsUp, X } from 'lucide-react'
import ConfirmDialog from '../components/ConfirmDialog'
import { can } from '../config/permissions'
import { useAuth } from '../context/AuthContext'
import Reader from './BarangayBotReader'
import { titleOf as docTitle } from './BarangayBotDocs'
import { Rank, ranked, TopArea, TOP } from './BarangayBotRank'
import { readRank, saveRank } from '../lib/barangayRank'
import { markRight, saveReason, REASONS, rateAnswer, readDocument, readDocuments, readFixes, readInsights, saveFix, isAnswer, isGapFix, openGaps, sameQuestion } from '../lib/barangayBotData'
import { periodName, periodStats } from '../lib/barangayPeriod'
import { documentsOf, documentState, readFaqs, saveFaq } from '../lib/barangayFaq'
import { inbox } from '../lib/barangayInbox'
import { checkAnswer, writtenAnswers } from '../lib/answerRules'
import { Changes, UpdateWindow } from './BarangayBotUpdate'
import { DocList } from './BarangayBotDocs'
import { supabase } from '../lib/supabaseClient'
import { FaqWindow } from './BarangayBotFaq'
import InboxList, { docsOf, titleOf } from './BarangayBotInbox'
import { FixWindow } from './BarangayBotFixes'
import { JobCard, JobLine } from './BarangayBotJob'
import { GapWindow } from './BarangayBotGaps'
import { HourLine, Card, Fold, FoundRing, Bars, Dots, Empty, Guide, Mark, Reply, Ribbon, Roll, Tabs, calm, plural, seconds } from './BarangayBotParts'
import '@fontsource-variable/geist'
import './BarangayBot.css'

// The numbers and the list of documents come from the database, so they show even when the bot is off.
// Test questions and document changes go to the Barangay Bot service (bot-v2 in the app repository, port 8765)
// through the Web Admin's local-only proxy. The Services App runs it on this computer.
const base = '/api/barangay-bot'
const TRIAL = '/api/barangay-bot-test' // the test copy of the bot, which only "Test the bot" uses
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
  const [rank, setRank] = useState({ names: [], saved: true, ready: false, note: '' }) // the top three documents
  const [find, setFind] = useState('')
  const [copied, setCopied] = useState(-1)
  const [insights, setInsights] = useState(null)
  const [tab, setTab] = useState('overview') // the section on screen
  const [about, setAbout] = useState('') // the Reports list narrowed to one document
  const [way, setWay] = useState(0) // 1 when moving to a tab on the right, -1 to the left, 0 before the first switch
  const view = useRef(null)
  const [refreshing, setRefreshing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [period, setPeriod] = useState({ span: 'week', back: 0 }) // what every card on Overview counts
  const [online, setOnline] = useState(false) // the bot answers
  const [dataError, setDataError] = useState('')
  const [updated, setUpdated] = useState(null)
  const [confirm, setConfirm] = useState(null)
  const [chatOpen, setChatOpen] = useState(false)
  const [tried, setTried] = useState({ questions: [], good: [], ready: false }) // questions the bot already answered from the documents as they are now
  const [starters, setStarters] = useState([]) // chosen when the chat opens, so they never move under the pointer
  const [trial, setTrial] = useState(null) // the first question buttons of the test copy. null: it is not running, so the chat asks the live bot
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
  const [published, setFaqs] = useState(null) // answers staff published before. null: not read yet
  const [usesPublished, setUsesPublished] = useState(true) // false: this bot answers from the documents only, so they are kept but not used
  const faqs = useMemo(() => published?.filter(faq => usesPublished || faq.problem !== 'faq') ?? null, [published, usesPublished])
  const [meant, setMeant] = useState(null) // what residents ask, grouped by meaning by the bot
  useEffect(() => {
    if (!online) return
    let here = true
    call(`/api/topics${tests ? '?tests=true' : ''}`).then(response => response.json()).then(found => here && Array.isArray(found.topics) && setMeant(found), () => {}) // an older bot has no groups
    return () => { here = false }
  }, [online, tests])
  // The topic of a question as the bot grouped it. Without the bot, the topic saved with the question stays.
  const plainly = text => (text ?? '').toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim()
  const topicNames = new Map((meant?.topics ?? []).filter(item => item.doc).flatMap(item => item.questions.flatMap(row => (row.all ?? [row.question, ...row.also]).map(text => [plainly(text), item.topic]))))
  const label = (question, topic) => topicNames.get(plainly(question)) ?? topic
  const [entry, setEntry] = useState(null) // the published answer being changed: { faq }
  const [faqBusy, setFaqBusy] = useState(false)
  const [faqError, setFaqError] = useState('')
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

  async function call(path, options = {}, root = base) {
    // The service checks the role of the signed-in officer on every request.
    const { data } = await supabase.auth.getSession()
    // status: what the service said. lost: there was no reply, so the step may have been done.
    const problem = (text, more) => Object.assign(new Error(text), more)
    let response
    try { response = await fetch(root + path, { ...options, headers: { ...options.headers, Authorization: `Bearer ${data.session?.access_token || ''}` } }) }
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
    if (faq) { setEntry({ faq }); return }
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
  useEffect(() => {
    if (tab !== 'documents') return
    readRank().then(names => setRank(now => names ? { names, saved: true, ready: true, note: '' } : { ...now, saved: false, ready: true }), failure => setRank(now => ({ ...now, ready: false, note: failure.message })))
  }, [tab])
  // Is the bot on? A site without the local proxy answers with a page instead, which also means no.
  async function loadBot() {
    try { const { max_turns, stop, published: uses } = await (await fetch(base + '/api/config', { signal: AbortSignal.timeout(5000) })).json(); setMaxTurns(max_turns); setCanStop(Boolean(stop)); setUsesPublished(uses !== false); setOnline(true); setError(previous => previous === OFF ? '' : previous) }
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
    if (step === 'approve' || step === 'checked') {
      const why = await refusal(values[0])
      if (why) { setFaqError([why.text, ...why.lines].join(' ')); return }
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
    paperFrom.current = event.currentTarget; setPaperOpen(true)
    setTimeout(() => paperClose.current?.focus(), 50)
    loadPaper(name, version)
  }
  async function loadPaper(name, version) {
    setPaper({ name, version })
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
  const sought = useDeferredValue(find) // typing stays quick while the list catches up
  const shown = files?.filter(file => file.name.toLowerCase().includes(sought.trim().toLowerCase())) ?? []

  async function copy(text, index) { try { await navigator.clipboard.writeText(text); setCopied(index); setTimeout(() => setCopied(-1), 1500) } catch { /* clipboard blocked */ } }
  // Nothing is suggested before the bot has answered it from the approved documents. After a document changes, the bot tries the questions again.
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
  // While the chat waits for its first question, new ones are added at the end, and one that lost its document goes away.
  const known = examples.map(item => item.question).join('\n')
  useEffect(() => { setStarters(previous => { const kept = previous.filter(item => tried.good.includes(item.question) || tried.questions.includes(item.question)); return [...kept, ...examples.filter(item => !kept.some(other => other.question === item.question))].slice(0, 4) }) }, [known]) // eslint-disable-line react-hooks/exhaustive-deps
  /** Questions to ask next, which the same documents can answer. They come after the answer. An older bot does not have them, so nothing shows. */
  async function suggestNext(id) {
    try {
      const next = await (await call('/api/next', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }, trial ? TRIAL : base)).json()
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
    if (waiting) return { text: 'It is waiting in Reports.', item: waiting }
    if (insights?.missed_rows?.some(row => row.id === id)) return { text: 'It is in Reports, under "No answer".' }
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
      const response = await call('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, history }) }, trial ? TRIAL : base)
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

  function go(next, show = 'all', doc = '') {
    setAbout(doc)
    const order = tabs.map(([key]) => key)
    setOnly(show); setMany(PART)
    setTab(next); setWay(Math.sign(order.indexOf(next) - order.indexOf(tab)) || 1)
  }
  // On a phone the tabs stay in reach while scrolling, so a new section must start from its top.
  useEffect(() => { if (way && view.current.getBoundingClientRect().top < 76) view.current.scrollIntoView({ block: 'start' }) }, [tab, way])
  function openChat(event) { opener.current = event.currentTarget; setStarters(examples); setChatOpen(true) }
  // Looked for each time the chat opens, as the test copy may have been started or stopped since.
  useEffect(() => {
    if (!chatOpen) return
    let here = true
    call('/api/buttons', { signal: AbortSignal.timeout(8000) }, TRIAL).then(response => response.json()).then(found => here && setTrial(Array.isArray(found) ? found : null), () => here && setTrial(null))
    return () => { here = false }
  }, [chatOpen]) // eslint-disable-line react-hooks/exhaustive-deps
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
      try { if ((await askOnce(item.q)).answered) now++ } catch { if (mine === checking.current) finish('Document approved', 'The bot could not be asked the unanswered questions again. Please try them under "No answer" in Reports.'); return }
    }
    if (mine === checking.current) finish('Document approved', `The bot now answers ${now} of ${plural(list.length, 'question')} that had no answer. Open "No answer" in Reports to check and approve them.`)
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
  // A question whose text was not kept cannot be asked again or answered, so it is only counted.
  const missing = useMemo(() => openGaps(insights?.missed_rows ?? [], fixes).filter(item => item.q && !item.ids.some(id => checked.includes(id))), [insights, fixes, checked])
  const cleared = (insights?.answered_since ?? []).filter(item => !gapFixes.some(fix => sameQuestion(fix.question, item.q)))
  const nextGaps = missing.filter(item => item.q && item.id !== gap?.item?.id && !sameQuestion(item.q, gap?.item?.q ?? gap?.fix?.question))
  const faqShown = faqs?.filter(faq => faq.approved && !faq.faq_hidden) ?? []
  const work = inbox({ checks, missing, fixes: fixes ?? [], cleared, faqs: faqs ?? [], files }, isGapFix)
  // The work, by what this officer has to do.
  const approver = allowed('approve')
  const noAnswer = work.todo.filter(entry => entry.type === 'gap') // only counted, unless somebody reported it
  const reported = work.todo.filter(entry => entry.type === 'check' || (entry.type === 'gap' && entry.item.reported))
  const byResident = entry => entry.type === 'check' ? !entry.item.test : entry.item.reportedByResident
  const started = work.todo.filter(entry => !noAnswer.includes(entry) && !reported.includes(entry))
  // One list, in the order to work through it: what residents reported, staff tests, what waits for this officer, then what was started.
  const needed = [...reported.filter(byResident), ...reported.filter(entry => !byResident(entry)), ...(approver ? work.waiting : []), ...started]
  const mine = needed.length, away = approver ? 0 : work.waiting.length
  const dated = needed.map(entry => entry.at).filter(Boolean), oldest = dated.length ? Math.min(...dated) : 0 // a draft has no date
  const tabs = [
    ['inbox', 'Reports', mine],
    ['documents', 'Documents', waiting.length],
    ['overview', 'Overview'],
  ]
  // The answers residents get that rest on one document. They stop being used when it is changed or removed.
  const usedBy = name => [...faqShown, ...(fixes ?? []).filter(fix => fix.approved && fix.answer && fix.status !== 'right' && !faqs?.some(faq => faq.id === fix.id))].filter(row => documentsOf(row).includes(name))
  const warning = name => { const used = usedBy(name); return used.length ? ` ${plural(used.length, 'answer')} from staff ${used.length === 1 ? 'uses' : 'use'} this document: ${used.slice(0, 3).map(row => `"${row.question}"`).join(', ')}${used.length > 3 ? ' and others' : ''}. ${used.length === 1 ? 'It stops' : 'They stop'} being used until checked in Reports.` : '' }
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
  const tryAgain = <><br /><button type="button" className="bb-retry" onClick={refresh} disabled={refreshing}>Try again</button></>
  const noData = <Empty title={tab === 'inbox' ? 'The reports could not be loaded' : 'The numbers could not be loaded'}>{dataError || 'Please refresh this page.'}{tryAgain}</Empty>
  const ghosts = <div className="bb-ghosts" role="status" aria-label="Loading"><i className="bb-ghost" /><i className="bb-ghost" /><i className="bb-ghost" /></div>

  const sees = { inbox: ['Reports', 'Answers that were disliked or need a fix, and questions with no answer.'],
    documents: ['Documents', 'The bot answers only from approved documents.'],
    overview: ['Overview', 'What residents asked, and what still needs work.'] }[tab]

  // The work sections have the same shape: the list to work through, and what helps with it on the side.
  const section = (title, tools, list, aside) => {
    const main = <Card className="bb-list main"><div className="bb-list-head"><h3>{title}</h3>{tools}</div><div className="bb-scroll">{list}</div></Card>
    return <div className={`bb-board work${aside ? '' : ' single'}`}>{main}{aside && <aside>{aside}</aside>}</div>
  }
  const filters = (items) => <div className="bb-filter" role="group" aria-label="Show">{items.map(([key, label, count]) => <button type="button" key={key} aria-pressed={only === key} onClick={() => { setOnly(key); setMany(PART) }}>{label} <b>{count}</b></button>)}</div>
  const toFix = checks.filter(item => item.q && item.id !== open?.item?.id && item.q.toLowerCase() !== (open?.item?.q ?? open?.fix?.question ?? lineFix?.question ?? '').toLowerCase()), nextOne = toFix[0]
  const more = count => count > many && <button type="button" className="bb-btn small bb-more" onClick={() => setMany(many + PART)}>Show more ({count - many} left)</button>
  const state = only === 'gaps' ? 'gaps' : only === 'done' ? 'done' : only === 'waiting' && !approver ? 'waiting' : 'todo'
  const inState = { todo: needed, gaps: noAnswer }[state] ?? work[state]
  const listed = about ? inState.filter(entry => docsOf(entry).includes(about)) : inState
  const addDocument = uploadButton('Upload a document', 'bb-btn small')
  // A row on Overview opens that very item, not only the list.
  const openEntry = entry => { go('inbox'); if (entry.type === 'fix') (entry.gap ? setGap : setOpen)({ fix: entry.fix }) }
  const inboxList = entries => <InboxList entries={entries} label={label} mayApprove={approver} canFix={Boolean(fixes)} busy={faqBusy}
    onFix={setOpen} onGap={setGap} onRight={correct} onFaq={changeFaq} onKeep={keep} onEdit={faq => setEntry({ faq })} onRead={openPaper} addDocument={addDocument} />
  // Overview cards. The same question is one row, with how many times it came in.
  const once = entries => [...entries.reduce((rows, entry) => { const name = titleOf(entry), key = name.trim().toLowerCase(), row = rows.get(key)
    if (row) row.times += entry.count ?? 1; else rows.set(key, { entry, name, times: entry.count ?? 1 })
    return rows }, new Map()).values()]
  const why = ({ type, gap, item }) => type === 'check' ? ['bad', 'Disliked answer'] : type === 'gap' ? ['bad', 'No answer'] : type === 'draft' ? ['warn', 'Waiting for approval']
    : type === 'old' || type === 'stale' ? ['warn', 'Its document changed'] : gap ? ['', 'No answer, started'] : item?.a ? ['bad', 'Disliked answer'] : ['', 'Started, not finished']
  const pressRow = entry => { openEntry(entry); if (entry.type === 'gap') setGap({ item: entry.item }); else if (entry.type === 'check' && entry.item.q && fixes) setOpen({ item: entry.item }) }
  const rows = list => <ol className="bb-rows bb-next">{list.map(([key, name, tone, note, run]) => <li key={key}><button type="button" title={name} onClick={run}><span><strong>{name}</strong><em className={tone}>{note}</em></span></button></li>)}</ol>
  const toDoRows = once(needed).slice(0, waiting.length ? 1 : 2).map(({ entry, name, times }) => [entry.key, name, why(entry)[0], `${why(entry)[1]}${times > 1 ? `, ${times} times` : ''}`, () => pressRow(entry)])
  if (waiting.length) toDoRows.push(['documents', plural(waiting.length, 'document') + ' to approve', 'warn', docTitle(waiting[0].name), () => go('documents')])
  const { span, back } = period
  const stats = useMemo(() => insights && periodStats(insights.log ?? [], { span, back, since: insights.since, kept: insights.retention_days, open: insights.open_hours }), [insights, span, back])
  const inPeriod = entry => entry.at >= stats.from && entry.at < stats.to
  const thisOne = { day: 'today', week: 'this week', month: 'this month' }[span], inName = back ? `${span === 'day' ? 'on' : 'in'} that ${span}` : thisOne
  const lastOne = { day: back ? 'the day before' : 'yesterday by this time', week: back ? 'the week before' : 'last week by now', month: back ? 'the month before' : 'last month by now' }[span]
  const change = (now, before) => now === before ? `Same as ${lastOne}` : `${Math.abs(now - before)} ${now > before ? 'more' : 'fewer'} than ${lastOne}`
  const dots = Math.max(1, Math.ceil((stats?.total ?? 0) / 160)) // questions for each dot, so a busy week still fits
  const periodPick = <div className="bb-period" role="group" aria-label="Period">
    <div className="bb-filter bb-span"><i aria-hidden="true" style={{ transform: `translateX(${['day', 'week', 'month'].indexOf(span) * 32}px)` }} />{[['day', 'D', 'Day'], ['week', 'W', 'Week'], ['month', 'M', 'Month']].map(([key, letter, name]) => <button type="button" key={key} aria-label={name} title={name} aria-pressed={span === key} onClick={() => setPeriod({ span: key, back: 0 })}>{letter}</button>)}</div>
    <button type="button" className="bb-step" aria-label={`Earlier ${span}`} disabled={!stats?.canBack} onClick={() => setPeriod({ span, back: back + 1 })}><ChevronLeft size={16} aria-hidden="true" /></button>
    <span aria-live="polite"><em key={`${span}${back}`}>{periodName(span, back)}</em></span>
    <button type="button" className="bb-step" aria-label={`Later ${span}`} disabled={!back} onClick={() => setPeriod({ span, back: back - 1 })}><ChevronRight size={16} aria-hidden="true" /></button>
  </div>
  const unansweredRows = stats ? once(noAnswer.filter(inPeriod)) : []
  const fixed = stats ? work.done.filter(inPeriod).length : 0
  const when = (ts, style) => new Date(ts * 1000).toLocaleString('en', style)
  const stateNow = ({ name, version }) => {
    const file = files?.find(entry => entry.name === name), shown = version ?? file?.inUse ?? file?.waiting
    return !file ? null : shown && shown === file.inUse ? 'In use' : shown && shown === file.waiting ? 'Waiting for approval' : 'Not in use'
  }
  const ranks = rank.names.filter(name => files?.some(file => file.name === name))
  const mayRank = allowed('approve') && rank.ready
  // Shown at once. If the database refuses, the old order comes back and says why.
  const keepRank = (names, note) => {
    setRank(now => ({ ...now, names, note: note || (now.saved ? 'Saving' : '') }))
    if (rank.saved) saveRank(names).then(() => setRank(now => ({ ...now, note: note ? `Saved. ${note}` : 'Saved' })), failure => setRank(now => ({ ...now, names: rank.names, note: failure.message })))
  }
  const placeRank = (name, place) => {
    if (!files.some(file => file.name === name && (file.inUse || ranks.includes(name)))) return
    const next = ranked(ranks, name, place)
    if (next.names.join('\n') !== ranks.join('\n')) keepRank(next.names, next.out ? `${docTitle(next.out)} left the top three.` : '')
  }
  const unrank = name => keepRank(ranks.filter(item => item !== name), '')
  const documentRows = rows => <DocList rank={{ names: ranks, may: mayRank, add: name => ranks.length < TOP ? placeRank(name, ranks.length) : setRank(now => ({ ...now, note: 'All three places are taken. Take one off first.' })), remove: unrank }} search={<label className="bb-search"><Search size={15} aria-hidden="true" /><input value={find} onChange={event => setFind(event.target.value)} placeholder="Search documents" aria-label="Search documents" /></label>} files={rows} bot={knowledge} open={docOpen} onOpen={setDocOpen} used={name => usedBy(name).length} busy={adding}
    may={{ approve: allowed('approve'), add: allowed('create'), remove: allowed('delete') }} reports={name => needed.filter(entry => docsOf(entry).includes(name)).length} onReports={name => go('inbox', 'all', name)}
    changes={name => (updates ?? []).filter(update => update.data.name === name)} change={{ mayApprove: allowed('approve'), ask: tryVersion, onStep: updateStep }} onRead={openPaper} onApprove={askApprove} onUse={askUse} onAdd={(file, name) => upload(file, false, name)} onStop={canStop ? askStop : null} onDownload={download} onRemove={askRemove} />
  // Waiting ones first, as they need somebody.
  const ordered = [...shown].sort((a, b) => Boolean(b.waiting ?? b.status === 'pending') - Boolean(a.waiting ?? a.status === 'pending'))

  return <div className="bb-page bb-theme"><div className="bb-frame">
    <header className="bb-top">
      <div key={tab}><h2>{sees[0]}</h2><p>{sees[1]}</p></div>
      <div className="bb-top-actions">{uploadButton('Add document')}<button type="button" className="bb-btn main" onClick={openChat}><MessageCircle size={16} aria-hidden="true" />Test the bot</button></div>
    </header>
    <div className="bb-bar">
      <Tabs items={tabs} value={tab} onChange={go} />
      <div className="bb-meta">
        {insights && <Fold open={tab === 'overview'}>{periodPick}</Fold>}
        <div className="bb-status"><div className="bb-state" role="status">{!loading && <span className={`bb-live ${online ? '' : 'off'}`}><i aria-hidden="true" />{online ? 'Online' : 'Offline'}</span>}{clock && <time className="bb-when">{clock}</time>}</div>
        <button type="button" className="bb-round bb-tip" onClick={refresh} disabled={refreshing} aria-label="Refresh" data-tip={loading || online ? ['Refresh', clock].filter(Boolean).join('. ') : ['The bot is off. Turn it on in the Services App', clock].filter(Boolean).join('. ')}><RefreshArrow spin={refreshing} /></button><Guide page={tab} days={insights?.retention_days ?? 90}>{insights && <StaffTests on={tests} change={countTests} staff={insights.staff} ratings={insights.reasons ? insights.feedback : null} />}</Guide></div>
      </div>
    </div>

    <div className={`bb-view${way ? ' moved' : ''}`} style={{ '--way': way }} ref={view} id="bb-view" role="tabpanel" aria-labelledby={`bb-tab-${tab}`} key={tab}>
      {!insights && tab !== 'documents' && (loading ? tab === 'inbox' ? <Card>{ghosts}</Card> : <div className="bb-board" role="status" aria-label="Loading">{['hero', 'line', 'days', 'quarter', 'quarter', 'quarter', 'quarter'].map((kind, index) => <i key={index} className={`bb-ghost ${kind}`} />)}</div> : <Card>{noData}</Card>)}


      {insights && tab === 'overview' && <div className="bb-board">
        <Card className="hero" over={`One dot for ${dots > 1 ? `every ${dots} questions` : 'each question'}`} title="Questions from residents">
          <Ribbon online={online || loading} />
          <div className="bb-hero"><p className="bb-figure"><strong><Roll value={stats.total} /></strong></p>
            <dl><div><dt><Mark className="start" tip="Filled dots: the bot answered"><i className="bb-dot" aria-hidden="true" />Answered</Mark></dt><dd>{stats.answered}</dd></div><div><dt><Mark className="start link" tip="Hollow dots: see the list" onClick={() => go('inbox', 'gaps')}><i className="bb-dot open" aria-hidden="true" />Not answered</Mark></dt><dd>{stats.unanswered}</dd></div></dl></div>
          <Dots key={`${span}${back}`} total={stats.answered + stats.unanswered} filled={stats.answered} each={dots} onOpen={() => go('inbox', 'gaps')} />
          <p className="bb-sub">{!stats.total ? `No questions ${back ? inName : `yet ${thisOne}`}` : <>{stats.previous && <><b>{change(stats.total, stats.previous.total)}</b>. </>}<Mark className="start" tip="Stripes: the hall is closed"><i className="bb-key" aria-hidden="true" /><b>{stats.after_hours}</b></Mark> came in while the hall was closed.</>}</p>
        </Card>
        <Card className="line" title="Answers found">
          <p className="bb-sub">{stats.rate == null ? `No questions ${inName}` : stats.previous?.rate == null ? plural(stats.answered + stats.unanswered, 'question') : stats.rate === stats.previous.rate ? `Same as ${lastOne}` : <><b>{stats.rate > stats.previous.rate ? 'Up' : 'Down'} {Math.abs(stats.rate - stats.previous.rate)} points</b> from {lastOne}</>}</p>
          <div className="bb-found">
            <FoundRing found={stats.rate} />
            <dl className="bb-split"><div><dd>{stats.answered}</dd><dt><i className="yes" aria-hidden="true" />Found</dt></div><div><dd>{stats.unanswered}</dd><dt><i className="no" aria-hidden="true" />Not found</dt></div></dl>
          </div>
          <dl className="bb-foot"><div><dt>Disliked</dt><dd>{stats.disliked}{stats.previous && <small>{stats.previous.disliked} before</small>}</dd></div><div><dt>Usual wait</dt><dd>{stats.wait == null ? '–' : `${seconds(stats.wait)} sec`}</dd></div></dl>
        </Card>
        <Card className="days" title={span === 'month' ? 'Week by week' : 'Day by day'}><Bars key={`${span}${back}`} bars={stats.bars} /></Card>

        <Card className="quarter" title="Most asked topics">
          {stats.topics.some(item => item.topic !== 'Other') ? <ol className="bb-topasks">{stats.topics.filter(item => item.topic !== 'Other').slice(0, 4).map(({ topic, count }) => <li key={topic}><span title={topic}>{topic}</span><b>{count}</b></li>)}</ol>
            : <Empty title="No questions">Nothing was asked {inName}.</Empty>}
        </Card>
        <Card className="quarter" title="No answer yet" actions={[['See all questions with no answer', ArrowUpRight, () => go('inbox', 'gaps')]]}>
          {unansweredRows.length ? <><p className="bb-sub bb-clear">Not in your documents. Press one to answer it.</p>{rows(unansweredRows.slice(0, 2).map(({ entry, name, times }) => [entry.key, name, '', `Asked ${times === 1 ? 'once' : `${times} times`}`, () => pressRow(entry)]))}</>
            : <Empty title={stats.unanswered ? 'Nothing left open' : 'Nothing is missing'}>{stats.unanswered ? `Questions from ${back ? 'that time' : thisOne} are no longer waiting here.` : `No question went unanswered ${inName}.`}</Empty>}
        </Card>
        <Card className="quarter" title="Busiest hour"><HourLine key={`${span}${back}`} hours={stats.hours} when={inName} open={insights.open_hours} live={!back} /></Card>
        <Card className="quarter" title="Do next" actions={[['Open Reports', ArrowUpRight, () => go('inbox')]]}>
          {toDoRows.length ? <><p className="bb-sub bb-clear"><b>{mine}</b> {mine === 1 ? 'report needs' : 'reports need'} you{away > 0 && <>, <b>{away}</b> with the Captain</>}.{oldest > 0 && ` Oldest: ${when(oldest / 1000, { month: 'short', day: 'numeric' })}.`}{fixed > 0 && <> <b>{fixed}</b> fixed {inName}.</>}</p>{rows(toDoRows)}</>
            : <Empty title="Nothing needs you">{fixed > 0 ? `${fixed} fixed ${inName}.` : away > 0 ? `${away} waiting for the Captain.` : 'Reported answers will appear in Reports.'}</Empty>}
        </Card>
      </div>}

      {insights && tab === 'inbox' && section(
        state === 'gaps' ? 'Questions with no answer' : state === 'waiting' ? 'Waiting for the Captain' : state === 'done' ? 'Done' : 'Open reports',
        filters([['all', 'Open', mine], ['gaps', 'No answer', noAnswer.length], ...(approver ? [] : [['waiting', 'Waiting for the Captain', away]]), ['done', 'Done', work.done.length]]),
        <>{[checkError, faqError].filter(Boolean).map(text => <p key={text} className="bb-note bad" role="alert">{text}</p>)}
          {undo && <p className="bb-note bb-undo" role="status"><span>Marked as right.</span><button type="button" ref={undoButton} onClick={takeBack}>Undo</button></p>}
          {about && <p className="bb-note bb-undo"><span>Only reports about <b>{docTitle(about)}</b>.</span><button type="button" onClick={() => setAbout('')}>Show all</button></p>}
          {state === 'gaps' && noAnswer.length > 0 && <p className="bb-sub">The bot could not answer these in the last 14 days. Nothing is required, but they show what the documents miss.</p>}
          {state === 'todo' && !about && changes('Document changes', toDo, 'Approve a change, then ask the bot again and close it.')}
          {inboxList(listed.slice(0, many))}
          {more(listed.length)}
          {!listed.length && !(state === 'todo' && !about && updates?.some(toDo)) && <Empty title={{ todo: 'Nothing needs fixing', gaps: 'No open questions', waiting: 'Nothing is waiting', done: 'Nothing done yet' }[state]}>{{ todo: 'Answers that residents report will appear here.', gaps: 'Questions the bot could not answer will be listed here.', waiting: 'Answers you sent for approval will appear here.', done: 'What was finished will appear here.' }[state]}</Empty>}
        </>)}

      {tab === 'documents' && section(
        'Library', false,
        files?.length ? <><TopArea names={ranks} files={files} onPlace={placeRank} onRemove={unrank}>{rank.ready && <Rank files={files} may={mayRank} saved={rank.saved} note={rank.note} onPlace={placeRank} onRemove={unrank} />}{documentRows(ordered)}</TopArea>{changes('Changes to removed documents', update => !files.some(file => file.name === update.data.name), 'Their document is no longer in the library.')}</>
          : loading && !files ? ghosts
          : files ? <Empty title="No documents yet">Please add the first document.</Empty>
            : <Empty title="The documents could not be loaded">{dataError || 'Please refresh this page.'}{tryAgain}</Empty>,
        <>{job ? <div className="bb-job-place" ref={jobPlace}><JobCard job={job} onClose={() => setJob(null)}>{job.kind === 'add' && (job.state === 'failed'
            ? <>{job.file && <button type="button" className="bb-btn main small" onClick={() => upload(job.file, true, job.target, job.resume)}><RotateCcw size={15} aria-hidden="true" />Try again</button>}<label className="bb-btn small">Choose another file{picker}</label></>
            : waiting.some(file => file.name === job.name) && (allowed('approve') ? <button type="button" className="bb-btn main small" onClick={() => askApprove(job.name)}><Check size={15} aria-hidden="true" />Approve</button> : <p>The Captain or the Administrator can approve it.</p>))}</JobCard></div>
          : allowed('create') && <label className={`bb-drop${dropping ? ' over' : ''}`} onDragOver={event => { event.preventDefault(); setDropping(true) }} onDragLeave={() => setDropping(false)} onDrop={drop}><Plus size={20} aria-hidden="true" /><strong>Add a document</strong><span>Drop a file here, or select one. PDF, TXT or MD, up to 25 MB.</span>{picker}</label>}</>)}
    </div>

    {active && job && !notice && tab !== 'documents' && createPortal(<JobLine job={job} onOpen={() => go('documents')} onClose={() => setJob(null)} />, document.body)}
    {notice && createPortal(<JobLine job={notice} onOpen={notice.state === 'failed' ? () => { setNotice(null); go('inbox') } : notice.text?.includes('"No answer"') ? () => { setNotice(null); go('inbox', 'gaps') } : null} onClose={() => setNotice(null)} />, document.body)}
    {createPortal(<div className={`bb-scrim${paperOpen || chatOpen ? ' open' : ''}`} aria-hidden="true" onClick={() => paperOpen ? closePaper() : closeChat()} />, document.body)}
    {createPortal(<Reader paper={paper} title={paper ? docTitle(paper.name) : ''} status={paper && stateNow(paper)} open={paperOpen} closeRef={paperClose} onClose={closePaper} onDownload={() => download(paper.name, paper.version)} onRetry={() => loadPaper(paper.name, paper.version)} />, document.body)}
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
          {!loading && !online && !error && <p className="bb-note warn" role="status">{OFF}</p>}
          {files && !files.length && <p className="bb-note warn" role="status">The library is empty. Please add a document first.</p>}
          {!!files?.length && <div className="bb-starters">{(trial?.length ? trial.map(question => ({ question })) : starters).map(item => <button type="button" key={item.question} disabled={sending || full} onClick={() => ask(item.question)}>{item.question}{!trial && <small>{askedNote(item)}</small>}</button>)}
            {online && approved > 0 && !trial && !starters.length && !tried.ready && <p className="bb-finding" role="status">Finding questions your documents can answer</p>}</div>}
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
      {trial && <p className="bb-counted"><b>Test version.</b> New question buttons. Residents are not affected.</p>}
      <p className="bb-counted" role="status">{tests ? 'These tests are counted in analytics.' : 'These tests are not counted in analytics.'}</p>
      <form className="bb-composer" onSubmit={submit}>
        <div className="bb-field">
          <textarea ref={field} aria-label="Question for Barangay Bot" placeholder={full ? 'Please start a new chat.' : 'Type a question'} value={input} disabled={full} onChange={event => setInput(event.target.value)} maxLength={2000} rows={1} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) submit(event) }} />
          <button aria-label="Send question" disabled={sending || full || !input.trim()}><ArrowUp size={18} /></button>
        </div>
        <p>The bot can make mistakes. Please confirm official details with the barangay hall.</p>
      </form>
    </aside>, document.body)}

    {entry && createPortal(<FaqWindow key={entry.faq.id} {...entry} written={written} similarMeaning={similarMeaning} faqs={faqs ?? []} topics={[...Object.keys(ABOUT), 'Other']} names={files?.filter(file => file.status === 'approved').map(file => file.name) ?? []} mayApprove={allowed('approve')} ask={askOnce} check={afterFix} onChanged={loadData} onClose={() => setEntry(null)} />, document.body)}
    {gap && createPortal(<GapWindow key={gap.fix?.id ?? gap.item.id} {...gap} onKept={textKept} library={files} tryOn={tryVersion} use={useVersion} onNewVersion={allowed('create') ? (name, picked) => { const at = gap; setGap(null); upload(picked, true, name, { ...at, gap: true, doc: name }) } : null} onAddDocument={allowed('create') ? picked => { setGap(null); upload(picked) } : null} mayApprove={allowed('approve')} mayAdd={allowed('create')} written={written} similarMeaning={similarMeaning} onOpenAnswer={openAnswer} onLine={startLine} onRight={insights?.reasons ? correct : null} names={files?.filter(file => file.status === 'approved').map(file => file.name) ?? []} check={afterFix} ask={askOnce} onChanged={loadData} onClose={() => setGap(null)}
      onNext={nextGaps.length ? () => setGap({ item: nextGaps[0] }) : null} left={nextGaps.length} onDocuments={() => { setGap(null); go('documents') }} />, document.body)}
    {lineFix && createPortal(<UpdateWindow key={lineFix.question} {...lineFix} call={call} mayApprove={allowed('approve')} onSent={list => { changed.current++; setUpdates(list) }} onStep={updateStep} onAway={follow} onDone={closeUpdates} onKept={textKept} ask={tryVersion} onClose={() => setLineFix(null)}
      onBack={() => { const { from } = lineFix; setLineFix(null); setOpen(from.open); setGap(from.gap) }} onNext={nextOne ? () => { setLineFix(null); setOpen({ item: nextOne }) } : null} left={toFix.length}
      onFile={allowed('create') ? (name, picked) => { const { from } = lineFix; setLineFix(null); upload(picked, true, name, { ...(from.gap ? { ...from.gap, gap: true } : from.open), doc: name }) } : null}
      reader={name => { const file = files?.find(entry => entry.name === name), shown = file && { name, version: file.inUse }; return { title: docTitle(name), status: shown && stateNow(shown), version: file?.versioned ? file.inUse : undefined, onDownload: () => download(name, file?.inUse) } }} />, document.body)}
    {open && createPortal(<FixWindow key={open.fix?.id ?? open.item.id} {...open} written={written} similarMeaning={similarMeaning} onOpenAnswer={openAnswer} onLine={startLine} onAddDocument={allowed('create') ? picked => { setOpen(null); setChatOpen(false); upload(picked) } : null} library={files} ask={tryVersion} use={useVersion} mayApprove={allowed('approve')} names={files?.filter(file => file.status === 'approved').map(file => file.name) ?? []} check={afterFix} onKept={textKept} onChanged={loadData} onRight={correct} onClose={() => setOpen(null)}
      onNext={nextOne ? () => setOpen({ item: nextOne }) : null} left={toFix.length} onDocuments={() => { setOpen(null); setChatOpen(false); go('documents') }} onNewVersion={allowed('create') ? (name, picked) => { const at = open; setOpen(null); setChatOpen(false); upload(picked, true, name, { ...at, doc: name }) } : null} />, document.body)}
    <ConfirmDialog maxWidth="max-w-md bb-confirm" open={Boolean(confirm)} onClose={() => setConfirm(null)} onConfirm={() => { confirm.run() }} title={confirm?.title} message={confirm?.message} confirmLabel={confirm?.label} cancelLabel="Cancel" danger={confirm?.danger} />
  </div></div>
}
