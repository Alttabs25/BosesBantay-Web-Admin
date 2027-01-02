import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import ConfirmDialog from './ConfirmDialog'
import { ChevronDown, Plus, RotateCw } from 'lucide-react'
import Modal from './Modal'
import '@fontsource-variable/geist'
import { Card, Empty, Tabs } from '../pages/BarangayBotParts'
import '../pages/BarangayBot.css'
import './ComputersPanel.css'
import { STEPS, addressAnswers, firstFailed, minutesText, nameList, problems, runCheck, speed, timeline, verdict } from './connectionCheck'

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
  const [fit, setFit] = useState(4)
  const logList = useRef(null)
  const nodesRef = useRef([])
  const [picked, setPicked] = useState(null) // an address chosen to test instead of the one in use
  const [stepBusy, setStepBusy] = useState(null) // 'address' or 'status' while one step is being checked
  const [historyCopied, setHistoryCopied] = useState(false)
  const [previous, setPrevious] = useState(() => { try { return localStorage.getItem(PREVIOUS_KEY) || '' } catch { return '' } })
  const mounted = useRef(true)

  // Show as many recent checks as the free height holds, up to eight
  useEffect(() => {
    const box = logList.current
    if (!box || typeof ResizeObserver === 'undefined') return undefined
    const measure = () => {
      const row = box.firstElementChild?.offsetHeight || 33
      setFit(Math.max(2, Math.min(8, Math.floor(box.clientHeight / row))))
    }
    const watcher = new ResizeObserver(measure)
    watcher.observe(box)
    measure()
    return () => watcher.disconnect()
  }, [tab, history.length])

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
    if (mounted.current) { setCheck((now) => ({ running: false, at: new Date(), result: { ...(now?.result || {}), ...part } })); setStepBusy(null) }
  }

  const startCheck = async () => {
    if (!target || check?.running || stepBusy) return
    setCheck({ running: true, at: null, result: null })
    const { data } = await supabase.auth.getSession()
    const result = await runCheck(target, data?.session?.access_token)
    if (testingOther) { if (mounted.current) setCheck({ running: false, at: new Date(), result }); return } // a test of another address is not added to Recent checks
    const said = verdict(result)
    // Which computers were online at this moment, and any service a computer itself reports as off
    const live = nodesRef.current.filter((item) => item.status === 'active' && ['Online', 'Needs attention'].includes(nodeState(item).label))
    const online = live.map((item) => item.name)
    const stopped = live.map((item) => ({ name: item.name, services: Object.entries(SERVICE_LABELS).filter(([key]) => item.health?.[key] && item.health[key] !== 'online').map(([, label]) => label) })).filter((item) => item.services.length)
    const entry = { at: Date.now(), tone: said.tone, failed: firstFailed(result), address: result.address?.ms ?? null, gateway: result.gateway?.ms ?? null, online, stopped }
    const next = [entry, ...readHistory()].slice(0, 200)
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(next)) } catch { /* private browsing */ }
    if (mounted.current) { setHistory(next); setCheck({ running: false, at: new Date(), result }) }
  }

  const copyHistory = async () => {
    const name = Object.fromEntries(STEPS.map(([id, label]) => [id, label]))
    const when = (value) => new Date(value).toLocaleString()
    const found = problems(history)
    const rows = history.map((item) => {
      const issue = found.find((entry) => entry.members.includes(item.at))
      return [when(item.at), item.tone === 'ok' ? 'Passed' : item.tone === 'warn' ? 'Partly working' : 'Failed', item.failed ? name[item.failed] : '', item.address ?? '', item.gateway ?? '',
        issue ? `Problem ${issue.n}` : '', issue ? when(issue.start) : '', issue?.end ? when(issue.end) : issue ? 'Still open' : '', issue?.end ? issue.minutes : '', item.online ? `"${item.online.join('; ')}"` : '', `"${(item.stopped || []).map((entry) => `${entry.name}: ${entry.services.join(' and ')}`).join('; ')}"`].join(',')
    })
    try {
      await navigator.clipboard.writeText(['Time,Result,Failed step,Address ms,Chatbot ms,Problem,First failed,Passed again,Minutes between tests,Computers online,Service a computer reported off', ...rows].join('\n'))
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
          const passed = history.filter((item) => item.tone === 'ok').length
          const names = Object.fromEntries(STEPS.map(([id, label]) => [id, label]))
          const found = problems(history)
          const tagFor = { ok: 'ok', warn: 'warn', bad: 'bad' }
          const onlineText = (item) => !item.online ? '' : item.online.length === 0 ? 'No computer online' : item.online.length <= 2 ? `Online: ${item.online.join(', ')}` : `${item.online.length} online`
          const onlineTip = (item) => (item.online?.length > 2 ? item.online.join(', ') : undefined)
          const newest = (issue) => history.find((item) => issue.failures.includes(item.at))
          const reported = (issue) => {
            const seen = new Map()
            history.filter((item) => issue.failures.includes(item.at)).forEach((item) => (item.stopped || []).forEach((entry) => entry.services.forEach((label) => seen.set(`${entry.name}|${label}`, [entry.name, label]))))
            const byName = {}
            seen.forEach(([name, label]) => { (byName[name] ||= []).push(label) })
            const parts = Object.entries(byName).map(([name, labels]) => `${name} reported ${nameList(labels)} off`)
            return parts.join('; ')
          }
          const last = found[0]
          const lastText = last ? `Last problem: ${nameList(last.steps.map((id) => names[id])) || 'not fully working'}, ${last.end ? `fixed after ${minutesText(last.minutes)}` : 'still open'}.` : history.length > 1 ? `No problems in the last ${history.length} checks.` : 'No problems so far.'
          const gatewayMs = check?.result?.gateway?.ms
          const headline = said?.tone === 'bad' ? said.say : [gatewayMs != null ? `${speed(gatewayMs)}, ${gatewayMs} ms.` : '', lastText].filter(Boolean).join(' ')
          return <div className="bb-board work">
            <Card className="bb-list main hosts-library">
              <div className="bb-list-head"><h3>Connection check</h3><button type="button" className="bb-btn main small" onClick={startCheck} disabled={!target || running || Boolean(stepBusy)}>{running ? 'Testing…' : check?.result ? 'Test again' : 'Run test'}</button></div>
              <div className="hosts-rows steps">
                <article className="hosts-row step on">
                  <span className={`bb-tag ${running ? 'plain' : said ? tagFor[said.tone] : 'plain'}`}>{running ? 'Testing' : said ? (said.tone === 'ok' ? 'All good' : said.tone === 'warn' ? 'Partly working' : 'Needs attention') : 'Not tested'}</span>
                  <div className="hosts-main">
                    <h4>{running ? 'Testing the connection' : said ? (testingOther ? said.title.replace('Residents can reach the chatbot', 'The previous address works').replace('Residents may not reach the chatbot', 'The previous address is not working') : said.title) : testingOther ? 'Does the previous address still work?' : 'Can residents reach the chatbot?'}</h4>
                    <p className="hosts-say">{running ? 'This takes a few seconds. No question is sent to the chatbot.' : said ? (testingOther ? `${headline.split(' Last problem')[0].split(' No problems')[0]} Not added to Recent checks.`.trim() : headline) : 'Select Run test, or Check on a single step. No question is sent to the chatbot, and nothing is changed.'}</p>
                  </div>
                  {check?.at && !running ? <span className="hosts-chip">Tested {check.at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</span> : <span />}
                </article>
                {STEPS.map(([id, name, does]) => {
                  const item = check?.result?.[id]
                  const group = id === 'address' ? 'address' : 'status'
                  const testing = running || stepBusy === group
                  const action = <button type="button" className="bb-btn small" onClick={() => checkStep(group)} disabled={!target || running || Boolean(stepBusy)}>{item ? 'Check again' : 'Check'}</button>
                  if (!item || testing) {
                    return <article key={id} className="hosts-row step slim" title={does}><span className="bb-tag plain">{testing ? 'Testing' : 'Not tested'}</span><div className="hosts-main"><h4>{name}</h4></div><span className="hosts-stepact"><small>{does}</small>{action}</span></article>
                  }
                  if (item.state === 'bad') {
                    return <article key={id} className="hosts-row step bad"><span className="bb-tag bad">Failed</span><div className="hosts-main"><h4>{name}</h4><p className="hosts-say">{item.say}</p></div><span className="hosts-stepact">{action}</span></article>
                  }
                  return <article key={id} className="hosts-row step slim">
                    <span className={`bb-tag ${item.state === 'ok' ? 'ok' : 'plain'}`}>{item.state === 'ok' ? 'Passed' : 'Not checked'}</span>
                    <div className="hosts-main"><h4>{name}</h4></div>
                    <span className="hosts-stepact">{item.ms != null ? <span className="hosts-speed">{speed(item.ms)} <small>{item.ms} ms</small></span> : item.state === 'ok' ? <span className="hosts-speed">Ready</span> : null}{action}</span>
                  </article>
                })}
              </div>
              <div className="hosts-log">
                <div className="hosts-log-head">
                  <h3>Recent checks</h3>
                  {history.length > 0 && <button type="button" className="bb-btn small" onClick={copyHistory} title="Copies every saved check. They are kept on this browser only.">{historyCopied ? 'Copied' : 'Copy list'}</button>}
                </div>
                {history.length === 0
                  ? <p className="hosts-say">Each test you run is listed here, on this browser only.</p>
                  : <>
                    <p className="hosts-say"><strong>{history.length === 1 ? `One check so far, and it ${passed ? 'passed' : 'did not pass'}.` : `${passed} of the last ${history.length} checks passed.`}</strong>{found.some((item) => item.end) && ' Times are between tests.'}</p>
                    <div className="hosts-loglist" ref={logList}>{timeline(history, found, fit).map((row) => <div key={row.key} className="hosts-logrow">
                      <span>{new Date(row.at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                      {row.kind === 'pass'
                        ? <><span className="bb-tag ok">Passed</span><span className="hosts-logwhy">{row.item.gateway != null ? `${speed(row.item.gateway)}, ${row.item.gateway} ms` : ''}<small title={onlineTip(row.item)}>{onlineText(row.item)}</small></span></>
                        : <><span className={`bb-tag ${row.issue.end ? 'ok' : 'bad'}`}>{row.issue.end ? 'Fixed' : 'Still open'}</span>
                          <span className="hosts-logwhy">{row.issue.steps.length ? `${nameList(row.issue.steps.map((id) => names[id]))} ${row.issue.steps.length > 1 ? 'were' : 'was'} off` : 'Not fully working'}{row.issue.end ? `, passed again after ${minutesText(row.issue.minutes)}` : ''}{reported(row.issue) && `. ${reported(row.issue)}`}<small title={onlineTip(newest(row.issue) || {})}>{onlineText(newest(row.issue) || {})}</small></span></>}
                    </div>)}</div>
                  </>}
              </div>
            </Card>
            <aside>
              <Card className="bb-list hosts-side">
                <div className="bb-list-head"><h3>Public address</h3></div>
                <div className="hosts-rows">
                  <article className={`hosts-row on${previous && previous !== address ? ' pick' : ''}${previous && previous !== address && !testingOther ? ' sel' : ''}`} {...(previous && previous !== address ? { role: 'button', tabIndex: 0, 'aria-pressed': !testingOther, onClick: () => selectTarget(address), onKeyDown: (event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); selectTarget(address) } } } : {})}>
                    <div className="hosts-top">
                      {address && <span className="bb-tag ok">In use</span>}{previous && previous !== address && <span className="hosts-pickhint">{testingOther ? 'Select to check' : 'Being checked'}</span>}
                      <div className="hosts-acts">
                        <button type="button" onClick={(event) => { event.stopPropagation(); copyAddress() }} disabled={!address} className="bb-btn small">{addressCopied ? 'Copied' : 'Copy'}</button>
                        <button type="button" onClick={(event) => { event.stopPropagation(); startEditing() }} disabled={!config} className="bb-btn small">{address ? 'Edit' : 'Set'}</button>
                      </div>
                    </div>
                    <div className="hosts-main">
                      <h4 className="hosts-url">{loading ? 'Checking…' : !config ? 'Could not load' : !address ? 'Not set yet'
                        : address.startsWith('https://') ? <><span>https://</span>{address.slice(8)}</> : address}</h4>
                      <p className="hosts-say">Used by the mobile app and every computer.</p>
                    </div>
                    {gatewayNotice && <p className="bb-note" role="status">{gatewayNotice}</p>}
                  </article>
                  {previous && previous !== address && <article className={`hosts-row pick${testingOther ? ' sel' : ''}`} role="button" tabIndex={0} aria-pressed={testingOther} onClick={() => selectTarget(previous)} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); selectTarget(previous) } }}>
                    <div className="hosts-top"><span className="bb-tag plain">Previous address</span><span className="hosts-pickhint">{testingOther ? 'Being checked' : 'Select to check'}</span><div className="hosts-acts"><button type="button" className="bb-btn small" onClick={(event) => { event.stopPropagation(); startEditing(previous) }}>Use again</button></div></div>
                    <div className="hosts-main"><h4 className="hosts-url">{previous.replace(/^https:\/\//, '')}</h4><p className="hosts-say">Saved on this browser when the address was last changed here.</p></div>
                  </article>}
                </div>
              </Card>
            </aside>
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
