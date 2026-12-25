import { useEffect, useRef, useState } from 'react'
import { ArrowUp, SquarePen, Trash2, Upload } from 'lucide-react'
import { can } from '../config/permissions'
import { useAuth } from '../context/AuthContext'
import { supabase } from '../lib/supabaseClient'
import './BarangayBot.css'
import './BarangayBotLibrary.css'

// This page talks to the Barangay Bot service (bot-v2 in the app repository, port 8765)
// through the Web Admin's local-only proxy. The Services App runs it on this computer.
const base = '/api/barangay-bot'
const OFF = 'Barangay Bot is turned off. Please turn it on in the Services App, then retry.'
const SOURCE = /^(?:source|sources|pinagmulan)\s*:\s*(.*)/i

function Inline({ text }) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, index) => part.startsWith('**') ? <strong key={index}>{part.slice(2, -2)}</strong> : part)
}

/** The bot returns plain text with **bold**, "-" bullets, "1." steps and a final "Source:" line. */
function Reply({ text }) {
  const blocks = []
  let list = null
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    let match
    if (!line) { list = null; continue }
    if ((match = line.match(/^[-*•]\s+(.*)/))) {
      if (list?.type !== 'ul') { list = { type: 'ul', items: [] }; blocks.push(list) }
      list.items.push(match[1])
    } else if ((match = line.match(/^\d+[.)]\s+(.*)/))) {
      if (list?.type !== 'ol') { list = { type: 'ol', items: [] }; blocks.push(list) }
      list.items.push(match[1])
    } else if ((match = line.match(SOURCE))) {
      list = null; blocks.push({ type: 'source', text: match[1].replace(/[[\]]/g, '') })
    } else { list = null; blocks.push({ type: 'p', text: line }) }
  }
  return <div className="bb-reply-text">{blocks.map((block, index) => {
    if (block.type === 'ul') return <ul key={index}>{block.items.map((item, i) => <li key={i}><Inline text={item} /></li>)}</ul>
    if (block.type === 'ol') return <ol key={index}>{block.items.map((item, i) => <li key={i}><Inline text={item} /></li>)}</ol>
    if (block.type === 'source') return <p className="bb-lib-source" key={index}>Source: {block.text}</p>
    return <p key={index}><Inline text={block.text} /></p>
  })}</div>
}

export default function BarangayBot({ active = true }) {
  const { user } = useAuth()
  const allowed = action => can(user?.role, 'knowledgeBase', action)
  const [messages, setMessages] = useState([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [files, setFiles] = useState(null)
  const [maxTurns, setMaxTurns] = useState(10)
  const [status, setStatus] = useState('')
  const box = useRef(null)
  const busy = useRef(false)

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
  async function loadLibrary() {
    try {
      setFiles(await (await call('/api/library')).json())
      setMaxTurns((await (await call('/api/config')).json()).max_turns)
      setError('')
    } catch (failure) {
      setFiles(null)
      setError(failure instanceof TypeError || /Failed to fetch/.test(failure.message) ? 'Cannot reach the chatbot service. Please open this page from this computer’s localhost website while the service is running.' : failure.message)
    }
  }
  useEffect(() => { if (active) loadLibrary() }, [active])
  useEffect(() => { const el = box.current; if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' }) }, [messages])

  const turns = messages.filter(message => message.role === 'user').length
  const full = turns >= maxTurns

  async function ask(question) {
    if (busy.current) return
    busy.current = true; setSending(true); setError('')
    const history = messages.map(message => ({ role: message.role, content: message.text }))
    setMessages(previous => [...previous, { role: 'user', text: question }, { role: 'assistant', text: '' }])
    try {
      const response = await call('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ question, history }) })
      const reader = response.body.getReader(), decoder = new TextDecoder()
      let text = ''
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        text += decoder.decode(value, { stream: true })
        setMessages(previous => [...previous.slice(0, -1), { role: 'assistant', text }])
      }
    } catch (failure) {
      setMessages(previous => previous.slice(0, -2))
      setError(failure instanceof TypeError ? 'Cannot reach the chatbot service. Please check that it is running, then retry.' : failure.message)
    } finally { busy.current = false; setSending(false) }
  }
  function submit(event) { event.preventDefault(); if (!input.trim() || busy.current || full) return; const question = input.trim(); setInput(''); ask(question) }
  function newChat() { if (busy.current) return; setMessages([]); setInput(''); setError('') }

  async function upload(event) {
    const file = event.target.files[0]; event.target.value = ''
    if (!file) return
    setStatus(`Reading ${file.name}. Please wait.`)
    try {
      const form = new FormData(); form.append('file', file)
      const library = await (await call('/api/upload', { method: 'POST', body: form })).json()
      setFiles(library)
      setStatus(library.find(item => item.name === file.name)?.status === 'pending' ? `${file.name} was added. The bot will use it after it is approved.` : `${file.name} is ready.`)
    } catch (failure) { setStatus(failure.message) }
  }
  async function approve(name) {
    if (!window.confirm(`Approve ${name}? The bot will start answering from it.`)) return
    setStatus(`Approving ${name}. Please wait.`)
    try {
      setFiles(await (await call(`/api/docs/${encodeURIComponent(name)}/approve`, { method: 'POST' })).json())
      setStatus(`${name} was approved.`)
    } catch (failure) { setStatus(failure.message) }
  }
  async function remove(name) {
    if (!window.confirm(`Remove ${name} from the library? Its sections will be deleted from the search index.`)) return
    setStatus(`Removing ${name}. Please wait.`)
    try { setFiles(await (await call('/api/docs/' + encodeURIComponent(name), { method: 'DELETE' })).json()); setStatus(`${name} was removed.`) }
    catch (failure) { setStatus(failure.message) }
  }

  return <div className="bb-admin-layout bb-lib-layout">
    <section className="barangay-chat bb-app-chat">
      <header><h2>Barangay Bot</h2><button type="button" className="bb-new-chat" onClick={newChat} disabled={sending || !messages.length}><SquarePen size={22} /><span>New chat</span></button></header>
      <div ref={box} className="barangay-chat-messages" aria-live="polite">
        {!messages.length && <div className="bb-welcome"><h3>Ask about your documents</h3><p>This page answers only from the documents in the library and shows the source of each answer.</p>{files && !files.length && <p role="status"><strong>The library is empty.</strong> Please add a PDF, TXT or MD document first.</p>}</div>}
        {messages.length > 0 && <div className="bb-conversation">{messages.map((message, index) => message.role === 'user'
          ? <article className="bb-user-message" key={index}><p>{message.text}</p></article>
          : <article className="bb-bot-message" key={index}><div className="bb-bot-content">{message.text ? <Reply text={message.text} /> : <div className="bb-thinking" role="status"><span className="bb-typing-dots" aria-hidden="true"><i /><i /><i /></span><small>Searching the documents. Please wait.</small></div>}</div></article>)}</div>}
        {error && <div className="barangay-chat-error" role="alert"><p>{error}</p><button type="button" onClick={loadLibrary}>Retry</button></div>}
      </div>
      <div className="bb-composer-area"><form onSubmit={submit}>
        <textarea aria-label="Question for Barangay Bot" placeholder={full ? 'This chat is full. Please start a new chat.' : 'Please type a question…'} value={input} disabled={full} onChange={event => setInput(event.target.value)} maxLength={2000} rows={1} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) submit(event) }} />
        <button aria-label="Send question" disabled={sending || full || !input.trim()}><ArrowUp size={20} /></button></form>
        <p>{turns} of {maxTurns} questions in this chat. The bot can make mistakes; please confirm official details with the barangay hall.</p></div>
    </section>
    <aside className="bb-lib-library" aria-label="Document library">
      <h3>Document library</h3>
      {allowed('create') && <label className="bb-lib-upload"><Upload size={15} /> Add a document<input type="file" accept=".pdf,.txt,.md" hidden onChange={upload} /></label>}
      {status && <p className="bb-lib-status" role="status">{status}</p>}
      {files?.length ? <ul>{files.map(({ name, status: approval }) => <li key={name}><span>{name}{approval === 'pending' && <small>Waiting for approval</small>}</span>{approval === 'pending' && allowed('approve') && <button type="button" className="bb-lib-approve" onClick={() => approve(name)}>Approve</button>}{allowed('delete') && <button type="button" aria-label={`Remove ${name}`} onClick={() => remove(name)}><Trash2 size={14} /></button>}</li>)}</ul> : files && <p className="bb-lib-status">No documents yet.</p>}
      <p className="bb-lib-note">The mobile app answers from these documents after they are approved.</p>
    </aside>
  </div>
}
