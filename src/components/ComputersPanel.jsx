import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import ConfirmDialog from './ConfirmDialog'
import { ChevronDown, Plus, RotateCw } from 'lucide-react'
import Modal from './Modal'
import '@fontsource-variable/geist'
import { Card, Empty, Tabs } from '../pages/BarangayBotParts'
import '../pages/BarangayBot.css'
import './ComputersPanel.css'
import { STEPS, addressAnswers, firstFailed, minutesText, evidenceLines, nameList, problems, runCheck, speed, staffTest, verdict } from './connectionCheck'

// Phase 2: host computers that serve the Barangay-Bot. Each computer joins with
// a one-time code and reports its health every ~20 seconds (bb_node_heartbeat).
const NODE_COLUMNS = 'id,node_number,name,status,app_version,models,health,machine,request_count,created_at,last_seen,revoked_at'

// The database issues the number; this is the same format the Services App shows.
const displayId = (number) => number
  ? `HOST-${String(Math.floor(number / 10000)).padStart(4, '0')}-${String(number % 10000).padStart(4, '0')}`
  : 'Not assigned'
const ONLINE_WINDOW_MS = 60_000
const REFRESH_MS = 3_000
const PREVIOUS_KEY = 'bb-previous-gateway-address'
const HISTORY_KEY = 'bb-connection-checks'
const readHistory = () => { try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]') } catch { return [] } }
const SERVICE_LABELS = { gateway: 'Connection', whisper: 'Voice', ollama: 'AI', bot: 'Chatbot' }
const TAGS = { green: 'ok', orange: 'warn', red: 'bad', gray: 'plain' }

function relativeTime(value) {
  if (!value) return 'Never'
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000))
  if (seconds < 60) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'} ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)} ${Math.round(seconds / 60) === 1 ? 'minute' : 'minutes'} ago`
  if (seconds < 86400) return `${Math.round(seconds / 3600)} ${Math.round(seconds / 3600) === 1 ? 'hour' : 'hours'} ago`
  return new Date(value).toLocaleString([], { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

function nodeState(node) {
  if (node.status === 'revoked') return { label: 'Revoked', color: 'gray' }
  const fresh = node.last_seen && Date.now() - new Date(node.last_seen).getTime() < ONLINE_WINDOW_MS
  if (!fresh) return { label: 'Offline', color: 'red' }
  return node.health?.ready ? { label: 'Online', color: 'green' } : { label: 'Needs attention', color: 'orange' }
}

// The models a computer needs are the ones its own app reports using, so this
// check cannot go out of date. ":latest" is ignored, so bge-m3 matches bge-m3:latest.
function modelMismatch(node) {
  const bare = (name) => String(name).replace(/:latest$/, '')
  const installed = (node.models?.installed || []).map(bare)
  if (!installed.length) return []
  return [node.models?.chat, node.models?.embedding].filter(Boolean).filter((name) => !installed.includes(bare(name)))
}

// The Services App reports 'Build 20270102172400' (year, month, day, hour, minute, second). Show the date, with the number small so builds can be compared.
function Version({ value }) {
  const match = /^Build (\d{4})(\d\d)(\d\d)(\d\d)(\d\d)\d\d$/.exec(value || '')
  if (!match) return value || 'Not reported'
  const [, year, month, day, hour, minute] = match
  const when = new Date(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute))
  return <>{when.toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' })}, {when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}<small>{value.slice(6)}</small></>
}

// What one computer says about itself, in plain words. "Answering residents" is said only when the connection and the chatbot really run.
function describe(node) {
  const state = nodeState(node)
  const live = state.label === 'Online' || state.label === 'Needs attention'
  const services = Object.entries(SERVICE_LABELS).filter(([key]) => key !== 'bot' || node.health?.bot !== undefined)
  const off = live ? services.filter(([key]) => node.health?.[key] !== 'online').map(([, label]) => label) : []
  const seen = relativeTime(node.last_seen).replace(/^(\d+ \w+ ago|Never)$/, (text) => text.toLowerCase())
  const serving = live && node.health?.gateway === 'online' && (node.health?.bot === undefined || node.health.bot === 'online')
  let say, rest
  if (state.label === 'Revoked') { say = 'Access revoked'; rest = 'This computer no longer serves residents.' }
  else if (state.label === 'Offline') { say = 'Not reporting'; rest = `Last seen ${seen}.` }
  else if (serving) { say = 'Answering residents'; rest = `Checked in ${seen}.` }
  else { say = 'Needs attention'; rest = off.length ? `${off.join(' and ')} ${off.length === 1 ? 'is' : 'are'} not running. Please start ${off.length === 1 ? 'it' : 'them'} in the Services App.` : `Checked in ${seen}.` }
  return { state, live, services, off, say, rest, missing: node.status === 'active' ? modelMismatch(node) : [] }
}

function friendlyError(error) {
  const message = error?.message || String(error || '')
  if (/permission denied|not authorized|only a system administrator/i.test(message)) {
    return 'Only a System Administrator can manage host computers.'
  }
  if (/bb_service_nodes|bb_admin_gateway_config|does not exist|schema cache/i.test(message)) {
    return 'The host computer records have not been set up. Please apply migration 20261213000400_service_nodes.sql.'
  }
  return message || 'An unexpected error occurred. Please try again.'
}

const ENGLISH = { ask: 'Close without saving?', go: 'Close', stay: 'Keep working' }

// Online computers first, then the most recently seen
const byPresence = (a, b) => {
  const online = (n) => (n.status === 'active' && nodeState(n).label === 'Online' ? 1 : 0)
  return online(b) - online(a) || new Date(b.last_seen || 0) - new Date(a.last_seen || 0)
}

export default function ComputersPanel() {
  const [nodes, setNodes] = useState([])
  const [config, setConfig] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [actionError, setActionError] = useState('')
  const [addError, setAddError] = useState('')
  const [tab, setTab] = useState('computers')
  const [addOpen, setAddOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [issued, setIssued] = useState(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [gatewayDraft, setGatewayDraft] = useState('')
  const [editing, setEditing] = useState(false)
  const [toggled, setToggled] = useState({}) // what the person opened or closed; an online computer starts open
  const [rename, setRename] = useState(null)
  const [renameError, setRenameError] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [addressError, setAddressError] = useState('')
  const [addressCopied, setAddressCopied] = useState(false)
  const [gatewayNotice, setGatewayNotice] = useState('')
  const [updated, setUpdated] = useState(null)
  const [refreshing, setRefreshing] = useState(false)
  const [check, setCheck] = useState(null) // { running, at, result }
  const [force, setForce] = useState(false)
  const [history, setHistory] = useState(readHistory)
  const [askOpen, setAskOpen] = useState(false)
  const [openRow, setOpenRow] = useState(null)
  const [view, setView] = useState('checks')
  const [fit, setFit] = useState(200) // rows that fit whole in the table; the rest are one press away
  const [showAll, setShowAll] = useState(false)
  const tableRef = useRef(null)
  const nodesRef = useRef([])
  const [ask, setAsk] = useState({ text: '', examples: null, busy: false, result: null, error: '', notLive: false })
  const [picked, setPicked] = useState(null) // an address chosen to test instead of the one in use
  const [stepBusy, setStepBusy] = useState(null) // 'address' or 'status' while one step is being checked
  const [historyCopied, setHistoryCopied] = useState(false)
  const [previous, setPrevious] = useState(() => { try { return localStorage.getItem(PREVIOUS_KEY) || '' } catch { return '' } })
  const mounted = useRef(true)

  // Show only whole rows. The table measures its own height and rows are a fixed height.
  const measured = Boolean(tableRef.current)
  useEffect(() => {
    const box = tableRef.current
    if (!box || typeof ResizeObserver === 'undefined') return undefined
    const measure = () => setFit(Math.max(3, Math.floor((box.clientHeight - 32) / 44)))
    const watcher = new ResizeObserver(measure)
    watcher.observe(box)
    measure()
    return () => watcher.disconnect()
  }, [tab, view, history.length, measured])

  useEffect(() => { nodesRef.current = nodes }, [nodes])

  const load = useCallback(async () => {
    const [nodeResult, configResult] = await Promise.all([
      supabase.from('bb_service_nodes').select(NODE_COLUMNS).order('created_at', { ascending: true }),
      supabase.rpc('bb_admin_gateway_config'),
    ])
    if (!mounted.current) return
    const problem = nodeResult.error || configResult.error
    setError(problem ? friendlyError(problem) : '')
    if (!nodeResult.error) setNodes(nodeResult.data || [])
    if (!configResult.error) {
      setConfig(configResult.data || {})
    }
    setUpdated(new Date())
    setLoading(false)
  }, [])

  const refresh = async () => {
    setRefreshing(true)
    await Promise.all([load(), new Promise((done) => setTimeout(done, 450))])
    if (mounted.current) setRefreshing(false)
  }

  useEffect(() => {
    mounted.current = true
    load()
    const timer = setInterval(load, REFRESH_MS)
    return () => { mounted.current = false; clearInterval(timer) }
  }, [load])

  const createCode = async (event) => {
    event.preventDefault()
    if (!newName.trim()) return
    setBusy(true)
    setAddError('')
    const { data, error: rpcError } = await supabase.rpc('bb_node_create_enrollment_code', { p_node_name: newName.trim() })
    setBusy(false)
    if (rpcError) { setAddError(friendlyError(rpcError)); return }
    const row = Array.isArray(data) ? data[0] : data
    setIssued({ code: row?.code, expiresAt: row?.expires_at, name: newName.trim() })
  }

  const closeAdd = () => {
    setAddOpen(false); setIssued(null); setNewName(''); setCopied(false); setAddError('')
  }

  const copyCode = async () => {
    try { await navigator.clipboard.writeText(issued.code); setCopied(true) } catch { setCopied(false) }
  }

  const runConfirmed = async () => {
    if (!confirm) return
    const fn = confirm.kind === 'revoke' ? 'bb_node_revoke' : 'bb_node_remove'
    const { error: rpcError } = await supabase.rpc(fn, { p_node_id: confirm.node.id })
    setConfirm(null)
    setActionError(rpcError ? friendlyError(rpcError) : '')
    load()
  }

  const saveName = async (event) => {
    event.preventDefault()
    const name = rename.name.trim()
    if (!name) return
    setRenaming(true)
    setRenameError('')
    const { error: rpcError } = await supabase.rpc('bb_node_rename', { p_node_id: rename.id, p_name: name })
    if (rpcError) {
      setRenameError(/bb_node_rename/.test(rpcError.message || '')
        ? 'Renaming has not been set up in the database. Please apply migration 20261214000100_rename_service_node.sql.'
        : friendlyError(rpcError))
    } else {
      await load()
      setRename(null)
    }
    setRenaming(false)
  }

  const address = config?.gateway_url || ''
  const nextAddress = gatewayDraft.trim()
  const addressProblem = nextAddress && !/^https:\/\/[^\s/]+\.[^\s]+$/i.test(nextAddress)
    ? 'Please enter a complete address beginning with https://'
    : ''
  const canSave = Boolean(nextAddress) && !addressProblem && nextAddress !== address

  const startEditing = (value) => { setForce(false); setGatewayDraft(typeof value === 'string' ? value : address); setGatewayNotice(''); setAddressError(''); setEditing(true) }
  const stopEditing = () => setEditing(false)
  const stopRename = () => { setRename(null); setRenameError('') }

  const saveGateway = async (event) => {
    event.preventDefault()
    if (!canSave) return
    setSaving(true)
    setAddressError('')
    if (!force) {
      const reach = await addressAnswers(nextAddress)
      if (!reach.up) {
        setAddressError('Nothing answers at this address. If it is wrong, residents cannot reach the chatbot. Select Save anyway to keep it.')
        setForce(true)
        setSaving(false)
        return
      }
    }
    const { error: rpcError } = await supabase.rpc('bb_set_gateway_config', {
      p_gateway_url: nextAddress,
      p_expected_models: config?.expected_models || null,
    })
    if (rpcError) {
      setAddressError(friendlyError(rpcError))
    } else {
      if (address) { try { localStorage.setItem(PREVIOUS_KEY, address); setPrevious(address) } catch { /* private browsing */ } }
      setCheck(null)
      await load()
      setEditing(false)
      setGatewayNotice('The address has been saved. Host computers will apply it the next time their services start.')
    }
    setSaving(false)
  }

  const target = picked && picked !== address ? picked : address
  const testingOther = Boolean(target) && target !== address

  const selectTarget = (value) => { if (check?.running || stepBusy) return; setPicked(value === address ? null : value); setCheck(null) }

  // Check one step on its own. The voice and AI steps come from the same status request as the chatbot step, so they refresh together.
  const checkStep = async (group) => {
    if (!target || check?.running || stepBusy) return
    setStepBusy(group)
    let part
    if (group === 'address') {
      const reach = await addressAnswers(target)
      part = { address: reach.up ? { state: 'ok', ms: reach.ms, say: 'The address answers.' } : { state: 'bad', ms: reach.ms, say: 'Nothing answers at this address. Please check that it is correct and that a host computer is online.' } }
    } else {
      const { data } = await supabase.auth.getSession()
      const full = await runCheck(target, data?.session?.access_token)
      part = { address: full.address, gateway: full.gateway, voice: full.voice, ai: full.ai }
    }
    if (mounted.current) { setCheck((now) => ({ running: false, at: new Date(), snap: now?.snap, result: { ...(now?.result || {}), ...part } })); setStepBusy(null) }
  }

  // A real question through the public address, run as a staff test. Only when the person presses Ask.
  const staffCall = async (body) => {
    const { data } = await supabase.auth.getSession()
    return staffTest(target, data?.session?.access_token, body)
  }
  const openAsk = async () => {
    if (ask.examples || !target) return
    const reply = await staffCall({ action: 'examples' })
    if (!mounted.current) return
    if (reply.status === 200) setAsk((now) => ({ ...now, examples: reply.data?.questions || [] }))
    else if (reply.notLive) setAsk((now) => ({ ...now, notLive: true }))
    else setAsk((now) => ({ ...now, examples: [], error: reply.data?.error || '' }))
  }
  const askBot = async (text) => {
    const question = (text ?? ask.text).trim()
    if (question.length < 5 || ask.busy || !target) return
    setAsk((now) => ({ ...now, text: question, busy: true, result: null, error: '' }))
    const reply = await staffCall({ action: 'ask', question })
    if (!mounted.current) return
    if (reply.status === 200 && reply.data?.answer) setAsk((now) => ({ ...now, busy: false, result: reply.data }))
    else setAsk((now) => ({ ...now, busy: false, notLive: reply.notLive || now.notLive, error: reply.notLive ? '' : reply.data?.error || 'The question could not be sent. Please try again.' }))
  }

  const startCheck = async () => {
    if (!target || check?.running || stepBusy) return
    setCheck({ running: true, at: null, result: null })
    const { data } = await supabase.auth.getSession()
    const result = await runCheck(target, data?.session?.access_token)
    // Which computers were online at this moment, and any service a computer itself reports as off. This does not say which computer answered.
    const live = nodesRef.current.filter((item) => item.status === 'active' && ['Online', 'Needs attention'].includes(nodeState(item).label))
    const online = live.map((item) => item.name)
    const stopped = live.map((item) => ({ name: item.name, services: Object.entries(SERVICE_LABELS).filter(([key]) => item.health?.[key] && item.health[key] !== 'online').map(([, label]) => label) })).filter((item) => item.services.length)
    const total = nodesRef.current.filter((item) => item.status === 'active').length
    const snap = { online, stopped, total }
    if (testingOther) { if (mounted.current) setCheck({ running: false, at: new Date(), result, snap }); return } // a test of another address is not added to Recent checks
    const said = verdict(result)
    const entry = { at: Date.now(), tone: said.tone, failed: firstFailed(result), address: result.address?.ms ?? null, gateway: result.gateway?.ms ?? null, online, stopped, total, proof: evidenceLines(result) }
    const next = [entry, ...readHistory()].slice(0, 200)
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)) } catch { /* private browsing */ }
    if (mounted.current) { setHistory(next); setCheck({ running: false, at: new Date(), result, snap }) }
  }

  const copyHistory = async () => {
    const name = Object.fromEntries(STEPS.map(([id, label]) => [id, label]))
    const when = (value) => new Date(value).toLocaleString()
    const found = problems(history)
    const rows = history.map((item) => {
      const issue = found.find((entry) => entry.members.includes(item.at))
      return [when(item.at), item.tone === 'ok' ? 'Passed' : item.tone === 'warn' ? 'Partly working' : 'Failed', item.failed ? name[item.failed] : '', item.address ?? '', item.gateway ?? '',
        issue ? `Problem ${issue.n}` : '', issue ? when(issue.start) : '', issue?.end ? when(issue.end) : issue ? 'Still open' : '', issue?.end ? issue.minutes : '', item.online ? `"${item.online.join('; ')}"` : '', `"${(item.stopped || []).map((entry) => `${entry.name}: ${entry.services.join(' and ')}`).join('; ')}"`, `"${(item.proof || []).join(' ')}"`].join(',')
    })
    try {
      await navigator.clipboard.writeText(['Time,Result,Failed step,Address ms,Chatbot ms,Problem,First failed,Passed again,Minutes between tests,Computers online,Service a computer reported off,Evidence', ...rows].join('\n'))
      setHistoryCopied(true); setTimeout(() => setHistoryCopied(false), 2000)
    } catch { /* clipboard blocked */ }
  }

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(address)
      setAddressCopied(true)
      setTimeout(() => setAddressCopied(false), 2000)
    } catch { setGatewayNotice('The address could not be copied. Please select and copy it manually.') }
  }

  const total = nodes.filter((item) => item.status === 'active').length
  // A computer that is reporting with a service off is still online; it needs attention
  const reporting = nodes.filter((item) => item.status === 'active' && ['Online', 'Needs attention'].includes(nodeState(item).label))
  const onlineCount = reporting.length
  const attentionCount = reporting.filter((item) => nodeState(item).label === 'Needs attention').length
  const tabs = [['computers', 'Computers'], ['connection', 'Connection settings']]

  return (
    <div className="bb-page bb-theme hosts"><div className="bb-frame">
      <header className="bb-top">
        <div><h2>Computers</h2><p>The computers that answer residents. Each reports its own health.</p></div>
        <div className="bb-top-actions"><button type="button" className="bb-btn main" onClick={() => setAddOpen(true)}><Plus size={16} aria-hidden="true" />Add computer</button></div>
      </header>
      <div className="bb-bar">
        <Tabs items={tabs} value={tab} onChange={setTab} label="Computers sections" />
        <div className="bb-meta">
          <div className="bb-status">
            <div className="bb-state" role="status">{!loading && <span className={`bb-live ${onlineCount ? '' : 'off'}`}><i aria-hidden="true" />{onlineCount} of {total} online{attentionCount > 0 && `, ${attentionCount} ${attentionCount === 1 ? "needs" : "need"} attention`}</span>}{updated && <time className="bb-when">Updated {updated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>}</div>
            <button type="button" className="bb-round" onClick={refresh} disabled={refreshing} aria-label="Refresh"><RotateCw size={16} className={refreshing ? 'spin' : undefined} aria-hidden="true" /></button>
          </div>
        </div>
      </div>

      <div className="bb-view" id="bb-view" role="tabpanel" aria-labelledby={`bb-tab-${tab}`} key={tab}>
        {(actionError || error) && <p role="alert" className="bb-note bad hosts-alert">{actionError || error}</p>}

        {tab === 'computers' && (loading
          ? <div className="bb-board work single"><Card className="bb-list main"><div role="status"><Empty title="Checking">Looking for registered computers.</Empty></div></Card></div>
          : nodes.length === 0
            ? <div className="bb-board work single"><Card className="bb-list main"><Empty title="No computers yet">Select Add computer, then enter the code in the Services App on that computer under Setup &gt; This computer.</Empty></Card></div>
            : <div className="bb-board work">
              <Card className="bb-list main hosts-library">
                <div className="bb-list-head"><h3>Computers</h3></div>
                <div className="hosts-rows">
                  {[...nodes].sort(byPresence).map((node) => {
                    const info = describe(node)
                    const opened = toggled[node.id] ?? info.state.label === 'Online'
                    const installed = node.models?.installed || []
                    const lead = info.state.label === 'Online'
                    return (
                      <article key={node.id} className={`hosts-row${lead ? ' on' : ''}`}>
                        <div className="hosts-top">
                          <span className={`bb-tag ${info.state.label === 'Offline' ? 'plain' : TAGS[info.state.color]}`}>{info.state.label}</span>
                          {node.machine?.os && <span className="hosts-chip">{node.machine.os}</span>}
                          <div className="hosts-acts">
                            <button type="button" className="bb-btn small" onClick={() => { setRename({ id: node.id, name: node.name, was: node.name }); setRenameError('') }}>Rename</button>
                            <button type="button" className="hosts-more" aria-expanded={opened} aria-controls={`hosts-more-${node.id}`} onClick={() => setToggled((now) => ({ ...now, [node.id]: !opened }))}>Details<ChevronDown size={15} aria-hidden="true" /></button>
                          </div>
                        </div>
                        <div className="hosts-main">
                          <h4 title={node.name}>{node.name}</h4>
                          <p className="hosts-say"><strong>{info.say}</strong><span aria-hidden="true"> · </span>{info.rest}</p>
                        </div>
                        {info.missing.length > 0 && <p className="bb-note warn" role="status">Missing models: {info.missing.join(', ')}. Please install them in the Services App on this computer.</p>}
                        {opened && <div className="hosts-open" id={`hosts-more-${node.id}`}>
                          <dl className="hosts-facts">
                            <div><dt>Added</dt><dd>{node.created_at ? new Date(node.created_at).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : 'Not reported'}</dd></div>
                            <div><dt>App version</dt><dd><Version value={node.app_version} /></dd></div>
                            <div><dt>Computer ID</dt><dd><small>{displayId(node.node_number)}</small></dd></div>
                            <div><dt>AI models</dt><dd className="models">{installed.length > 0 ? installed.map((name) => <span className="bb-tag plain" key={name}>{name.replace(/:latest$/, '')}</span>) : 'Not reported'}</dd></div>
                            <div className="wide"><dt>Services</dt>{info.live
                              ? <dd><ul className="hosts-dots">{info.services.map(([key, label]) => {
                                const running = node.health?.[key] === 'online'
                                return <li key={key}><i className={`hosts-dot ${running ? 'green' : 'orange'}`} aria-hidden="true" />{label}{!running && <b>Stopped</b>}</li>
                              })}</ul></dd>
                              : <dd><small>Not reporting</small></dd>}</div>
                          </dl>
                          <div className="hosts-access">
                            <button type="button" onClick={() => setConfirm({ kind: node.status === 'active' ? 'revoke' : 'remove', node })} className="hosts-danger">{node.status === 'active' ? 'Revoke access' : 'Remove'}</button>
                          </div>
                        </div>}
                      </article>
                    )
                  })}
                </div>
              </Card>
              <aside>
                <button type="button" className="bb-drop hosts-add" onClick={() => setAddOpen(true)}><Plus size={20} aria-hidden="true" /><strong>Add a computer</strong><span>Create a code, then enter it in the Services App under Setup &gt; This computer.</span></button>
              </aside>
            </div>)}

        {tab === 'connection' && (() => {
          const complete = check?.result && STEPS.every(([id]) => check.result[id])
          const said = complete ? verdict(check.result) : null
          const running = check?.running
          const busyNow = running || Boolean(stepBusy)
          const names = Object.fromEntries(STEPS.map(([id, label]) => [id, label]))
          const found = problems(history)
          const open = found.find((issue) => !issue.end)
          const last = found[0]
          const failedSteps = STEPS.filter(([id]) => check?.result?.[id]?.state === 'bad')
          const snap = check?.snap
          const tagFor = { ok: 'ok', warn: 'warn', bad: 'bad' }
          const title = running ? 'Testing the connection'
            : said ? (testingOther ? (said.tone === 'bad' ? 'The previous address is not working' : 'The previous address works') : said.title)
              : testingOther ? 'Does the previous address still work?' : 'Can residents reach the chatbot?'
          const tagText = running ? 'Testing' : said ? (said.tone === 'ok' ? 'All good' : said.tone === 'warn' ? 'Partly working' : 'Needs attention') : 'Not tested'
          const lastText = last ? `${nameList(last.steps.map((id) => names[id])) || 'Not fully working'}, ${last.end ? `fixed after ${minutesText(last.minutes)}` : 'still open'}` : history.length > 1 ? `None in ${history.length} checks` : 'None so far'
          const whenText = (value) => new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
          const computersText = (snapshot) => !snapshot ? 'Not recorded' : snapshot.online.length === 0 ? 'None online' : snapshot.total ? `${snapshot.online.length} of ${snapshot.total} online` : `${snapshot.online.length} online`
          const happened = (item) => {
            const issue = found.find((entry) => entry.end === item.at)
            if (item.tone === 'ok') return issue ? `Passed again. The problem from ${whenText(issue.start)} is fixed, ${minutesText(issue.minutes)} between tests.` : 'Every step passed.'
            return `${item.failed ? names[item.failed] : 'The chatbot'} ${item.tone === 'warn' ? 'did not work' : 'failed'}.${(item.stopped || []).length ? ` ${item.stopped.map((entry) => `${entry.name} reported ${nameList(entry.services)} off.`).join(' ')}` : ''}`
          }
          const resultTag = (item) => item.tone === 'ok' ? ['ok', 'Passed'] : item.tone === 'warn' ? ['warn', 'Partly working'] : ['bad', 'Failed']
          const reportedBy = (issue) => {
            const seen = {}
            history.filter((item) => issue.failures.includes(item.at)).forEach((item) => (item.stopped || []).forEach((entry) => { seen[entry.name] = [...new Set([...(seen[entry.name] || []), ...entry.services])] }))
            return Object.entries(seen).map(([name, labels]) => `${name}: ${nameList(labels)} off`).join('; ')
          }
          const shownHistory = showAll ? history : history.slice(0, fit)
          return <div className="hosts-conn">
            <Card className="bb-list hosts-status">
              <div className="bb-list-head hosts-statushead">
                <span className={`bb-tag ${running ? 'plain' : said ? tagFor[said.tone] : 'plain'}`}>{tagText}</span>
                <div className="hosts-headtext"><h3>{title}</h3>{running ? <p>This takes a few seconds.</p> : !said ? <p>Run a test to find out. No question is sent to the chatbot, and nothing is changed.</p> : <p>Tested {check.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}<span aria-hidden="true"> · </span><span className={snap && (snap.online.length === 0 || snap.stopped?.length) ? 'warn' : undefined}>{computersText(snap)}{snap && snap.online.length > 0 ? (snap.stopped?.length ? `, ${snap.stopped.map((item) => `${item.name}: ${nameList(item.services)} off`).join('; ')}` : failedSteps.length ? `. ${nameList(snap.online)} ${snap.online.length > 1 ? 'report' : 'reports'} every service as running, but ${nameList(failedSteps.map(([, label]) => label))} did not pass the test` : ', all services running') : ''}</span>{testingOther && <><span aria-hidden="true"> · </span>Not added to Recent checks</>}</p>}</div>
                <div className="hosts-acts">
                  <button type="button" className="bb-btn small" aria-expanded={askOpen} onClick={() => { setAskOpen((now) => !now); openAsk() }}>Ask a real question</button>
                  <button type="button" className="bb-btn main small" onClick={startCheck} disabled={!target || busyNow}>{running ? 'Testing…' : check?.result ? 'Test again' : 'Run test'}</button>
                </div>
              </div>
              <div className="hosts-cells">
                {STEPS.map(([id, name, does]) => {
                  const item = check?.result?.[id]
                  const group = id === 'address' ? 'address' : 'status'
                  const testing = running || stepBusy === group
                  const state = testing ? 'testing' : item ? item.state : 'idle'
                  const text = testing ? 'Testing…' : state === 'ok' ? (item.ms != null ? `${speed(item.ms)}, ${item.ms} ms` : 'Running') : state === 'bad' ? 'Failed' : state === 'skipped' ? 'Not checked' : 'Not tested'
                  return <div key={id} className={`hosts-cell ${state}`} title={does}>
                    <i className={`hosts-dot ${state === 'ok' ? 'green' : state === 'bad' ? 'red' : 'gray'}`} aria-hidden="true" />
                    <div><h4>{name}</h4><p>{text}</p></div>
                    <button type="button" className="hosts-icon" onClick={() => checkStep(group)} disabled={!target || busyNow} aria-label={`${item ? 'Check again' : 'Check'}: ${name}`} title={`${item ? 'Check again' : 'Check'}: ${name}`}><RotateCw size={14} className={testing ? 'spin' : undefined} aria-hidden="true" /></button>
                  </div>
                })}
              </div>
              {failedSteps.length > 0 && !running && <div className="hosts-fails" role="alert">{open && !testingOther
                ? <p><strong>{nameList(failedSteps.map(([, label]) => label))} failed since {whenText(open.start)}.</strong> {open.failures.length === 1 ? 'One check has failed' : `${open.failures.length} checks have failed`} and none has passed since. {failedSteps.map(([id]) => check.result[id].say).join(' ')}</p>
                : failedSteps.map(([id, name]) => <p key={id}><strong>{name}</strong>{check.result[id].say}</p>)}</div>}
              {askOpen && <div className="hosts-ask">
                {ask.notLive
                  ? <p className="hosts-say">Not available yet. The gateway first needs the update that adds staff tests. Nothing has been sent.</p>
                  : <>
                    <p className="hosts-say">Sent through the public address as a staff test. It is not counted in residents' questions.</p>
                    {ask.examples?.length > 0 && <div className="hosts-chips">{ask.examples.map((item) => <button key={item} type="button" className="bb-btn small" disabled={ask.busy} onClick={() => askBot(item)}>{item}</button>)}</div>}
                    <form className="hosts-askform" onSubmit={(event) => { event.preventDefault(); askBot() }}>
                      <input value={ask.text} maxLength={300} placeholder="Choose a question above, or type one a resident would ask" aria-label="Question for the chatbot" onChange={(event) => setAsk((now) => ({ ...now, text: event.target.value }))} />
                      <button type="submit" className="bb-btn main small" disabled={ask.busy || ask.text.trim().length < 5 || !target}>{ask.busy ? 'Asking…' : 'Ask'}</button>
                    </form>
                    {ask.error && <p className="bb-note bad" role="alert">{ask.error}</p>}
                    {ask.result && <div className="hosts-answer" role="status">
                      <p className="hosts-answer-q">{ask.result.question}</p>
                      <p className="hosts-answer-a">{ask.result.answer}</p>
                      <p className="hosts-say">{ask.result.source ? `Source: ${ask.result.source}. ` : 'No document was named. '}Answered in {(ask.result.ms / 1000).toFixed(1)} seconds. Marked as a staff test.</p>
                    </div>}
                  </>}
              </div>}
              <div className="hosts-address">
                {previous && previous !== address
                  ? <div className="hosts-seg" role="group" aria-label="Address to check">
                    <button type="button" aria-pressed={!testingOther} onClick={() => selectTarget(address)}>In use</button>
                    <button type="button" aria-pressed={testingOther} onClick={() => selectTarget(previous)}>Previous</button>
                  </div>
                  : <span className="bb-tag ok">{address ? 'In use' : 'Not set'}</span>}
                <span className="hosts-url" title={target}>{loading ? 'Checking…' : !config ? 'Could not load' : !target ? 'Not set yet' : target.startsWith('https://') ? <><span>https://</span>{target.slice(8)}</> : target}</span>
                <span className="hosts-acts">
                  <button type="button" onClick={copyAddress} disabled={!address} className="bb-btn small">{addressCopied ? 'Copied' : 'Copy'}</button>
                  <button type="button" onClick={() => startEditing(testingOther ? target : undefined)} disabled={!config} className="bb-btn small">{testingOther ? 'Use this address' : address ? 'Edit' : 'Set'}</button>
                </span>
                {gatewayNotice && <p className="bb-note" role="status">{gatewayNotice}</p>}
              </div>
            </Card>


            <Card className="bb-list hosts-history">
              <div className="bb-list-head">
                <div className="hosts-headtext"><h3>Recent checks</h3>{history.length > 0 && !open && <p>Last problem: {lastText}.</p>}</div>
                <div className="hosts-acts">
                  {history.length > 0 && <div className="hosts-seg" role="group" aria-label="Show">
                    <button type="button" aria-pressed={view === 'checks'} onClick={() => setView('checks')}>All checks</button>
                    <button type="button" aria-pressed={view === 'problems'} onClick={() => setView('problems')}>Problems{found.length > 0 && <b>{found.length}</b>}</button>
                  </div>}
                  {history.length > 0 && <button type="button" className="bb-btn small" onClick={copyHistory} title="Copies every saved check. They are kept on this browser only.">{historyCopied ? 'Copied' : 'Copy list'}</button>}
                </div>
              </div>
              {history.length === 0
                ? <div className="hosts-empty"><Empty title="No checks yet">Each test you run is saved here, on this browser only, with the computers that were online.</Empty></div>
                : view === 'problems'
                  ? (found.length === 0
                    ? <div className="hosts-empty"><Empty title="No problems">Every saved check passed.</Empty></div>
                    : <div className="hosts-table" role="table" aria-label="Problems">
                      <div className="hosts-tr head prob" role="row"><span role="columnheader">Started</span><span role="columnheader">Status</span><span role="columnheader">What failed</span><span role="columnheader">Failed checks</span><span role="columnheader">Passed again</span></div>
                      {found.map((issue) => <div key={issue.n} className="hosts-tr prob" role="row">
                        <span>{whenText(issue.start)}</span>
                        <span className={`bb-tag ${issue.end ? 'ok' : 'bad'}`}>{issue.end ? 'Fixed' : 'Open'}</span>
                        <span>{nameList(issue.steps.map((id) => names[id])) || 'Not fully working'}<small>{reportedBy(issue)}</small></span>
                        <span>{issue.failures.length}</span>
                        <span>{issue.end ? `${minutesText(issue.minutes)} between tests` : 'Not yet'}</span>
                      </div>)}
                    </div>)
                  : <div className="hosts-table" role="table" aria-label="Recent checks" ref={tableRef}>
                    <div className="hosts-tr head" role="row"><span role="columnheader">Time</span><span role="columnheader">Result</span><span role="columnheader">What happened</span><span role="columnheader">Chatbot speed</span><span role="columnheader">Computers online</span><span /></div>
                    {shownHistory.map((item) => {
                      const [tone, label] = resultTag(item)
                      const opened = openRow === item.at
                      const snapshot = item.online ? { online: item.online, stopped: item.stopped || [], total: item.total } : null
                      return <div key={item.at} className={`hosts-entry${opened ? ' open' : ''}`} role="rowgroup">
                        <button type="button" className="hosts-tr" role="row" aria-expanded={opened} onClick={() => setOpenRow(opened ? null : item.at)}>
                          <span>{whenText(item.at)}</span>
                          <span className={`bb-tag ${tone}`}>{label}</span>
                          <span className="what">{happened(item)}</span>
                          <span className="c-speed">{item.gateway != null ? `${speed(item.gateway)}, ${item.gateway} ms` : '—'}</span>
                          <span className={`c-comp${snapshot && snapshot.online.length === 0 ? ' warn' : ''}`}>{snapshot ? (snapshot.online.length === 0 ? 'None online' : snapshot.online.length <= 2 ? snapshot.online.join(', ') : `${snapshot.online.length} online`) : 'Not recorded'}{snapshot?.stopped?.length > 0 && <small title="A computer reported a service off">Needs attention</small>}</span>
                          <ChevronDown size={15} aria-hidden="true" />
                        </button>
                        {opened && <div className="hosts-detail">
                          <p><b>Computers online</b>{snapshot ? `${computersText(snapshot)}${snapshot.online.length ? `: ${snapshot.online.join(', ')}` : ''}. ${snapshot.online.length === 0 ? 'No computer was reporting.' : snapshot.stopped?.length ? `Reported off: ${snapshot.stopped.map((entry) => `${entry.name}, ${nameList(entry.services)}`).join('; ')}.` : 'Every service on them was running.'} This does not say which computer answered.` : 'This check was saved before computers were recorded.'}</p>
                          <p><b>Speed</b>{item.address != null ? `Public address ${item.address} ms` : 'Public address not measured'}{item.gateway != null ? `, chatbot ${item.gateway} ms.` : ', chatbot not measured.'}</p>
                          {item.proof?.length > 0
                            ? <div className="hosts-proofbox"><b>Evidence</b>{item.proof.map((line) => <span key={line}>{line}</span>)}</div>
                            : <p><b>Evidence</b>No evidence was saved with this check.</p>}
                        </div>}
                      </div>
                    })}
                  </div>}
              {history.length > 0 && <p className="hosts-foot"><span>{history.filter((item) => item.tone === 'ok').length} of {history.length} saved checks passed. Saved on this browser only. Times between tests are not exact downtime.</span>{view === 'checks' && history.length > fit && <button type="button" onClick={() => setShowAll((now) => !now)}>{showAll ? 'Show fewer' : `Show all ${history.length}`}</button>}</p>}
            </Card>
          </div>
        })()}
      </div>

      <Modal open={editing} onClose={stopEditing} words={ENGLISH} closeLabel="Close" title="Edit gateway address" maxWidth="max-w-md bb-confirm">
        <form onSubmit={saveGateway}>
          <label htmlFor="gateway-url" className="hosts-label">Public gateway address</label>
          <input id="gateway-url" autoFocus value={gatewayDraft} onChange={(event) => { setGatewayDraft(event.target.value); setForce(false); setAddressError('') }} placeholder="https://name.ngrok-free.dev" className="hosts-input" aria-invalid={Boolean(addressProblem)} aria-describedby="gateway-help" />
          <p id="gateway-help" role={addressProblem || addressError ? 'alert' : undefined} className={`hosts-help ${addressProblem || addressError ? 'bad' : ''}`}>{addressProblem || addressError || 'The address must begin with https://'}</p>
          <p className="hosts-warning">The address is tested first. The mobile app and every host computer use it, so residents cannot reach the chatbot if it is wrong. Host computers apply a change the next time their services start.</p>
          <div className="ui-foot">
            <button type="button" onClick={stopEditing} className="ui-btn">Cancel</button>
            <button type="submit" disabled={saving || !canSave} className="ui-btn main">{saving ? 'Checking…' : force ? 'Save anyway' : 'Change address'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(rename)} onClose={stopRename} words={ENGLISH} closeLabel="Close" title="Rename computer" maxWidth="max-w-md bb-confirm">
        {rename && (
          <form onSubmit={saveName}>
            <label htmlFor="node-rename" className="hosts-label">Computer name</label>
            <input id="node-rename" autoFocus maxLength={60} value={rename.name} onChange={(event) => setRename({ ...rename, name: event.target.value })} className="hosts-input" />
            <p role={renameError ? 'alert' : undefined} className={`hosts-help ${renameError ? 'bad' : ''}`}>{renameError || 'A maximum of 60 characters is allowed.'}</p>
            <div className="ui-foot">
              <button type="button" onClick={stopRename} className="ui-btn">Cancel</button>
              <button type="submit" disabled={renaming || !rename.name.trim() || rename.name.trim() === rename.was} className="ui-btn main">{renaming ? 'Saving…' : 'Save name'}</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={addOpen} onClose={closeAdd} words={ENGLISH} closeLabel="Close" title={issued ? 'Enrollment code' : 'Add a host computer'} maxWidth="max-w-md bb-confirm">
        {!issued ? (
          <form onSubmit={createCode}>
            <label htmlFor="node-name" className="hosts-label">Computer name</label>
            <input id="node-name" autoFocus value={newName} maxLength={60} onChange={(event) => setNewName(event.target.value)} placeholder="Barangay Hall PC" className="hosts-input" />
            <p className="hosts-help">Register only computers controlled by the barangay, as they process residents’ conversations and voice recordings.</p>
            {addError && <p role="alert" className="hosts-help bad">{addError}</p>}
            <div className="ui-foot">
              <button type="button" onClick={closeAdd} className="ui-btn">Cancel</button>
              <button type="submit" disabled={busy || !newName.trim()} className="ui-btn main">{busy ? 'Creating…' : 'Create code'}</button>
            </div>
          </form>
        ) : (
          <div>
            <p className="hosts-help">On <strong>{issued.name}</strong>, open the BosesBantay Services App, proceed to <strong>Setup &gt; This computer</strong>, and enter the following code:</p>
            <p className="hosts-code">{issued.code}</p>
            <p className="hosts-help">This code may be used once and expires {issued.expiresAt ? new Date(issued.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'in 15 minutes'}. It will not be displayed again.</p>
            <div className="ui-foot">
              <button type="button" onClick={copyCode} className="ui-btn hosts-fixed"><span aria-live="polite">{copied ? 'Copied' : 'Copy code'}</span></button>
              <button type="button" onClick={closeAdd} className="ui-btn main">Done</button>
            </div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={runConfirmed}
        title={confirm?.kind === 'revoke' ? 'Revoke this computer?' : 'Remove this computer?'}
        message={confirm?.kind === 'revoke'
          ? `Revoking access stops ${confirm?.node.name} from serving residents and ends its use of the Ngrok token. It will be removed from service within approximately 20 seconds, and a new code is required to restore it. If the computer may have been stolen or misused, please also generate a new Ngrok token and replace bb_ngrok_authtoken in Supabase Vault.`
          : `${confirm?.node.name} will be permanently removed from this list.`}
        confirmLabel={confirm?.kind === 'revoke' ? 'Revoke' : 'Remove'}
        cancelLabel="Cancel"
        maxWidth="max-w-md bb-confirm"
      />
    </div></div>
  )
}
