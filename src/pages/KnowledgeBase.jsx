import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { can } from '../config/permissions'
import { documentRequest, filePayload } from '../lib/documentAdmin'
import { documentState } from '../lib/knowledgeReview'
import AddDocument from '../components/knowledge/AddDocument'
import DocumentReview from '../components/knowledge/DocumentReview'
import Library from '../components/knowledge/Library'
import TryBot from '../components/knowledge/TryBot'
import './KnowledgeBase.css'

/** Two places: Documents (a list that opens one document) and Try the bot. The address holds where you are, so Back works. */
export default function KnowledgeBase() {
  const { user } = useAuth()
  const { showToast } = useToast()
  const canAdd = can(user?.role, 'knowledgeBase', 'update')
  const canApprove = can(user?.role, 'knowledgeBase', 'approve')
  const [params, setParams] = useSearchParams()
  const trying = ['try', 'chat', 'configuration'].includes(params.get('view'))
  const [tried, setTried] = useState(trying)
  const [docs, setDocs] = useState(null)
  const [percent, setPercent] = useState(null) // { title, percent } of the upload the document service is reading, whoever started it
  const [error, setError] = useState('')
  const [reading, setReading] = useState('') // the name of the document being uploaded, if any
  const [adding, setAdding] = useState(null)
  const [edits, setEdits] = useState({}) // unsaved corrections, kept while moving between sections, documents and the bot

  const load = useCallback(() => documentRequest('/kb/documents', {}).then(result => { setDocs(result.documents); setPercent(result.reading || null); setError('') }).catch(failure => setError(failure.message)), [])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (trying) setTried(true) }, [trying])
  const processing = Boolean(reading) || docs?.some(doc => documentState(doc).state === 'processing')
  useEffect(() => { if (!processing) return; const timer = setInterval(load, 5000); return () => clearInterval(timer) }, [processing, load])
  const unsaved = Object.keys(edits).length > 0
  useEffect(() => { if (!unsaved && !reading) return; const warn = event => event.preventDefault(); window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn) }, [unsaved, reading])
  const [asked, setAsked] = useState(null) // a question sent to Try the bot from a document

  const go = useCallback((next, replace = false) => setParams(Object.fromEntries(Object.entries(next).filter(([, value]) => value)), { replace }), [setParams])
  const docId = params.get('doc')
  const goInDocument = useCallback((next, replace) => go({ doc: docId, ...next }, replace), [go, docId])
  const doc = docs?.find(item => item.id === docId)
  const drafts = useMemo(() => (docs || []).filter(item => item.status !== 'archived').flatMap(item => item.versions.filter(version => version.status === 'ready' || (version.status === 'superseded' && version.id === params.get('version'))).map(version => ({ doc: item, version }))), [docs, params])
  const scope = drafts.find(({ version }) => version.id === params.get('version'))?.version || null
  const lastScope = useRef(null) // kept while looking at a document, so the conversation is still there on return
  useEffect(() => { if (trying) lastScope.current = scope }, [trying, scope])

  function choose(files, into = null) {
    if (files.length > 1) return showToast('Please add one document at a time.', 'error')
    if (files[0] && !/\.(pdf|txt)$/i.test(files[0].name)) return showToast('Please choose a PDF or TXT file.', 'error')
    if (files[0]) setAdding({ file: files[0], into })
  }
  function pickFor(target) {
    const picker = Object.assign(document.createElement('input'), { type: 'file', accept: '.pdf,.txt,application/pdf,text/plain' })
    picker.onchange = () => choose([...picker.files], target)
    picker.click()
  }
  async function add(file, title) {
    setAdding(null)
    if (reading) return
    setReading(title)
    if (docId || trying) go({})
    let problem = ''
    try { await documentRequest('/kb/index', { ...await filePayload(file), title }) }
    catch (failure) { problem = failure.message }
    await load()
    setReading('')
    showToast(problem || `${title} is ready to review`, problem ? 'error' : 'success')
  }
  const back = () => { go({}); load() }

  return <div className="kb">
    <nav className="kb-places" aria-label="Barangay Bot">
      <button type="button" aria-current={trying ? undefined : 'page'} onClick={() => trying || docId ? back() : null}>Documents</button>
      <button type="button" aria-current={trying ? 'page' : undefined} onClick={() => { if (!trying) go({ view: 'try', version: lastScope.current?.id }) }}>Try the bot</button>
    </nav>
    {error && docs && <p className="kb-problem" role="alert">{error} <button type="button" className="kb-link" onClick={load}>Try again</button></p>}
    {!trying && (!docs ? (error ? <div className="kb-empty" role="alert"><strong>{error}</strong><button type="button" className="kb-button" onClick={load}>Try again</button></div> : <div className="kb-loading" role="status" aria-label="Loading"><i /><i /><i /></div>)
      : doc ? <DocumentReview key={doc.id} doc={doc} versionId={params.get('v')} sectionId={params.get('s')} canApprove={canApprove} canAdd={canAdd} reading={reading} edits={edits} setEdits={setEdits}
        onGo={goInDocument} onBack={back} onChanged={load} onUpload={() => pickFor(doc)} onTry={(version, question) => { if (question) setAsked({ text: question }); go({ view: 'try', version: version.status === 'published' ? null : version.id }) }} />
      : <Library docs={docs} reading={reading} percent={percent} canAdd={canAdd} onOpen={item => go({ doc: item.id })} onFile={choose} />)}
    {tried && <div hidden={!trying}><TryBot active={trying} scope={trying ? scope : lastScope.current} docs={docs} drafts={drafts} canChat={canAdd} reading={reading} asked={asked} onAsked={() => setAsked(null)} onAdd={() => pickFor(null)}
      onScope={version => go({ view: 'try', version }, true)} onOpen={source => go({ doc: source.document_id, v: source.version_id, s: source.section_id })} /></div>}
    {adding && <AddDocument {...adding} docs={docs} onAdd={add} onClose={() => setAdding(null)} />}
  </div>
}
