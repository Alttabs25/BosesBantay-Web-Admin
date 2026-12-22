import { useEffect, useRef, useState } from 'react'
import { documentRequest } from '../../lib/documentAdmin'
import { relatedTopicReply } from '../../lib/relatedTopics'
import { newestFirst, sampleQuestions } from '../../lib/knowledgeReview'
import { read } from '../../lib/kbStore'
import { LineSkeletons } from './Skeletons'
import { chunkParagraphs } from '../../lib/chunkDisplay'

// Bold text, and the [1] that points at a source shown as a small raised number.
const inline = text => String(text).split(/(\*\*[^*]+\*\*|\s?\[\d+\])/g).map((part, i) => part.startsWith('**') && part.length > 4 ? <strong key={i}>{part.slice(2, -2)}</strong> : /^\s?\[\d+\]$/.test(part) ? <sup key={i}>{part.replace(/\D/g, '')}</sup> : part)
// Stored text starts with "Document › Section", which the card's own title already says.
const withoutTitle = source => { const title = `${source.filename} › ${source.heading}`; return source.excerpt.startsWith(title) ? source.excerpt.slice(title.length).trimStart() : source.excerpt }
const withoutSources = text => text.split(/\n(?:Sources|Pinagmulan):\s*\n/)[0]

const Answer = ({ text }) => text.split(/\n\s*\n/).filter(Boolean).map((block, i) => <p key={i}>{inline(block.replace(/^#{1,4}\s+/gm, ''))}</p>)

/** Staff ask as a resident would and see the real answer, with the text behind it alongside.
 *  `scope` is a version that is not live yet; without it the bot answers exactly as residents see it. */
export default function TryBot({ active, scope, docs, drafts, canChat, reading, asked, onAsked, onScope, onOpen, onAdd }) {
  const [turns, setTurns] = useState([])
  const [picked, setPicked] = useState(null)
  const [question, setQuestion] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [unanswered, setUnanswered] = useState(null)
  const [ideas, setIdeas] = useState({})
  const session = useRef(crypto.randomUUID())
  const lock = useRef(false)
  const run = useRef(0)
  const log = useRef(null)
  const input = useRef(null)
  const scopeId = scope?.id || ''

  function restart() { run.current++; lock.current = false; session.current = crypto.randomUUID(); setTurns([]); setPicked(null); setError(''); setBusy(false) }
  const lastScope = useRef(scopeId)
  useEffect(() => { if (lastScope.current !== scopeId) { lastScope.current = scopeId; restart() } }, [scopeId])
  useEffect(() => { if (active) { read('/kb/unanswered', {}).then(result => setUnanswered(result.questions)).catch(() => setUnanswered([])); input.current?.focus({ preventScroll: true }) } }, [active])
  // Ready-made questions come from the version being tried, or from the document that went live last.
  const newestLive = (docs || []).filter(doc => doc.status === 'published').flatMap(doc => newestFirst(doc.versions).filter(version => version.status === 'published')).sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)))[0]?.id
  const ideasFrom = scopeId || newestLive || ''
  useEffect(() => { if (active && ideasFrom && !ideas[ideasFrom]) read('/kb/review', { version_id: ideasFrom }).then(result => setIdeas(previous => ({ ...previous, [ideasFrom]: sampleQuestions(result) }))).catch(() => {}) }, [active, ideasFrom, ideas])
  const taken = useRef(null) // React may run an effect twice; a question sent here is asked once
  useEffect(() => { if (active && asked && taken.current !== asked) { taken.current = asked; onAsked(); if (lock.current) setQuestion(asked.text); else ask(asked.text) } }) // runs after a change of version has cleared the conversation
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight }, [turns, busy, error])

  /** The same question answered from what is live, shown under the answer from the unpublished version. */
  async function compare(at) {
    if (lock.current) return
    lock.current = true
    const mine = ++run.current
    setBusy(true); setError('')
    try {
      const result = await documentRequest('/chatbot/message', { question: turns[at - 1].text, session_id: crypto.randomUUID() })
      if (result.status === 'service_failure') throw new Error('The bot could not finish this answer.')
      if (run.current === mine) setTurns(previous => previous.map((turn, i) => i === at ? { ...turn, live: { text: withoutSources(relatedTopicReply(result.answer).text), missing: Boolean(result.unanswered) } } : turn))
    } catch (failure) { if (run.current === mine) setError(failure.message) }
    finally { if (run.current === mine) { lock.current = false; setBusy(false) } }
  }
  async function ask(text, again = false) {
    const wanted = text.trim()
    if (!wanted || lock.current) return
    lock.current = true
    const mine = ++run.current
    setBusy(true); setError(''); setQuestion('')
    if (!again) setTurns(previous => [...previous, { role: 'user', text: wanted }])
    try {
      let turn
      if (canChat) {
        const result = await documentRequest('/chatbot/message', { question: wanted, session_id: session.current, ...(scopeId ? { version_id: scopeId } : {}) })
        if (result.status === 'service_failure') throw new Error('The bot could not finish this answer.')
        const reply = relatedTopicReply(result.answer)
        turn = { role: 'bot', text: withoutSources(reply.text), sources: result.sources || [], next: [...new Set([...reply.topics, ...(result.suggestions || [])])].slice(0, 4), missing: Boolean(result.unanswered) }
      } else {
        const found = (await documentRequest('/kb/try', { question: wanted })).results.filter(row => row.passes)
        turn = { role: 'bot', text: found.length ? 'The bot would answer from this text.' : 'The documents do not cover this.', sources: found.map((row, i) => ({ id: i + 1, filename: row.document, page: row.page, excerpt: row.text, ...row })), next: [], missing: !found.length }
      }
      if (run.current !== mine) return
      setTurns(previous => { setPicked(previous.length); return [...previous, turn] })
    } catch (failure) { if (run.current === mine) setError(failure.message) }
    finally { if (run.current === mine) { lock.current = false; setBusy(false) } }
  }
  const answer = turns[picked]
  const lastQuestion = [...turns].reverse().find(turn => turn.role === 'user')?.text
  return <div className="kb-try">
    <section className="kb-chat" aria-label="Conversation">
      <header>
        {canChat && drafts.length > 0 ? <select aria-label="Answer from" value={scopeId} onChange={event => onScope(event.target.value || null)}>
          <option value="">What residents see now</option>
          {drafts.map(({ doc, version }) => <option key={version.id} value={version.id}>{doc.title}, version {version.version_no} (not live)</option>)}
        </select> : <strong>What residents see now</strong>}
        <button type="button" className="kb-link" disabled={!turns.length} onClick={() => { restart(); input.current?.focus() }}>Start over</button>
      </header>
      <div className="kb-chat-log" ref={log} aria-live="polite">
        {turns.map((turn, i) => turn.role === 'user' ? <p key={i} className="kb-ask">{turn.text}</p> : <div key={i} className={`kb-reply ${turn.missing ? 'is-missing' : ''} ${picked === i ? 'is-picked' : ''}`}>
          <Answer text={turn.text} />
          {turn.live && <div className="kb-live-answer"><strong>Residents see now</strong><Answer text={turn.live.text} /></div>}
          {(turn.sources.length > 0 && picked !== i || scopeId && !turn.live || turn.missing && canChat) && <div className="kb-reply-actions">
            {turn.sources.length > 0 && picked !== i && <button type="button" className="kb-link" onClick={() => setPicked(i)}>Show source</button>}
            {scopeId && !turn.live && <button type="button" className="kb-link" disabled={busy} onClick={() => compare(i)}>Compare with live</button>}
            {turn.missing && canChat && <button type="button" className="kb-link" disabled={Boolean(reading)} onClick={onAdd}>Add a document</button>}
          </div>}
          {i === turns.length - 1 && turn.next.length > 0 && <div className="kb-next">{turn.next.map(text => <button type="button" key={text} disabled={busy} onClick={() => ask(text)}>{text}</button>)}</div>}
        </div>)}
        {busy && <div className="kb-typing" role="status" aria-label="The bot is answering"><i /><i /><i /></div>}
        {error && <div className="kb-problem" role="alert">{error} <button type="button" className="kb-link" onClick={() => ask(lastQuestion || '', true)}>Try again</button></div>}
        {!turns.length && !busy && <div className="kb-chat-start"><p>Ask as a resident would</p>{ideasFrom && !ideas[ideasFrom] && <LineSkeletons label="Loading questions" />}{ideas[ideasFrom]?.length > 0 && <div className="kb-next">{ideas[ideasFrom].map(text => <button type="button" key={text} disabled={Boolean(reading)} onClick={() => ask(text)}>{text}</button>)}</div>}</div>}
      </div>
      <form onSubmit={event => { event.preventDefault(); ask(question) }}>
        <input ref={input} type="text" value={question} maxLength={500} disabled={Boolean(reading)} aria-label="Question" placeholder={reading ? 'Available when the document is ready' : 'Magkano ang barangay clearance?'} onChange={event => setQuestion(event.target.value)} />
        <button type="submit" className="kb-button is-primary" disabled={busy || Boolean(reading) || !question.trim()}>Ask</button>
      </form>
    </section>
    <aside className="kb-behind">
      {answer && <section aria-label="Sources"><h3>{answer.sources.length ? 'Where this came from' : 'No source'}</h3>
        {answer.sources.map((source, i) => <article key={i}><header><strong>{source.heading || source.filename}</strong>{source.heading && <span>{source.filename}{source.page ? `, page ${source.page}` : ''}</span>}</header>
          {chunkParagraphs(withoutTitle(source)).slice(0, 4).map((text, j) => <p key={j}>{text}</p>)}
          {source.document_id && <button type="button" className="kb-link" onClick={() => onOpen(source)}>Open section</button>}</article>)}</section>}
      {unanswered === null && <section><h3>Residents asked, no answer</h3><LineSkeletons label="Loading unanswered questions" /></section>}
      {unanswered?.length > 0 && <section aria-label="Unanswered questions"><h3>Residents asked, no answer</h3>
        <ul>{unanswered.map(row => <li key={row.question}><button type="button" disabled={busy || Boolean(reading)} onClick={() => ask(row.question)}><span>{row.question}</span>{row.times > 1 && <small>{row.times}×</small>}</button></li>)}</ul></section>}
      {!answer && unanswered?.length === 0 && <p className="kb-quiet">No unanswered questions</p>}
    </aside>
  </div>
}
