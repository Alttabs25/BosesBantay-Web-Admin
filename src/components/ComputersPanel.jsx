import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, Copy, KeyRound, Monitor, Plus, RefreshCw, ShieldOff, Trash2 } from 'lucide-react'
import { supabase } from '../lib/supabaseClient'
import ConfirmDialog from './ConfirmDialog'
import Modal from './Modal'
import Pill from './Pill'

// Phase 2: host computers that serve the Barangay-Bot. Each computer joins with
// a one-time code and reports its health every ~20 seconds (bb_node_heartbeat).
const NODE_COLUMNS = 'id,name,status,app_version,models,health,machine,request_count,created_at,last_seen,revoked_at'
const ONLINE_WINDOW_MS = 60_000
const REFRESH_MS = 15_000
const SERVICE_LABELS = { gateway: 'Gateway', whisper: 'Whisper', ollama: 'Ollama' }

function relativeTime(value) {
  if (!value) return 'never'
  const seconds = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 1000))
  if (seconds < 60) return `${seconds}s ago`
  if (seconds < 3600) return `${Math.round(seconds / 60)} min ago`
  if (seconds < 86400) return `${Math.round(seconds / 3600)} h ago`
  return new Date(value).toLocaleString()
}

// Phase 3: whether this computer is currently answering on the shared public address.
const POOL_LABELS = {
  serving: 'Serving residents on the shared address',
  joined: 'Just joined the shared address',
  waiting: 'Not serving yet: waiting for the Chatbot API and Ollama',
  left: 'Not serving: left the shared address until its services recover',
  paused: 'Not serving: tunnel stopped on that computer',
  error: 'Not serving: could not join the shared address',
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
    return 'The host computer tables are not set up yet. Apply migration 20261213000400_service_nodes.sql first.'
  }
  return message || 'Something went wrong. Please try again.'
}

export default function ComputersPanel() {
  const [nodes, setNodes] = useState([])
  const [config, setConfig] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [addOpen, setAddOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [issued, setIssued] = useState(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const [confirm, setConfirm] = useState(null)
  const [gatewayDraft, setGatewayDraft] = useState('')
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
      setGatewayDraft((draft) => draft || configResult.data?.gateway_url || '')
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
    const { data, error: rpcError } = await supabase.rpc('bb_node_create_enrollment_code', { p_node_name: newName.trim() })
    setBusy(false)
    if (rpcError) { setError(friendlyError(rpcError)); return }
    const row = Array.isArray(data) ? data[0] : data
    setIssued({ code: row?.code, expiresAt: row?.expires_at, name: newName.trim() })
  }

  const closeAdd = () => {
    setAddOpen(false); setIssued(null); setNewName(''); setCopied(false)
  }

  const copyCode = async () => {
    try { await navigator.clipboard.writeText(issued.code); setCopied(true) } catch { setCopied(false) }
  }

  const runConfirmed = async () => {
    if (!confirm) return
    const fn = confirm.kind === 'revoke' ? 'bb_node_revoke' : 'bb_node_remove'
    const { error: rpcError } = await supabase.rpc(fn, { p_node_id: confirm.node.id })
    setConfirm(null)
    if (rpcError) setError(friendlyError(rpcError))
    load()
  }

  const saveGateway = async (event) => {
    event.preventDefault()
    setGatewayNotice('')
    const { data, error: rpcError } = await supabase.rpc('bb_set_gateway_config', {
      p_gateway_url: gatewayDraft.trim(),
      p_expected_models: config?.expected_models || null,
    })
    if (rpcError) { setGatewayNotice(friendlyError(rpcError)); return }
    setGatewayDraft(data?.gateway_url || gatewayDraft.trim())
    setGatewayNotice('Saved. Host computers pick this up the next time their services start.')
    load()
  }

  const active = nodes.filter((node) => node.status === 'active')
  const online = active.filter((node) => nodeState(node).label !== 'Offline')

  return (
    <section className="mb-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-xs">
      <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Host computers</p>
          <h2 className="text-lg font-bold text-gray-900">Computers serving the Barangay-Bot</h2>
          <p className="mt-1 text-sm text-gray-600">
            {loading ? 'Checking…' : `${online.length} of ${active.length} active computer${active.length === 1 ? '' : 's'} online · refreshes every 15 seconds`}
          </p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={load} className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">
            <RefreshCw size={14} /> Refresh
          </button>
          <button type="button" onClick={() => setAddOpen(true)} className="inline-flex items-center gap-1.5 rounded-lg bg-[#214b9a] px-3 py-2 text-sm font-semibold text-white hover:opacity-90 cursor-pointer">
            <Plus size={14} /> Add computer
          </button>
        </div>
      </header>

      {error && <p role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <div className="mb-5 grid gap-3 md:grid-cols-2">
        <form onSubmit={saveGateway} className="rounded-xl border border-gray-200 p-4">
          <label htmlFor="gateway-url" className="text-sm font-semibold text-gray-800">Public gateway address</label>
          <p className="mb-2 text-xs text-gray-500">The shared Ngrok address all host computers serve (for example https://name.ngrok-free.dev).</p>
          <div className="flex gap-2">
            <input id="gateway-url" value={gatewayDraft} onChange={(event) => setGatewayDraft(event.target.value)} placeholder="https://name.ngrok-free.dev" className="min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-sm" />
            <button type="submit" className="rounded-lg border border-gray-300 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer">Save</button>
          </div>
          {gatewayNotice && <p className="mt-2 text-xs text-gray-600">{gatewayNotice}</p>}
        </form>
        <div className="rounded-xl border border-gray-200 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-gray-800"><KeyRound size={15} /> Ngrok token</p>
          {config?.ngrok_token_stored
            ? <p className="mt-2 text-sm text-gray-600"><Pill color="green">Stored in Supabase Vault</Pill> Approved computers receive it automatically.</p>
            : <p className="mt-2 text-sm text-gray-600"><Pill color="orange">Not stored yet</Pill> In the Supabase dashboard open <strong>Vault</strong> and add a secret named <code>bb_ngrok_authtoken</code> with the barangay Ngrok token. Never paste it anywhere else.</p>}
        </div>
      </div>

      {!loading && nodes.length === 0 && !error && (
        <div className="rounded-xl border border-dashed border-gray-300 p-6 text-center text-sm text-gray-600">
          <Monitor className="mx-auto mb-2 text-gray-400" size={24} />
          No computers yet. Click <strong>Add computer</strong>, then enter the code in the BosesBantay Services App on that computer (Setup &gt; This computer).
        </div>
      )}

      <ul className="space-y-2">
        {nodes.map((node) => {
          const state = nodeState(node)
          const offlineServices = Object.entries(node.health || {}).filter(([key, value]) => SERVICE_LABELS[key] && value !== 'online').map(([key]) => SERVICE_LABELS[key])
          const missing = node.status === 'active' ? modelMismatch(node, config?.expected_models) : []
          return (
            <li key={node.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 px-4 py-3">
              <div className="min-w-0">
                <p className="flex items-center gap-2 font-semibold text-gray-900"><Monitor size={15} className="text-gray-400" /> {node.name}</p>
                <p className="mt-0.5 text-xs text-gray-500">
                  Last check-in {relativeTime(node.last_seen)}
                  {node.machine?.os ? ` · ${node.machine.os}` : ''}
                  {node.app_version ? ` · app ${node.app_version}` : ''}
                </p>
                {state.label === 'Degraded' && offlineServices.length > 0 && <p className="mt-1 text-xs text-amber-700">Offline: {offlineServices.join(', ')}</p>}
                {state.label !== 'Offline' && state.label !== 'Revoked' && POOL_LABELS[node.health?.pool] && <p className={`mt-1 text-xs ${['serving', 'joined'].includes(node.health.pool) ? 'text-emerald-700' : 'text-gray-500'}`}>{POOL_LABELS[node.health.pool]}</p>}
                {missing.length > 0 && <p className="mt-1 text-xs text-amber-700">Missing models: {missing.join(', ')}. This computer should not serve residents until they are installed.</p>}
              </div>
              <div className="flex items-center gap-2">
                <Pill color={state.color}>{state.label}</Pill>
                {node.status === 'active'
                  ? <button type="button" onClick={() => setConfirm({ kind: 'revoke', node })} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50 cursor-pointer"><ShieldOff size={13} /> Revoke</button>
                  : <button type="button" onClick={() => setConfirm({ kind: 'remove', node })} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"><Trash2 size={13} /> Remove</button>}
              </div>
            </li>
          )
        })}
      </ul>

      <Modal open={addOpen} onClose={closeAdd} title="Add a host computer">
        {!issued ? (
          <form onSubmit={createCode} className="space-y-4">
            <div>
              <label htmlFor="node-name" className="text-sm font-semibold text-gray-800">Computer name</label>
              <input id="node-name" autoFocus value={newName} maxLength={60} onChange={(event) => setNewName(event.target.value)} placeholder="Barangay Hall PC" className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm" />
              <p className="mt-1 text-xs text-gray-500">Only approve computers the barangay controls. They will process residents' chats and voice recordings.</p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={closeAdd} className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 cursor-pointer">Cancel</button>
              <button type="submit" disabled={busy || !newName.trim()} className="rounded-lg bg-[#214b9a] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50 cursor-pointer">{busy ? 'Creating…' : 'Create code'}</button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-gray-600">On <strong>{issued.name}</strong>, open the BosesBantay Services App, go to <strong>Setup &gt; This computer</strong>, and enter:</p>
            <div className="flex items-center justify-between rounded-xl border border-gray-200 bg-gray-50 px-4 py-3">
              <span className="font-mono text-2xl font-bold tracking-widest text-gray-900">{issued.code}</span>
              <button type="button" onClick={copyCode} className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-gray-700 cursor-pointer">{copied ? <Check size={13} /> : <Copy size={13} />}{copied ? 'Copied' : 'Copy'}</button>
            </div>
            <p className="text-xs text-gray-500">Works once and expires {issued.expiresAt ? new Date(issued.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : 'in 15 minutes'}. It will not be shown again.</p>
            <div className="flex justify-end"><button type="button" onClick={closeAdd} className="rounded-lg bg-[#214b9a] px-4 py-2 text-sm font-semibold text-white cursor-pointer">Done</button></div>
          </div>
        )}
      </Modal>

      <ConfirmDialog
        open={Boolean(confirm)}
        onClose={() => setConfirm(null)}
        onConfirm={runConfirmed}
        title={confirm?.kind === 'revoke' ? 'Revoke this computer?' : 'Remove this computer?'}
        message={confirm?.kind === 'revoke'
          ? `${confirm?.node.name} will stop receiving the Ngrok token and drop out of the pool within about 20 seconds. To use it again it must be enrolled with a new code. If you think the computer was stolen or misused, also create a new Ngrok token and replace bb_ngrok_authtoken in Supabase Vault.`
          : `${confirm?.node.name} will be removed from this list.`}
        confirmLabel={confirm?.kind === 'revoke' ? 'Revoke' : 'Remove'}
        cancelLabel="Cancel"
      />
    </section>
  )
}
