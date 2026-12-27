import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, ArrowUpRight, Check, Copy, FileText, MessageCircle, PenLine, Plus, RefreshCw, RotateCcw, Search, SquarePen, ThumbsDown, ThumbsUp, Trash2, X } from 'lucide-react'
import ConfirmDialog from '../components/ConfirmDialog'
import { can } from '../config/permissions'
import { useAuth } from '../context/AuthContext'
import { feeStep, rateAnswer, rateAnswers, readDocument, readDocuments, readFixes, readInsights, isAnswer, isGapFix, openGaps, sameQuestion } from '../lib/barangayBotData'
import { readFaqs, saveFaq, suggest } from '../lib/barangayFaq'
import { supabase } from '../lib/supabaseClient'
import { FaqIdeas, FaqList, FaqWindow, needsReview } from './BarangayBotFaq'
import { FixRow, FixWindow } from './BarangayBotFixes'
import { JobCard, JobLine } from './BarangayBotJob'
import { GapWindow, gapPlace, gapStep } from './BarangayBotGaps'
import { Answer, Card, DayBars, Dots, Empty, Guide, HourLine, Mark, Reply, Ribbon, Ring, Rising, Roll, Tabs, calm, plural, seconds } from './BarangayBotParts'
import '@fontsource-variable/geist'
import './BarangayBot.css'

// The numbers and the list of documents come from the database, so they show even when the bot is off.
// Test questions and document changes go to the Barangay Bot service (bot-v2 in the app repository, port 8765)
// through the Web Admin's local-only proxy. The Services App runs it on this computer.
const base = '/api/barangay-bot'
const OFF = 'The bot is turned off. Please turn it on in the Services App, then try again.'
const EVERY = 20000 // how often the page reads new questions
// Shown in the test chat until residents have asked enough clear questions of their own.
// Why a question had no answer: the label, its color, and what to do.
const WHY = {
  missing: ['Not in the documents', 'bad', 'The bot found nothing about this in the documents.'],
  failed: ['Bot problem', 'warn', 'The bot could not answer at that time. Please ask it again first.'],
  refused: ['Refused as off topic', 'warn', 'The bot thought this is not about the barangay. Please answer it, or remove it.'],
}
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

const FEE_STEPS = { check: 'To check', fixing: 'Waiting', fixed: 'Replaced', corrected: 'Corrected', confirmed: 'Confirmed' }
const PART = 8 // answers listed at a time
const HOLD = 8000 // how long Correct can be undone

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
  const [tab, setTab] = useState('overview') // the section on screen
  const [pick, setPick] = useState('overview') // the selected tab: it moves at once, and the section follows after its short exit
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
  const [only, setOnly] = useState('all')
  const [checked, setChecked] = useState([]) // answers marked correct that are not saved yet
  const [undo, setUndo] = useState(null) // the one that can still be undone
  const [open, setOpen] = useState(null) // the answer being corrected: { item } or { fix }
  const [gap, setGap] = useState(null) // the question being answered: { item } or { fix }
  const [fixes, setFixes] = useState(null)
  const [faqs, setFaqs] = useState(null) // null: not read yet, or the database does not have the FAQ
  const [entry, setEntry] = useState(null) // the FAQ entry being written: { faq }, { idea } or {}
  const [faqFind, setFaqFind] = useState('')
  const [faqBusy, setFaqBusy] = useState(false)
  const [faqError, setFaqError] = useState('')
  const [fee, setFee] = useState(null) // the one fee whose answers are listed
  const [many, setMany] = useState(PART) // how many answers are listed
  const held = useRef(null)
  const undoButton = useRef(null)
  const [paper, setPaper] = useState(null) // the document being read
  const [paperOpen, setPaperOpen] = useState(false)
  const [paperFind, setPaperFind] = useState('')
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
    const response = await fetch(base + path, { ...options, headers: { ...options.headers, Authorization: `Bearer ${data.session?.access_token || ''}` } })
    if (!response.ok) {
      if ([502, 503, 504].includes(response.status)) throw new Error(OFF)
      const body = await response.json().catch(() => null)
      throw new Error(body?.error || 'The chatbot service did not accept this request.')
    }
    return response
  }
  // Is the bot on? A site without the local proxy answers with a page instead, which also means no.
  async function loadBot() {
    try { const { max_turns } = await (await fetch(base + '/api/config', { signal: AbortSignal.timeout(5000) })).json(); setMaxTurns(max_turns); setOnline(true); setError(previous => previous === OFF ? '' : previous) }
    catch { setOnline(false) }
  }
  // When the database cannot be reached, what is on screen stays, with the time it was read.
  async function loadData() {
    const [library, numbers, work, answers] = await Promise.allSettled([readDocuments(), readInsights(), readFixes(), readFaqs()])
    if (answers.status === 'fulfilled') setFaqs(answers.value)
    if (work.status === 'fulfilled') setFixes(work.value)
    if (library.status === 'fulfilled') setFiles(library.value)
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
    try { await rateAnswers(item.ids, 'up'); await loadData() }
    catch (failure) { setCheckError(failure.message); await loadData() } finally { setChecked(previous => previous.filter(id => !item.ids.includes(id))) }
  }
  function takeBack() {
    if (!held.current) return
    const { item, timer } = held.current
    clearTimeout(timer); held.current = null; setUndo(null); setChecked(previous => previous.filter(id => !item.ids.includes(id)))
  }
  async function changeFaq(step, ...values) {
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
  /** Asks the bot one question from a clean start. The answer is saved as a test, so a gap that is answered now closes by itself. */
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

  async function openPaper(event, name) {
    paperFrom.current = event.currentTarget; setPaperFind(''); setPaper({ name }); setPaperOpen(true)
    setTimeout(() => paperClose.current?.focus(), 50)
    try { const sections = await readDocument(name); setPaper(previous => previous?.name === name ? { name, sections } : previous) }
    catch (failure) { setPaper(previous => previous?.name === name ? { name, error: failure.message } : previous) }
  }
  function closePaper() { setPaperOpen(false); paperFrom.current?.focus() }
  async function refresh() {
    setRefreshing(true)
    await Promise.all([loadBot(), loadData()])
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
  const approved = files?.filter(file => file.status !== 'pending').length ?? 0
  const waiting = useMemo(() => files?.filter(file => file.status === 'pending') ?? [], [files])
  const shown = files?.filter(file => file.name.toLowerCase().includes(find.trim().toLowerCase())) ?? []

  async function copy(text, index) { try { await navigator.clipboard.writeText(text); setCopied(index); setTimeout(() => setCopied(-1), 1500) } catch { /* clipboard blocked */ } }
  // Nothing is suggested before the bot has answered it from the approved documents. After a document changes, the bot tries the questions again.
  const people = insights?.asked?.map(item => item.question) ?? [], topicAsk = topic => insights?.asked?.find(item => item.topic === topic)?.question ?? ABOUT[topic] ?? `What can you tell me about ${topic}?`
  const candidates = JSON.stringify([...new Set([...people, ...(insights?.rising.topics.map(item => topicAsk(item.topic)) ?? [])])].slice(0, 12))
  const library = JSON.stringify(files?.filter(file => file.status !== 'pending').map(file => file.name) ?? [])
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
      const next = await (await call('/api/next', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })).json()
      if (Array.isArray(next)) setMessages(previous => previous.map(message => message.id === id ? { ...message, next } : message))
    } catch { /* the answer is complete without them */ }
  }
  async function rate(index, value) {
    const id = messages[index].id; if (!id || messages[index].rated) return
    setMessages(previous => previous.map((message, i) => i === index ? { ...message, rated: value } : message))
    try { await rateAnswer(id, value); loadData() } catch { setMessages(previous => previous.map(message => message.id === id ? { ...message, rated: undefined } : message)) } // shows that it was not saved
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

  function go(next) {
    const order = tabs.map(([key]) => key)
    clearTimeout(leave.current)
    setOnly('all'); setMany(PART)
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
  function start(kind, name, title, more) { working.current = true; setJob({ kind, name, title, state: 'busy', from: Date.now(), ...more }) }
  function finish(title, text, state = 'done') { working.current = false; setJob(previous => ({ ...previous, title, text, state })) }
  /** Sends the file. Unlike fetch, this tells when the whole file has arrived and the reading starts. */
  async function send(file) {
    const { data } = await supabase.auth.getSession()
    const form = new FormData(); form.append('file', file)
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
  async function upload(file) {
    if (!file || working.current) return
    go('documents')
    const wrong = !/\.(pdf|txt|md)$/i.test(file.name) ? 'Please choose a PDF, TXT or MD file.' : file.size > 25 * 1024 * 1024 ? 'The file is too large. The limit is 25 MB.' : ''
    if (wrong) { setJob({ kind: 'add', name: file.name, title: 'The document was not added', text: wrong, state: 'failed' }); return }
    start('add', file.name, 'Adding your document', { step: 0, file })
    try {
      const library = await send(file)
      setFiles(library)
      if (library.find(item => item.name === file.name)?.status === 'pending') finish('Document added', 'It is waiting for approval. The bot will use it after that.')
      else finish('Document added', 'The bot can use it now.')
    } catch (failure) { finish('The document was not added', failure.message, 'failed'); loadData() }
  }
  async function approve(name) {
    if (working.current) return
    start('approve', name, 'Approving the document')
    try {
      setFiles(await (await call(`/api/docs/${encodeURIComponent(name)}/approve`, { method: 'POST' })).json())
    } catch (failure) { finish('The document was not approved', failure instanceof TypeError ? OFF : failure.message, 'failed'); return }
    const list = missing.slice(0, 8)
    if (!list.length) { finish('Document approved', 'The bot can use it now.'); return }
    // The new document may cover what residents asked, so the bot is asked those questions again, one at a time.
    let now = 0
    for (const [index, item] of list.entries()) {
      setJob(previous => ({ ...previous, title: 'Approved. Checking unanswered questions', text: `Asking the bot question ${index + 1} of ${list.length}.`, count: [index, list.length] }))
      try { if ((await askOnce(item.q)).answered) now++ } catch { finish('Document approved', 'The bot could not be asked the unanswered questions again. Please try them in Missing information.'); return }
    }
    finish('Document approved', `The bot now answers ${now} of ${plural(list.length, 'question')} that had no answer.`)
  }
  async function remove(name) {
    if (working.current) return
    start('remove', name, 'Removing the document')
    try { setFiles(await (await call('/api/docs/' + encodeURIComponent(name), { method: 'DELETE' })).json()); finish('Document removed', 'The bot no longer uses it.') }
    catch (failure) { finish('The document was not removed', failure instanceof TypeError ? OFF : failure.message, 'failed') }
  }
  // On a small screen the card can be out of view, so it is brought to the person who started it.
  const jobPlace = useRef(null)
  useEffect(() => { if (job?.from && tab === 'documents') jobPlace.current?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' }) }, [job?.from, job?.state, tab])

  const gapFixes = fixes?.filter(isGapFix) ?? [], answerFixes = fixes?.filter(fix => !isGapFix(fix)) ?? []
  const fixing = answerFixes.filter(fix => fix.status === 'open'), done = answerFixes.filter(fix => fix.status !== 'open')
  const gapWaiting = gapFixes.filter(fix => fix.status === 'open'), gapDone = gapFixes.filter(fix => fix.status !== 'open')
  const beingFixed = new Set(fixing.map(fix => fix.question.toLowerCase()))
  const checks = (insights?.check ?? []).filter(item => !item.ids.some(id => checked.includes(id)) && !(item.q && beingFixed.has(item.q.toLowerCase())))
  const topics = insights?.top_topics ?? []
  // A question whose text was not kept cannot be asked again or answered, so it is only counted.
  const [missing, unkept] = useMemo(() => { const all = openGaps(insights?.missed_rows ?? [], fixes); return [all.filter(item => item.q), all.filter(item => !item.q)] }, [insights, fixes])
  const fromResidents = missing.filter(item => !item.test) // the overview is only about residents
  const cleared = (insights?.answered_since ?? []).filter(item => !gapFixes.some(fix => sameQuestion(fix.question, item.q)))
  const nextGaps = missing.filter(item => item.q && item.id !== gap?.item?.id && !sameQuestion(item.q, gap?.item?.q ?? gap?.fix?.question))
  const unanswered = insights ? insights.outcomes.not_in_documents + insights.outcomes.failed : 0
  const speed = insights?.speed.median
  const found = insights?.answered_rate ?? null
  const faqShown = faqs?.filter(faq => faq.approved && !faq.faq_hidden) ?? [], faqReview = faqs?.filter(faq => needsReview(faq, files)) ?? [], faqHidden = faqs?.filter(faq => faq.faq_hidden) ?? []
  const ideas = suggest(insights?.popular, faqs, files)
  const tabs = [
    ['overview', 'Overview'],
    ['missing', 'Missing information', missing.length + gapWaiting.length],
    ['check', 'Answers to check', checks.length + fixing.length],
    ['faq', 'FAQ', faqReview.length],
    ['documents', 'Documents', waiting.length],
  ]
  const askApprove = name => setConfirm({ title: 'Approve this document?', message: `The bot will start to answer residents from ${name}.`, label: 'Approve', danger: false, run: () => approve(name) })
  const askRemove = name => setConfirm({ title: 'Remove this document?', message: `${name} will be deleted from the library, and the bot will stop answering from it. This cannot be undone.`, label: 'Remove', danger: true, run: () => remove(name) })
  const adding = job?.state === 'busy'
  const picker = <input type="file" className="bb-sr" disabled={adding} accept=".pdf,.txt,.md" onChange={event => { const file = event.target.files[0]; event.target.value = ''; upload(file) }} />
  const clock = updated && `Updated ${updated.toLocaleTimeString('en', { hour: 'numeric', minute: '2-digit' })}`
  const uploadButton = (label, className = 'bb-btn') => allowed('create') && <label className={`${className} bb-tip${adding ? ' off' : ''}`} data-tip={adding ? 'Please wait for the current document' : label}><Plus size={16} aria-hidden="true" /><span>{label}</span>{picker}</label>
  const noData = <Empty title="The numbers could not be loaded">{dataError || 'Please refresh this page.'}</Empty>

  const dots = Math.max(1, Math.ceil((insights?.total ?? 0) / 160)) // questions for each dot, so a busy week still fits
  const helped = insights?.today.total ? Math.round(100 * (insights.today.total - insights.today.not_helped) / insights.today.total) : null
  const change = helped == null || found == null || Math.abs(helped - found) < 5 ? 'today' : helped > found ? 'better today' : 'lower today' // a few points is not a change
  const sees = { overview: ['Overview', 'What residents asked this week, and what still needs work.'],
    missing: ['Missing information', 'Questions the bot had no answer for, from residents and from Test the bot.'],
    check: ['Answers to check', 'Please compare each answer with the document. If something is wrong, select Fix this.'],
    faq: ['FAQ', 'The bot gives these answers first, before it looks in the documents.'],
    documents: ['Documents', 'The bot answers only from approved documents.'] }[tab]

  // Every section has the same shape: three key facts, the list to work through, and what helps with it on the side.
  const fact = (title, value, note, words = false) => <Card className="third fact" key={title} title={title}><p className={`bb-figure${words ? ' words' : ''}`}><strong>{words ? value : <Roll value={value} />}</strong></p><p className="bb-sub">{note}</p></Card>
  const section = (facts, title, tools, list, aside) => <div className="bb-board">{facts}<Card className="bb-list main"><div className="bb-list-head"><h3>{title}</h3>{tools}</div><div className="bb-scroll">{list}</div></Card><aside>{aside}</aside></div>
  const answers = useRef(null)
  const toFix = checks.filter(item => item.q && item.id !== open?.item?.id && item.q.toLowerCase() !== (open?.item?.q ?? open?.fix?.question ?? '').toLowerCase()), nextOne = toFix[0]
  const feeLeft = fee && checks.some(item => item.topic === fee.topic && item.fees.includes(fee.amount)) ? fee : null // once all are checked, the whole list returns
  function openFee(topic, amount, step) {
    setFee(step === 'check' ? { topic, amount } : null); setOnly(step === 'check' ? 'all' : step === 'fixing' ? 'fixing' : 'done')
    answers.current?.closest('.bb-card')?.scrollIntoView({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' })
  }
  // Fees that need work come first. One that only a taken back correction gave is left out.
  const order = ['check', 'fixing', 'corrected', 'fixed', 'confirmed']
  const feeList = (insights?.fees ?? []).map(item => ({ ...item, amounts: item.amounts.map(entry => ({ ...entry, step: feeStep(item.topic, entry, insights.check.filter(check => checks.includes(check)), fixes) })).filter(entry => entry.step) })).filter(item => item.amounts.length)
    .map(item => ({ ...item, first: Math.min(...item.amounts.map(entry => order.indexOf(entry.step))) })).sort((a, b) => a.first - b.first)
  /** A number at the top that also chooses what the list shows. */
  const pickFact = (key, title, value, note) => <Card className={`third fact pick${(only === key) ? ' on' : ''}`} key={key} title={title}><p className="bb-figure"><strong><Roll value={value} /></strong></p><p className="bb-sub">{note}</p><button type="button" className="bb-cover" aria-pressed={only === key} aria-label={`${title}, ${value}. Show the list`} onClick={() => { setOnly(key); setFee(null); setMany(PART) }} /></Card>
  const more = count => count > many && <button type="button" className="bb-btn small bb-more" onClick={() => setMany(many + PART)}>Show more ({count - many} left)</button>
  const listed = feeLeft ? checks.filter(item => item.topic === fee.topic && item.fees.includes(fee.amount)) : checks
  const when = (ts, style) => new Date(ts * 1000).toLocaleString('en', style)
  const sought = paperFind.trim().toLowerCase(), pages = paper?.sections?.filter(item => `${item.heading} ${item.text}`.toLowerCase().includes(sought)) ?? []
  const documentRows = rows => <ul>{rows.map(({ name, status: approval }) => <li key={name}>
    <span className="bb-type" aria-hidden="true">{name.split('.').pop()}</span><div><strong>{name}</strong><p className={approval === 'pending' ? 'warn' : ''}>{approval === 'pending' ? 'Waiting for approval' : 'Approved'}</p></div>
    {approval === 'pending' && allowed('approve') && <button type="button" className="bb-btn main small" disabled={adding} onClick={() => askApprove(name)}><Check size={15} aria-hidden="true" />Approve</button>}
    {allowed('delete') && <button type="button" className="bb-round" disabled={adding} aria-label={`Remove ${name}`} title="Remove" onClick={() => askRemove(name)}><Trash2 size={16} /></button>}</li>)}</ul>
  const shownWaiting = shown.filter(file => file.status === 'pending'), shownApproved = shown.filter(file => file.status !== 'pending')

  return <div className="bb-page bb-theme"><div className="bb-frame">
    <header className="bb-top">
      <div key={tab}><h2>{sees[0]}</h2><p>{sees[1]}</p></div>
      <div className="bb-top-actions">{uploadButton('Add document')}<button type="button" className="bb-btn main" onClick={openChat}><MessageCircle size={16} aria-hidden="true" />Test the bot</button></div>
    </header>
    <div className="bb-bar">
      <Tabs items={tabs} value={pick} onChange={go} />
      <div className="bb-meta">
        <div className="bb-status"><div className="bb-state" role="status">{!loading && <span className={`bb-live ${online ? '' : 'off'}`}><i aria-hidden="true" />{online ? 'Online' : 'Offline'}</span>}{clock && <time className="bb-when">{clock}</time>}</div>
        <button type="button" className="bb-round bb-tip" onClick={refresh} disabled={refreshing} aria-label="Refresh" data-tip={loading || online ? ['Refresh', clock].filter(Boolean).join('. ') : ['The bot is off. Turn it on in the Services App', clock].filter(Boolean).join('. ')}><RefreshCw size={16} className={refreshing ? 'spin' : ''} aria-hidden="true" /></button><Guide /></div>
      </div>
    </div>

    <div className={`bb-view${way ? ' moved' : ''}${pick === tab ? '' : ' out'}`} style={{ '--way': way }} ref={view} id="bb-view" role="tabpanel" aria-labelledby={`bb-tab-${tab}`} key={tab}>
      {!insights && tab !== 'documents' && (loading ? <div className="bb-board" role="status" aria-label="Loading">{['hero', 'line', 'days', 'quarter', 'quarter', 'quarter', 'quarter'].map((kind, index) => <i key={index} className={`bb-ghost ${kind}`} />)}</div> : <Card>{noData}</Card>)}

      {insights && tab === 'overview' && <div className="bb-board">
        <Card className="hero" over={dots > 1 ? `This week, one dot for every ${dots} questions` : 'This week, one dot for each question'} title="Questions from residents">
          <Ribbon online={online || loading} />
          <div className="bb-hero"><p className="bb-figure"><strong><Roll value={insights.total} /></strong></p>
            <dl><div><dt><Mark className="start" tip="Filled dots: the bot answered"><i className="bb-dot" aria-hidden="true" />Answered</Mark></dt><dd>{insights.outcomes.answered}</dd></div><div><dt><Mark className="start link" tip="Hollow dots: see the list" onClick={() => go('missing')}><i className="bb-dot open" aria-hidden="true" />Not answered</Mark></dt><dd>{unanswered}</dd></div></dl></div>
          <Dots total={insights.outcomes.answered + unanswered} filled={insights.outcomes.answered} each={dots} onOpen={() => go('missing')} />
          <p className="bb-sub">{!insights.total ? 'No questions yet this week' : <><b>{insights.today.total}</b> came in today. <Mark className="start" tip="Stripes: the hall is closed"><i className="bb-key" aria-hidden="true" /><b>{insights.after_hours}</b></Mark> came in while the hall was closed.</>}</p>
        </Card>
        <Card className="line" title="Busiest hour"><HourLine hours={insights.hours} open={insights.open_hours} /></Card>
        <Card className="days" title="Last 7 days"><DayBars daily={insights.daily} since={insights.since} /></Card>

        <Card className="quarter" title="Asked more this week">
          {insights.rising.topics.length ? <Rising topics={insights.rising.topics} disabled={sending} canAsk={topic => tried.good.includes(topicAsk(topic))} onAsk={(event, topic) => tryIt(event, topicAsk(topic))} />
              : insights.rising.ready ? <Empty title="No topic went up">Residents asked about the same as last week.</Empty>
                : <Empty title="Still collecting">This needs two weeks of questions to compare.</Empty>}
        </Card>
        <Card className="quarter" title="Answers found this week">
          <Ring percent={insights.answered_rate} inner={helped}><strong>{helped == null ? '–' : `${helped}%`}</strong><span><i className="bb-inner-key" aria-hidden="true" />{change}</span><strong>{speed == null ? '–' : `${seconds(speed)} sec`}</strong><span>usual wait</span></Ring>
        </Card>
        <Card className="quarter" title="Most asked topics">
          {topics.length ? <ol className="bb-topics">{topics.slice(0, 4).map((item, index) => { const missed = item.missed ?? 0; return <li key={item.topic}><span>{item.topic}</span><b>{missed > 0 && <Mark tip={`Hollow: ${missed} not answered`}><i className="bb-dot open" aria-hidden="true" />{missed}</Mark>}{item.count}</b><div><i style={{ width: `${100 * (item.count - missed) / topics[0].count}%`, animationDelay: `${300 + index * 80}ms` }} />{missed > 0 && <s style={{ width: `${100 * missed / topics[0].count}%` }} />}</div></li> })}</ol> : <Empty title="No questions yet">Topics will appear here once residents ask.</Empty>}
        </Card>
        <Card className="quarter" title="Still unanswered" actions={[['See all missing information', ArrowUpRight, () => go('missing')]]}>
          {fromResidents.length ? <ol className="bb-rows">{fromResidents.slice(0, 3).map((item, index) => { const kept = !item.example.startsWith('('), words = <><span><strong>{item.topic}</strong><em>{kept ? item.example : 'Question text not kept'}</em></span>{kept && <MessageCircle size={15} aria-hidden="true" />}<b>{item.count}</b></>
            return <li key={index}>{kept ? <button type="button" disabled={sending} title="Ask the bot this question" onClick={event => tryIt(event, item.example)}>{words}</button> : <div>{words}</div>}</li> })}</ol> : <Empty title={insights.total ? 'Nothing is missing' : 'No questions yet'}>{insights.total ? 'The documents answered every question.' : 'Questions without an answer will appear here.'}</Empty>}
        </Card>
      </div>}

      {insights && tab === 'missing' && section(
        <>{pickFact('all', 'To answer', missing.length, missing.length ? 'the bot had no answer' : 'Nothing is missing')}
          {pickFact('fixing', 'Waiting', gapWaiting.length, gapWaiting.length ? 'started, not finished yet' : 'Nothing is waiting')}
          {pickFact('done', 'Done', gapDone.length + cleared.length, 'answered or removed')}</>,
        { fixing: 'Waiting', done: 'Done' }[only] ?? 'To answer', <p>{only === 'all' ? 'Most asked first' : 'Newest first'}</p>,
        only === 'fixing' ? gapWaiting.length ? <><ul>{gapWaiting.slice(0, many).map(fix => <FixRow key={fix.id} fix={fix} place={gapPlace} say={gapStep} mayApprove={allowed('approve')} onOpen={() => setGap({ fix })} />)}</ul>{more(gapWaiting.length)}</>
          : <Empty title="Nothing is waiting">Questions that still need an answer or an approval will appear here.</Empty>
        : only === 'done' ? gapDone.length + cleared.length ? <><ul>{[...gapDone.map(fix => ({ at: new Date(fix.changed_at).getTime(), fix })), ...cleared.map(item => ({ at: item.at, item }))].sort((a, b) => b.at - a.at).slice(0, many).map(({ fix, item }) => fix
            ? <FixRow key={fix.id} fix={fix} place={gapPlace} say={gapStep} mayApprove={allowed('approve')} onOpen={() => setGap({ fix })} />
            : <li key={item.id} className="bb-item"><p className="bb-item-top"><em className="bb-tag confirmed">Answered</em><span>{item.topic}</span><time>{when(item.at / 1000, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</time></p><strong>{item.q}</strong><p>The bot answered this when it was asked again.</p></li>)}</ul>{more(gapDone.length + cleared.length)}</>
          : <Empty title="Nothing done yet">Questions that got an answer will appear here.</Empty>
        : missing.length ? <><ul>{missing.slice(0, many).map(item => { const [tag, tone, note] = WHY[item.cause]; return <li key={item.id} className="bb-item">
            <p className="bb-item-top"><em className={`bb-tag ${tone}`}>{tag}</em><span>{item.topic}</span><time>{item.count > 1 ? `Asked ${item.count} times, last ` : ''}{when(item.last, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{item.test && ', staff test'}</time></p>
            <strong>{item.q}</strong>
            <p>{note}</p>
            {fixes && <div className="bb-item-end"><button type="button" className="bb-btn main small" onClick={() => setGap({ item })}><PenLine size={15} aria-hidden="true" />Answer this</button></div>}</li> })}</ul>{more(missing.length)}</>
          : <Empty title={insights.total ? 'Nothing is missing' : 'No questions yet'}>{insights.total ? 'Every question has an answer.' : 'Questions without an answer will appear here.'}</Empty>,
        <><Card title="Why there was no answer"><dl className="bb-fees"><div><dt>Not in the documents</dt><dd>{missing.filter(item => item.cause === 'missing').length}</dd></div><div><dt>Bot problem</dt><dd>{missing.filter(item => item.cause === 'failed').length}</dd></div><div><dt>Refused as off topic</dt><dd>{missing.filter(item => item.cause === 'refused').length}</dd></div></dl><p className="bb-sub">Only a question that is not in the documents needs a new answer or document.</p>{unkept.length > 0 && <p className="bb-sub">{plural(unkept.reduce((sum, item) => sum + item.count, 0), 'more question')} had no answer, about {unkept.map(item => item.topic).join(', ')}. The text was not kept, for privacy.</p>}</Card>
          {allowed('create') && <Card title="Many questions about one thing?"><p className="bb-sub">Add a document that covers it. After it is approved, the bot is asked these questions again.</p>{uploadButton('Add document', 'bb-btn main wide')}</Card>}</>)}

      {insights && tab === 'check' && section(
        <>{pickFact('all', 'To check', checks.length, checks.length ? 'compare with the document' : 'Nothing to check')}
          {pickFact('fixing', 'Waiting', fixing.length, fixing.length ? 'started, not finished yet' : 'Nothing is waiting')}
          {pickFact('done', 'Done', done.length, 'corrected or kept')}</>,
        <span ref={answers}>{{ fixing: 'Waiting', done: 'Done' }[only] ?? 'To check'}</span>, <p>Newest first</p>,
        ['fixing', 'done'].includes(only) ? (only === 'fixing' ? fixing : done).length ? <><ul>{(only === 'fixing' ? fixing : done).slice(0, many).map(fix => <FixRow key={fix.id} fix={fix} mayApprove={allowed('approve')} onOpen={() => setOpen({ fix })} />)}</ul>{more((only === 'fixing' ? fixing : done).length)}</>
          : <Empty title={only === 'fixing' ? 'Nothing is waiting' : 'Nothing done yet'}>{only === 'fixing' ? 'Corrections that still need an answer or an approval will appear here.' : 'Corrected answers will appear here, with who corrected them.'}</Empty>
        : <>{feeLeft && <p className="bb-note bb-undo" role="status"><span>Answers about {fee.topic} with {fee.amount}</span><button type="button" onClick={() => setFee(null)}>Show all</button></p>}
          {undo && <p className="bb-note bb-undo" role="status"><span>Marked as right.</span><button type="button" ref={undoButton} onClick={takeBack}>Undo</button></p>}
          {listed.length ? <ul>{listed.slice(0, many).map(item => { const bad = item.reason.startsWith('Marked'); return <li key={item.id} className="bb-item">
            <p className="bb-item-top"><em className={`bb-tag ${bad ? 'bad' : 'warn'}`}>{bad ? 'Not helpful' : 'Gives a fee'}</em><span>{item.topic}</span><time>{item.ids.length > 1 ? `Asked ${item.ids.length} times, last ` : ''}{when(item.last / 1000, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}{item.test && ', staff test'}</time></p>
            <strong>{item.q || 'The question text was not kept, for privacy. If the answer is wrong, please correct the document.'}</strong>
            <div className="bb-said"><Answer text={item.a} /></div>
            <div className="bb-item-end"><button type="button" className="bb-btn small" onClick={() => correct(item)}><Check size={15} aria-hidden="true" />It is right</button>{item.q && fixes && <button type="button" className="bb-btn main small" onClick={() => setOpen({ item })}><PenLine size={15} aria-hidden="true" />Fix this</button>}</div></li> })}</ul>
          : <Empty title="Nothing to check">Answers that give a fee, or that were marked not helpful, will appear here.</Empty>}{more(listed.length)}</>,
        <>{checkError && <p className="bb-note bad" role="alert">{checkError}</p>}
          <Card title="Fees the bot gave">{feeList.length ? <>{feeList.every(item => item.amounts.every(entry => entry.test)) && <p className="bb-sub">From staff tests in the last 7 days</p>}
            <div className="bb-money">{feeList.map(item => <section key={item.topic}><h4>{item.topic}</h4><ul>{item.amounts.map(entry => { const words = <><span><b>{entry.amount}</b>{entry.note && <small>{entry.note}</small>}</span><em className={`bb-tag ${entry.step}`}>{FEE_STEPS[entry.step]}</em></>
              return <li key={entry.amount}>{entry.step === 'confirmed' ? <div>{words}</div> : <button type="button" aria-label={`${entry.amount}, ${FEE_STEPS[entry.step]}. Show its answers`} onClick={() => openFee(item.topic, entry.amount, entry.step)}>{words}</button>}</li> })}</ul></section>)}</div></> : <Empty title="No fees yet">Fees will appear here once the bot gives one.</Empty>}</Card>
          <Card title="Documents to compare with"><div className="bb-papers">{files?.filter(file => file.status !== 'pending').map(({ name }) => <button type="button" className="bb-btn small" key={name} title={name} onClick={event => openPaper(event, name)}><FileText size={15} aria-hidden="true" /><span>{name}</span></button>)}</div><p className="bb-sub">Fix this also shows the matching part.</p></Card></>)}

      {insights && tab === 'faq' && section(
        <>{pickFact('all', 'Published', faqShown.length, faqShown.length ? 'residents get these answers' : 'Nothing published yet')}
          {pickFact('review', 'To review', faqReview.length, faqReview.length ? 'approve, or check again' : 'Nothing to review')}
          {pickFact('hidden', 'Hidden', faqHidden.length, faqHidden.length ? 'kept, but not shown' : 'Nothing is hidden')}</>,
        { review: 'To review', hidden: 'Hidden' }[only] ?? 'Published', <div className="bb-faq-tools"><label className="bb-search"><Search size={15} aria-hidden="true" /><input type="search" value={faqFind} onChange={event => setFaqFind(event.target.value)} placeholder="Search the FAQ" aria-label="Search the FAQ" /></label>{faqs && allowed('create') && <button type="button" className="bb-btn main small" onClick={() => setEntry({})}><Plus size={15} aria-hidden="true" />Add</button>}</div>,
        <>{faqError && <p className="bb-note bad" role="alert">{faqError}</p>}
          {faqs ? <FaqList key={only} faqs={{ review: faqReview, hidden: faqHidden }[only] ?? faqShown} all={faqs} files={files} find={faqFind} sorting={only === 'all'} busy={faqBusy} mayApprove={allowed('approve')} onEdit={faq => setEntry({ faq })} onAct={changeFaq}
            onRemove={faq => setConfirm({ title: 'Remove this question?', message: faq.problem === 'faq' ? 'It will be deleted, and the bot will answer from the documents again. This cannot be undone.' : 'It will leave the FAQ. The bot keeps using this answer, because it corrects a wrong one.', label: 'Remove', danger: true, run: () => changeFaq('remove', faq.id) })}
            empty={{ review: <Empty title="Nothing to review">Answers to approve, or whose document changed, will appear here.</Empty>, hidden: <Empty title="Nothing is hidden">Hidden questions stay here until you show or remove them.</Empty> }[only] ?? <Empty title="No questions yet">Add one, or start from what residents ask.</Empty>} />
            : <Empty title="The FAQ is not turned on yet">It needs a database update before questions can be added.</Empty>}</>,
        <Card title="Residents often ask"><FaqIdeas ideas={ideas} onAdd={faqs && allowed('create') ? idea => setEntry({ idea }) : null} /></Card>)}

      {tab === 'documents' && section(
        <>{fact('All documents', files?.length ?? '–', files ? 'added so far' : 'Could not be loaded')}
          {fact('Approved', files ? approved : '–', 'the bot answers from these')}
          {fact('Waiting for approval', files ? waiting.length : '–', !files ? 'Could not be loaded' : waiting.length ? 'please review and approve' : 'Nothing is waiting')}</>,
        'Library', files?.length > 0 && <label className="bb-search"><Search size={15} aria-hidden="true" /><input value={find} onChange={event => setFind(event.target.value)} placeholder="Search documents" aria-label="Search documents" /></label>,
        shown.length ? <>{shownWaiting.length > 0 && <div className="bb-group"><h4>Waiting for approval</h4>{documentRows(shownWaiting)}</div>}{shownApproved.length > 0 && <div className="bb-group"><h4>Approved</h4>{documentRows(shownApproved)}</div>}</>
          : loading && !files ? <i className="bb-ghost" />
          : files ? <Empty title={files.length ? 'No document matches' : 'No documents yet'}>{files.length ? 'Please try a different word.' : 'Please add the first document.'}</Empty>
            : <Empty title="The documents could not be loaded">{dataError || 'Please refresh this page.'}</Empty>,
        <>{job ? <div className="bb-job-place" ref={jobPlace}><JobCard job={job} onClose={() => setJob(null)}>{job.kind === 'add' && (job.state === 'failed'
            ? <>{job.file && <button type="button" className="bb-btn main small" onClick={() => upload(job.file)}><RotateCcw size={15} aria-hidden="true" />Try again</button>}<label className="bb-btn small">Choose another file{picker}</label></>
            : waiting.some(file => file.name === job.name) && (allowed('approve') ? <button type="button" className="bb-btn main small" onClick={() => askApprove(job.name)}><Check size={15} aria-hidden="true" />Approve</button> : <p>The Captain or the Administrator can approve it.</p>))}</JobCard></div>
          : allowed('create') && <label className={`bb-drop${dropping ? ' over' : ''}`} onDragOver={event => { event.preventDefault(); setDropping(true) }} onDragLeave={() => setDropping(false)} onDrop={drop}><Plus size={20} aria-hidden="true" /><strong>Add a document</strong><span>Drop a file here, or select one. PDF, TXT or MD, up to 25 MB.</span>{picker}</label>}
          <Card title="How a document goes live"><ol className="bb-steps"><li>Add the file</li><li>Read it, then approve it</li><li>Test a question about it</li></ol></Card></>)}
      <p className="bb-privacy">Questions are saved without names, contact numbers or addresses, and deleted after {insights?.retention_days ?? 90} days.</p>
    </div>

    {active && job && tab !== 'documents' && createPortal(<JobLine job={job} onOpen={() => go('documents')} onClose={() => setJob(null)} />, document.body)}
    {createPortal(<aside className={`bb-chat bb-paper bb-theme${paperOpen ? ' open' : ''}`} role="dialog" aria-label={paper?.name ?? 'Document'} inert={!paperOpen} onKeyDown={event => { if (event.key === 'Escape') closePaper() }}>
      <header>
        <div><h3>{paper?.name}</h3><p>The text the bot reads, by page</p></div>
        <button type="button" ref={paperClose} className="bb-round" onClick={closePaper} aria-label="Close" title="Close"><X size={18} /></button>
      </header>
      <label className="bb-search"><Search size={15} aria-hidden="true" /><input value={paperFind} onChange={event => setPaperFind(event.target.value)} placeholder="Find a word or an amount" aria-label="Find in this document" /></label>
      <div className="bb-paper-text" tabIndex={0} role="region" aria-label="Document text">
        {paper?.error ? <Empty title="The document could not be opened">{paper.error}</Empty>
          : !paper?.sections ? <i className="bb-ghost" />
          : pages.length ? pages.map((item, index) => <section key={item.id}>{item.page != null && item.page !== pages[index - 1]?.page && <small>Page {item.page}</small>}{item.heading && <h4>{item.heading}</h4>}<p>{item.text}</p></section>)
          : <Empty title="No match">Please try a different word.</Empty>}
      </div>
    </aside>, document.body)}
    {createPortal(<aside className={`bb-chat bb-theme${chatOpen ? ' open' : ''}`} role="dialog" aria-label="Test the bot" inert={!chatOpen} onKeyDown={event => { if (event.key === 'Escape') closeChat() }}>
      <header>
        <div><h3>Test the bot</h3><p>{turns ? `${turns} of ${maxTurns} questions used` : 'Ask what a resident would ask'}</p></div>
        <button type="button" className="bb-round" onClick={newChat} disabled={sending || !messages.length} aria-label="New chat" title="New chat"><SquarePen size={16} /></button>
        <button type="button" className="bb-round" onClick={closeChat} aria-label="Close" title="Close"><X size={18} /></button>
      </header>
      <div ref={box} className="bb-thread" aria-live="polite">
        {!messages.length && <div className="bb-welcome">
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
                <button type="button" aria-label="This answer helped" title="Helpful" aria-pressed={message.rated === 'up'} onClick={() => rate(index, 'up')}><ThumbsUp size={15} /></button>
                <button type="button" aria-label="This answer did not help" title="Not helpful" aria-pressed={message.rated === 'down'} onClick={() => rate(index, 'down')}><ThumbsDown size={15} /></button>
              </span>}
            </div>}
            {message.rated === 'down' && fixes && checks.some(item => item.q && item.ids.includes(message.id)) && <button type="button" className="bb-btn small bb-fix-now" onClick={() => setOpen({ item: checks.find(item => item.ids.includes(message.id)) })}><PenLine size={15} aria-hidden="true" />Fix this answer</button>}
            {message.next?.length > 0 && index === messages.length - 1 && !full && <div className="bb-starters bb-next"><p>You can also ask</p>{message.next.map(question => <button type="button" key={question} disabled={sending} onClick={() => ask(question)}>{question}</button>)}</div>}
          </> : <div className="bb-thinking" role="status">Searching the documents</div>}</article>)}
        {error && <div className="bb-note bad" role="alert"><p>{error}</p><button type="button" onClick={refresh}>Retry</button></div>}
      </div>
      <form className="bb-composer" onSubmit={submit}>
        <div className="bb-field">
          <textarea ref={field} aria-label="Question for Barangay Bot" placeholder={full ? 'Please start a new chat.' : 'Type a question'} value={input} disabled={full} onChange={event => setInput(event.target.value)} maxLength={2000} rows={1} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) submit(event) }} />
          <button aria-label="Send question" disabled={sending || full || !input.trim()}><ArrowUp size={18} /></button>
        </div>
        <p>The bot can make mistakes. Please confirm official details with the barangay hall.</p>
      </form>
    </aside>, document.body)}

    {entry && createPortal(<FaqWindow key={entry.faq?.id ?? entry.idea?.id ?? 'new'} {...entry} faqs={faqs ?? []} topics={[...Object.keys(ABOUT), 'Other']} names={files?.filter(file => file.status !== 'pending').map(file => file.name) ?? []} mayApprove={allowed('approve')} check={afterFix} onChanged={loadData} onClose={() => setEntry(null)} />, document.body)}
    {gap && createPortal(<GapWindow key={gap.fix?.id ?? gap.item.id} {...gap} mayApprove={allowed('approve')} mayAdd={allowed('create')} names={files?.filter(file => file.status !== 'pending').map(file => file.name) ?? []} check={afterFix} ask={askOnce} onChanged={loadData} onClose={() => setGap(null)}
      onNext={nextGaps.length ? () => setGap({ item: nextGaps[0] }) : null} left={nextGaps.length} onDocuments={() => { setGap(null); go('documents') }} />, document.body)}
    {open && createPortal(<FixWindow key={open.fix?.id ?? open.item.id} {...open} mayApprove={allowed('approve')} names={files?.filter(file => file.status !== 'pending').map(file => file.name) ?? []} check={afterFix} onChanged={loadData} onRight={correct} onClose={() => setOpen(null)}
      onNext={nextOne ? () => setOpen({ item: nextOne }) : null} left={toFix.length} onDocuments={() => { setOpen(null); setChatOpen(false); go('documents') }} />, document.body)}
    <ConfirmDialog open={Boolean(confirm)} onClose={() => setConfirm(null)} onConfirm={() => confirm.run()} title={confirm?.title} message={confirm?.message} confirmLabel={confirm?.label} cancelLabel="Cancel" danger={confirm?.danger} />
  </div></div>
}
