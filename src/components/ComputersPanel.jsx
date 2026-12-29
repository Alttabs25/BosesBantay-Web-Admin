import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import ConfirmDialog from './ConfirmDialog'
import { Plus } from 'lucide-react'
import Modal from './Modal'
import './ComputersPanel.css'

// Phase 2: host computers that serve the Barangay-Bot. Each computer joins with
// a one-time code and reports its health every ~20 seconds (bb_node_heartbeat).
const NODE_COLUMNS = 'id,node_number,name,status,app_version,models,health,machine,request_count,created_at,last_seen,revoked_at'

// The database issues the number; this is the same format the Services App shows.
const displayId = (number) => number
  ? `HOST-${String(Math.floor(number / 10000)).padStart(4, '0')}-${String(number % 10000).padStart(4, '0')}`
  : 'Not assigned'
const ONLINE_WINDOW_MS = 60_000
const REFRESH_MS = 3_000
const SERVICE_LABELS = { gateway: 'Gateway', whisper: 'Whisper', ollama: 'Ollama' }
const TABS = [['computers', 'Computers'], ['connection', 'Connection settings']]

function relativeTime(value) {
  if (!value) return 'Never'
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000))
  if (seconds < 60) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'} ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)} ${Math.round(seconds / 60) === 1 ? 'minute' : 'minutes'} ago`
  if (seconds < 86400) return `${Math.round(seconds / 3600)} ${Math.round(seconds / 3600) === 1 ? 'hour' : 'hours'} ago`
  return new Date(value).toLocaleString()
}

// Phase 3: whether this computer is currently answering on the shared public address.
const POOL_LABELS = {
  serving: 'Serving residents through the public address.',
  joined: 'Recently connected to the public address.',
  waiting: 'Not yet serving. Awaiting the Chatbot API and Ollama.',
  left: 'Not serving. Disconnected from the public address until its services recover.',
  paused: 'Not serving. The tunnel on this computer has stopped.',
  error: 'Not serving. Unable to connect to the public address.',
}

function nodeState(node) {
  if (node.status === 'revoked') return { label: 'Revoked', color: 'gray' }
  const fresh = node.last_seen && Date.now() - new Date(node.last_seen).getTime() < ONLINE_WINDOW_MS
  if (!fresh) return { label: 'Offline', color: 'red' }
  return node.health?.ready ? { label: 'Online', color: 'green' } : { label: 'Degraded', color: 'orange' }
}

function modelMismatch(node, expected) {
  const installed = (node.models?.installed || []).map((name) => name.replace(/:latest$/, ''))
  if (!installed.length || !expected) return []
  return Object.values(expected).filter((name) => !installed.includes(String(name).replace(/:latest$/, '')))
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
  const [selectedId, setSelectedId] = useState(null)
  const [rename, setRename] = useState(null)
  const [renameError, setRenameError] = useState('')
  const [renaming, setRenaming] = useState(false)
  const [saving, setSaving] = useState(false)
  const [addressError, setAddressError] = useState('')
  const [addressCopied, setAddressCopied] = useState(false)
  const [gatewayNotice, setGatewayNotice] = useState('')
  const mounted = useRef(true)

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
    setLoading(false)
  }, [])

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

  const startEditing = () => { setGatewayDraft(address); setGatewayNotice(''); setAddressError(''); setEditing(true) }
  const stopEditing = () => setEditing(false)
  const stopRename = () => { setRename(null); setRenameError('') }

  const saveGateway = async (event) => {
    event.preventDefault()
    if (!canSave) return
    setSaving(true)
    setAddressError('')
    const { error: rpcError } = await supabase.rpc('bb_set_gateway_config', {
      p_gateway_url: nextAddress,
      p_expected_models: config?.expected_models || null,
    })
    if (rpcError) {
      setAddressError(friendlyError(rpcError))
    } else {
      await load()
      setEditing(false)
      setGatewayNotice('The address has been saved. Host computers will apply it the next time their services start.')
    }
    setSaving(false)
  }

  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText(address)
      setAddressCopied(true)
      setTimeout(() => setAddressCopied(false), 2000)
    } catch { setGatewayNotice('The address could not be copied. Please select and copy it manually.') }
  }

  // Left and right arrows move between the two tabs.
  const moveTab = (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const next = tab === 'computers' ? 'connection' : 'computers'
    setTab(next)
    document.getElementById(`hosts-tab-${next}`)?.focus()
  }

  // Show the chosen computer, otherwise the first one that is reporting.
  const node = nodes.find((item) => item.id === selectedId)
    || nodes.find((item) => nodeState(item).label === 'Online')
    || nodes[0]
  const state = node ? nodeState(node) : null
  const live = state?.label === 'Online' || state?.label === 'Degraded'
  const installed = node?.models?.installed || []
  const missing = node?.status === 'active' ? modelMismatch(node, config?.expected_models) : []
  const pool = live ? node.health?.pool : null
  const problem = !node ? ''
    : missing.length > 0 ? `Missing models: ${missing.join(', ')}. This computer should not serve residents until they are installed.`
    : state.label === 'Offline' ? 'This computer is not reporting. Please keep it powered on with the BosesBantay Services App open.'
    : state.label === 'Revoked' ? 'Access has been revoked. This computer no longer serves residents.'
    : state.label === 'Degraded' ? POOL_LABELS[pool] || 'Some services are unavailable. Please start them in the Services App on this computer.'
    : ''

  return (
    <div className="hosts">
      {(actionError || error) && <p role="alert" className="hosts-error">{actionError || error}</p>}

      {/* Same header pattern as the Blotter Reports list. */}
      <div className="flex flex-col gap-3 border-b border-gray-200 pb-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="shrink-0 text-sm font-semibold text-gray-700">Host computers</h2>
        <div className="flex min-w-0 flex-wrap items-center gap-2 sm:justify-end">
          <div role="tablist" aria-label="Services App management" className="hosts-tabs" onKeyDown={moveTab}>
            {TABS.map(([id, label]) => (
              <button key={id} type="button" role="tab" id={`hosts-tab-${id}`} aria-selected={tab === id} aria-controls={`hosts-panel-${id}`} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}>{label}</button>
            ))}
          </div>
          <button type="button" onClick={() => setAddOpen(true)} className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-bb-blue px-3 py-2 text-sm font-semibold text-white hover:bg-bb-blue-dark"><Plus size={16} aria-hidden="true" /> Add computer</button>
        </div>
      </div>

      <section role="tabpanel" id="hosts-panel-computers" aria-labelledby="hosts-tab-computers" hidden={tab !== 'computers'}>
        <div className="hosts-card">
          {loading && <p className="hosts-empty">Checking…</p>}
          {!loading && nodes.length === 0 && !error && (
            <p className="hosts-empty">No computers have been registered. Select <strong>Add computer</strong>, then enter the code in the BosesBantay Services App on that computer under Setup &gt; This computer.</p>
          )}

          {node && (
            <div className="hosts-split">
              <div className="hosts-side">
                <h4 id="hosts-list-title">Computers</h4>
                <ul className="hosts-list" aria-labelledby="hosts-list-title">
                {nodes.map((item) => {
                  const itemState = nodeState(item)
                  return (
                    <li key={item.id}>
                      <button type="button" aria-pressed={item.id === node.id} onClick={() => { setSelectedId(item.id); setRename(null); setRenameError('') }} className="hosts-item">
                        <span className="hosts-item-text">
                          <span className="hosts-item-name">{item.name}</span>
                          <span className="hosts-item-meta">Last seen {relativeTime(item.last_seen).toLowerCase()}</span>
                        </span>
                        <span className={`hosts-state ${itemState.color}`}><i aria-hidden="true" />{itemState.label}</span>
                      </button>
                    </li>
                  )
                })}
              </ul>
              </div>

              <div className="hosts-detail">
                <div className="hosts-detail-head">
                  <div className="hosts-title">
                    <div className="hosts-title-line">
                      <h3 title={node.name}>{node.name}</h3>
                      <span className={`hosts-badge ${state.color}`}><i aria-hidden="true" />{state.label}</span>
                    </div>
                    <p className="hosts-id">ID <span>{displayId(node.node_number)}</span></p>
                    {problem && <p className="hosts-summary">{problem}</p>}
                  </div>
                  <button type="button" onClick={() => { setRename({ id: node.id, name: node.name, was: node.name }); setRenameError('') }} className="hosts-head-btn">Rename</button>
                </div>

                <ul className="hosts-status" aria-label="Services">
                  {Object.entries(SERVICE_LABELS).map(([key, label]) => {
                    const running = node.health?.[key] === 'online'
                    const tone = !live ? 'gray' : running ? 'green' : 'orange'
                    return (
                      <li key={key} className={tone}>
                        <div>
                          <span className="hosts-term">{label}</span>
                          <span className={`hosts-state ${tone}`}><i aria-hidden="true" />{!live ? 'Unknown' : running ? 'Running' : 'Stopped'}</span>
                        </div>
                      </li>
                    )
                  })}
                </ul>

                <div className="hosts-columns">
                  <section>
                    <h4>Activity</h4>
                    <dl>
                      <div><dt>Last check-in</dt><dd>{relativeTime(node.last_seen)}</dd></div>
                      <div><dt>Requests handled</dt><dd>{node.request_count ?? 0}</dd></div>
                      <div><dt>Added</dt><dd>{node.created_at ? new Date(node.created_at).toLocaleDateString([], { year: 'numeric', month: 'short', day: 'numeric' }) : 'Not reported'}</dd></div>
                    </dl>
                  </section>
                  <section>
                    <h4>Device</h4>
                    <dl>
                      <div><dt>System</dt><dd>{node.machine?.os || 'Not reported'}</dd></div>
                      <div><dt>App version</dt><dd>{node.app_version || 'Not reported'}</dd></div>
                      <div><dt>AI models</dt><dd>{installed.length > 0 ? installed.join(', ') : 'Not reported'}</dd></div>
                    </dl>
                  </section>
                </div>

                <div className="hosts-access">
                  <p className="hosts-sub">{node.status === 'active' ? 'Revoking access stops this computer from serving residents. A new code is required to restore it.' : 'Access has been revoked. This computer may be removed from the list.'}</p>
                  {node.status === 'active'
                    ? <button type="button" onClick={() => setConfirm({ kind: 'revoke', node })} className="hosts-btn hosts-danger">Revoke access</button>
                    : <button type="button" onClick={() => setConfirm({ kind: 'remove', node })} className="hosts-btn hosts-danger">Remove</button>}
                </div>
              </div>
            </div>
          )}
        </div>
      </section>

      <section role="tabpanel" id="hosts-panel-connection" aria-labelledby="hosts-tab-connection" hidden={tab !== 'connection'}>
        {gatewayNotice && <p className="hosts-intro" role="status">{gatewayNotice}</p>}
        <article className="hosts-gateway">
          <div className="hosts-gateway-label">
            <h3>Public gateway address</h3>
            <p className="hosts-gateway-sub">The official public address used by the mobile application and all host computers.</p>
          </div>
          <div className="hosts-gateway-bar">
            <p className="hosts-gateway-url">
              {loading ? 'Checking…' : !config ? 'Could not load' : !address ? 'Not set yet'
                : address.startsWith('https://') ? <><span>https://</span>{address.slice(8)}</> : address}
            </p>
            <div className="hosts-gateway-actions">
              <button type="button" onClick={copyAddress} disabled={!address} className="hosts-gateway-copy">{addressCopied ? 'Copied' : 'Copy'}</button>
              <button type="button" onClick={startEditing} disabled={!config} className="hosts-gateway-edit">{address ? 'Edit' : 'Set'}</button>
            </div>
          </div>
        </article>
      </section>

      <Modal open={editing} onClose={stopEditing} words={ENGLISH} closeLabel="Close" title="Edit gateway address" maxWidth="max-w-md">
        <form onSubmit={saveGateway}>
          <label htmlFor="gateway-url" className="hosts-label">Public gateway address</label>
          <input id="gateway-url" autoFocus value={gatewayDraft} onChange={(event) => setGatewayDraft(event.target.value)} placeholder="https://name.ngrok-free.dev" className="hosts-input" aria-invalid={Boolean(addressProblem)} aria-describedby="gateway-help" />
          <p id="gateway-help" role={addressProblem || addressError ? 'alert' : undefined} className={`hosts-help ${addressProblem || addressError ? 'bad' : ''}`}>{addressProblem || addressError || 'The address must begin with https://'}</p>
          <p className="hosts-warning">This change applies to all host computers the next time their services start. The mobile application must use the same address.</p>
          <div className="hosts-footer">
            <button type="button" onClick={stopEditing} className="hosts-btn">Cancel</button>
            <button type="submit" disabled={saving || !canSave} className="hosts-btn hosts-btn-primary">{saving ? 'Saving…' : 'Change address'}</button>
          </div>
        </form>
      </Modal>

      <Modal open={Boolean(rename)} onClose={stopRename} words={ENGLISH} closeLabel="Close" title="Rename computer" maxWidth="max-w-md">
        {rename && (
          <form onSubmit={saveName}>
            <label htmlFor="node-rename" className="hosts-label">Computer name</label>
            <input id="node-rename" autoFocus maxLength={60} value={rename.name} onChange={(event) => setRename({ ...rename, name: event.target.value })} className="hosts-input" />
            <p role={renameError ? 'alert' : undefined} className={`hosts-help ${renameError ? 'bad' : ''}`}>{renameError || 'A maximum of 60 characters is allowed.'}</p>
            <div className="hosts-footer">
              <button type="button" onClick={stopRename} className="hosts-btn">Cancel</button>
              <button type="submit" disabled={renaming || !rename.name.trim() || rename.name.trim() === rename.was} className="hosts-btn hosts-btn-primary">{renaming ? 'Saving…' : 'Save name'}</button>
            </div>
          </form>
        )}
      </Modal>

      <Modal open={addOpen} onClose={closeAdd} words={ENGLISH} closeLabel="Close" title={issued ? 'Enrollment code' : 'Add a host computer'} maxWidth="max-w-md">
        {!issued ? (
          <form onSubmit={createCode}>
            <label htmlFor="node-name" className="hosts-label">Computer name</label>
            <input id="node-name" autoFocus value={newName} maxLength={60} onChange={(event) => setNewName(event.target.value)} placeholder="Barangay Hall PC" className="hosts-input" />
            <p className="hosts-help">Register only computers controlled by the barangay, as they process residents’ conversations and voice recordings.</p>
            {addError && <p role="alert" className="hosts-help bad">{addError}</p>}
            <div className="hosts-footer">
              <button type="button" onClick={closeAdd} className="hosts-btn">Cancel</button>
              <button type="submit" disabled={busy || !newName.trim()} className="hosts-btn hosts-btn-primary">{busy ? 'Creating…' : 'Create code'}</button>
            </div>
          </form>
        ) : (
          <div>
            <p className="hosts-help">On <strong>{issued.name}</strong>, open the BosesBantay Services App, proceed to <strong>Setup &gt; This computer</strong>, and enter the following code:</p>
            <p className="hosts-code">{issued.code}</p>
            <p className="hosts-help">This code may be used once and expires {issued.expiresAt ? new Date(issued.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'in 15 minutes'}. It will not be displayed again.</p>
            <div className="hosts-footer">
              <button type="button" onClick={copyCode} className="hosts-btn hosts-btn-fixed"><span aria-live="polite">{copied ? 'Copied' : 'Copy code'}</span></button>
              <button type="button" onClick={closeAdd} className="hosts-btn hosts-btn-primary">Done</button>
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
          ? `${confirm?.node.name} will no longer receive the Ngrok token and will be removed from service within approximately 20 seconds. A new code is required to enroll it again. If the computer may have been stolen or misused, please also generate a new Ngrok token and replace bb_ngrok_authtoken in Supabase Vault.`
          : `${confirm?.node.name} will be permanently removed from this list.`}
        confirmLabel={confirm?.kind === 'revoke' ? 'Revoke' : 'Remove'}
        cancelLabel="Cancel"
      />
    </div>
  )
}
