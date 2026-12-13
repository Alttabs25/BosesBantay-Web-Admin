import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ClipboardCheck, MapPin, RefreshCw } from 'lucide-react'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useData } from '../context/DataContext'
import ServiceComplaintVerification from '../components/ServiceComplaintVerification'
import { isServiceComplaint } from '../lib/reportType'
import { ROLES } from '../config/permissions'

const RESULTS = [
  ['confirmed', 'Confirmed on site', 'The reported condition was present during the check.'],
  ['not_found', 'Not confirmed during check', 'The condition was not present at the time of the visit.'],
  ['unable_to_verify', 'Could not confirm', 'Access, timing, or other limits prevented a reliable check.'],
]
const STATUS = { assigned: 'Needs confirmation', submitted: 'Submitted for review', reviewed: 'Reviewed', follow_up: 'Follow-up needed', awaiting_resident: 'Waiting for more details', referred: 'Referred for action' }
const dateLabel = value => value ? new Date(value).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' }) : 'Not recorded'

export default function FieldVerifications() {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { serviceComplaints, blotterReports } = useData()
  const managerRoles = [ROLES.SECRETARY, ROLES.CAPTAIN, 'Punong Barangay', ROLES.ADMIN]
  const isManager = managerRoles.includes(user?.role)
  const managerReports = useMemo(() => {
    const unique = new Map()
    ;[...(serviceComplaints || []), ...(blotterReports || []).filter(isServiceComplaint)].forEach(report => {
      const key = `${report.sourceTable}:${report.dbId}`
      const status = String(report.status || '').toLowerCase()
      if (report.sourceTable && report.dbId && !['resolved','nareselba','closed','spam','out of scope'].includes(status)) unique.set(key, report)
    })
    return [...unique.values()]
  }, [serviceComplaints, blotterReports])
  const [cases, setCases] = useState([])
  const [selectedKey, setSelectedKey] = useState('')
  const [history, setHistory] = useState([])
  const [result, setResult] = useState('confirmed')
  const [notes, setNotes] = useState('')
  const [observedLocation, setObservedLocation] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const keyFor = item => `${item.source_table || item.sourceTable}:${item.report_id || item.dbId}`
  const selected = cases.find(item => keyFor(item) === selectedKey) || cases[0] || null
  const reload = useCallback(async () => {
    const { data, error: failure } = await supabase.rpc('list_service_verification_cases')
    if (failure) throw failure
    const verificationCases = Array.isArray(data) ? data : []
    const assigned = isManager
      ? managerReports.map(report => ({ ...report, verification: verificationCases.find(item => item.source_table === report.sourceTable && String(item.report_id) === String(report.dbId)) || null }))
      : verificationCases.filter(item => item.assigned_to === user?.id)
    setCases(assigned)
    setSelectedKey(current => assigned.some(item => keyFor(item) === current) ? current : assigned[0] ? keyFor(assigned[0]) : '')
    setError('')
  }, [user?.id, isManager, managerReports])

  useEffect(() => {
    let active = true
    setLoading(true)
    void reload().catch(() => { if (active) setError('Could not load assigned field checks. Confirm that the field-verification database migration has been applied.') }).finally(() => { if (active) setLoading(false) })
    const channel = supabase.channel(`my-service-verifications:${user?.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bb_service_verifications' }, () => { void reload().catch(() => {}) })
      .subscribe()
    return () => { active = false; void supabase.removeChannel(channel) }
  }, [reload, user?.id])

  useEffect(() => {
    if (!selected || isManager) { setHistory([]); return }
    let active = true
    void supabase.from('bb_service_verification_history').select('id,event_type,actor_name,actor_role,details,created_at').eq('source_table', selected.source_table).eq('report_id', String(selected.report_id)).order('created_at', { ascending: false }).then(({ data, error: failure }) => {
      if (!active) return
      if (failure) { setError('Could not load activity history.'); return }
      setHistory(data || [])
    })
    setObservedLocation(selected.location || '')
    setResult('confirmed')
    setNotes('')
    return () => { active = false }
  }, [selected?.source_table, selected?.report_id, selected?.location, isManager])

  const pendingCount = useMemo(() => cases.filter(item => isManager ? !item.verification || ['assigned','follow_up'].includes(item.verification.status) : ['assigned', 'follow_up'].includes(item.status)).length, [cases, isManager])
  async function submit(event) {
    event.preventDefault()
    if (!selected || saving || !notes.trim() || !observedLocation.trim()) return
    setSaving(true); setError('')
    try {
      const { error: failure } = await supabase.rpc('submit_service_complaint_verification', {
        p_source: selected.source_table,
        p_report_id: String(selected.report_id),
        p_result: result,
        p_field_notes: notes.trim(),
        p_observed_at: new Date().toISOString(),
        p_observed_location: observedLocation.trim(),
      })
      if (failure) throw failure
      await reload()
      setNotes('')
    } catch (failure) { setError(failure.message || 'Could not save field findings. Your draft is still here.') }
    finally { setSaving(false) }
  }

  return <main className="mx-auto max-w-[1500px] space-y-5">
    <header className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
      <div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">{isManager ? 'Barangay staff' : 'Tanod / BPSO'}</p><h1 className="mt-1 text-2xl font-bold text-slate-950">Service complaint confirmations</h1><p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">{isManager ? 'Assign a Tanod to check the reported condition, then review submitted confirmations here.' : 'Open a complaint assigned to you, check the reported condition, and submit what you observed for staff review.'}</p></div>
      <div className="flex items-center gap-3"><span className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm font-semibold text-blue-900">{pendingCount} {isManager ? 'need assignment or review' : 'need confirmation'}</span><button type="button" onClick={() => { setLoading(true); void reload().catch(() => setError('Could not refresh assigned complaints.')).finally(() => setLoading(false)) }} className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"><RefreshCw size={15}/>Refresh</button></div>
    </header>
    {error && <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}
    <div className="grid min-h-[68vh] gap-4 lg:grid-cols-[minmax(300px,0.72fr)_minmax(0,1.7fr)]">
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white" aria-label="Assigned complaints">
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-3"><h2 className="text-sm font-semibold text-slate-900">{isManager ? 'Open service complaints' : 'Assigned complaints'} <span className="ml-1 text-slate-500">{cases.length}</span></h2></div>
        <div className="max-h-[68vh] divide-y divide-slate-100 overflow-y-auto">
          {loading && <p className="p-5 text-sm text-slate-500">Loading complaints…</p>}
          {!loading && cases.map(item => { const verification = isManager ? item.verification : item; const label = STATUS[verification?.status] || item.status || 'No confirmation assigned'; return <button type="button" key={keyFor(item)} onClick={() => setSelectedKey(keyFor(item))} className={`block w-full border-l-4 px-4 py-4 text-left transition-colors ${selected && keyFor(selected) === keyFor(item) ? 'border-blue-600 bg-blue-50' : 'border-transparent hover:bg-slate-50'}`}>
            <span className="flex items-start justify-between gap-3"><span className="text-sm font-bold text-slate-900">{item.reference_no || item.reference || item.id}</span><span className="rounded-full border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700">{label}</span></span>
            <span className="mt-1 block text-sm font-medium text-slate-700">{item.category || item.title || item.classification}</span><span className="mt-1 block line-clamp-2 text-xs leading-5 text-slate-500">{item.location || 'Location not provided'}</span>
            {verification?.due_at && <span className="mt-2 block text-xs font-medium text-slate-600">Target {dateLabel(verification.due_at)}</span>}
          </button>})}
          {!loading && !cases.length && <div className="px-5 py-12 text-center"><span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500"><ClipboardCheck size={20}/></span><h3 className="mt-3 text-sm font-semibold text-slate-900">{isManager ? 'No open service complaints' : 'No complaints assigned'}</h3><p className="mt-1 text-xs leading-5 text-slate-600">{isManager ? 'Open complaints will appear here for assignment and confirmation review.' : 'Service complaints assigned to your Tanod account will appear here.'}</p></div>}
        </div>
      </section>
      <section className="min-w-0 overflow-y-auto rounded-xl border border-slate-200 bg-white p-5 sm:p-7" aria-label="Field verification detail">
        {!selected ? <div className="flex min-h-72 items-center justify-center text-center text-sm text-slate-500">Select a complaint to see its details.</div> : isManager ? <>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">{selected.reference || selected.id}</p><h2 className="mt-1 text-xl font-bold text-slate-950">{selected.category || selected.title || selected.classification}</h2><p className="mt-1 text-sm text-slate-600">Filed {dateLabel(selected.rawDate)} · {selected.filedBy || 'Resident'}</p></div><span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800">{STATUS[selected.verification?.status] || (selected.verification ? selected.verification.status : 'No Tanod assigned')}</span></div>
          <div className="mt-5 grid gap-4 xl:grid-cols-2"><section className="rounded-lg border border-slate-200 bg-slate-50 p-4"><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reported concern</h3><p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-800">{selected.excerpt || selected.how || selected.description || 'No description recorded.'}</p></section><section className="rounded-lg border border-slate-200 bg-slate-50 p-4"><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reported location</h3><p className="mt-2 flex items-start gap-2 text-sm leading-6 text-slate-800"><MapPin size={16} className="mt-1 shrink-0 text-blue-700"/>{selected.location || selected.where || 'No location recorded.'}</p></section></div>
          <div className="mt-5"><ServiceComplaintVerification report={selected} onContinue={() => navigate(`/complaints?id=${encodeURIComponent(selected.id || selected.reference || selected.dbId)}`)}/></div>
        </> : <>
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-4"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">{selected.reference_no}</p><h2 className="mt-1 text-xl font-bold text-slate-950">{selected.category}</h2><p className="mt-1 text-sm text-slate-600">Filed {dateLabel(selected.submitted_at)}</p></div><span className="rounded-full border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800">{STATUS[selected.status] || selected.status}</span></div>
          <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(280px,0.8fr)]">
            <div className="space-y-5">
              <section><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reported concern · confirm this condition</h3><p className="mt-2 whitespace-pre-wrap text-sm leading-7 text-slate-800">{selected.description || 'No description recorded.'}</p></section>
              <section className="rounded-lg border border-slate-200 bg-slate-50 p-4"><h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Reported location</h3><p className="mt-2 flex items-start gap-2 text-sm leading-6 text-slate-800"><MapPin size={16} className="mt-1 shrink-0 text-blue-700"/>{selected.location || 'No location recorded.'}</p></section>
              {selected.status === 'submitted' && <div className="rounded-lg border border-blue-200 bg-blue-50 p-4"><p className="text-sm font-semibold text-blue-950">Confirmation submitted</p><p className="mt-1 text-sm text-blue-900">{RESULTS.find(([key]) => key === selected.result)?.[1] || selected.result} · sent {dateLabel(selected.observed_at)}</p><p className="mt-2 text-sm leading-6 text-blue-950">{selected.field_notes}</p><p className="mt-2 text-xs text-blue-900">Waiting for barangay staff to review.</p></div>}
              {selected.review_note && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4"><p className="text-sm font-semibold text-emerald-950">Staff review</p><p className="mt-1 text-xs font-medium text-emerald-900">{STATUS[selected.status] || selected.review_decision}</p><p className="mt-2 text-sm leading-6 text-emerald-950">{selected.review_note}</p></div>}
              <section className="border-t border-slate-200 pt-4"><h3 className="text-sm font-semibold text-slate-900">Confirmation history</h3>{history.length ? <ol className="mt-3 space-y-3">{history.map(entry => <li key={entry.id} className="border-l-2 border-slate-200 pl-3"><div className="flex flex-wrap justify-between gap-2"><p className="text-xs font-semibold text-slate-800">{entry.event_type.replaceAll('_',' ')}</p><time className="text-xs text-slate-500">{dateLabel(entry.created_at)}</time></div><p className="mt-1 text-xs text-slate-600">{entry.actor_name} · {entry.actor_role}</p>{entry.details?.field_notes && <p className="mt-1 whitespace-pre-wrap text-sm leading-5 text-slate-700">{entry.details.field_notes}</p>}</li>)}</ol> : <p className="mt-2 text-xs text-slate-500">No activity recorded yet.</p>}</section>
            </div>
            <aside>
              {['assigned','follow_up'].includes(selected.status) ? <form onSubmit={submit} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                <h3 className="text-base font-semibold text-slate-900">Confirm the complaint</h3><p className="mt-1 text-xs leading-5 text-slate-600">Check the reported condition and record facts only. Barangay staff decides the complaint’s next status.</p>
                <fieldset className="mt-4 space-y-2"><legend className="mb-2 text-xs font-semibold text-slate-700">Confirmation result</legend>{RESULTS.map(([key,label,help]) => <label key={key} className={`block cursor-pointer rounded-lg border p-3 ${result === key ? 'border-blue-400 bg-blue-50' : 'border-slate-200 hover:bg-slate-50'}`}><span className="flex items-start gap-2.5"><input type="radio" name="field-result" value={key} checked={result === key} onChange={() => setResult(key)} className="mt-0.5 accent-blue-700"/><span><strong className="block text-sm text-slate-900">{label}</strong><small className="mt-0.5 block text-xs leading-5 text-slate-600">{help}</small></span></span></label>)}</fieldset>
                <label className="mt-4 block text-xs font-semibold text-slate-700">Where did you check?<input required maxLength={500} value={observedLocation} onChange={event => setObservedLocation(event.target.value)} placeholder="Actual place checked" className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal"/></label>
                <label className="mt-3 block text-xs font-semibold text-slate-700">What did you observe?<textarea required maxLength={4000} rows={5} value={notes} onChange={event => setNotes(event.target.value)} placeholder="Describe what you saw or why the concern could not be verified." className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm font-normal leading-6"/></label>
                <p className="mt-2 text-xs leading-5 text-slate-500">This confirms only what you observed during the check. It does not decide responsibility or close the complaint.</p>
                <button type="submit" disabled={saving || !notes.trim() || !observedLocation.trim()} className="mt-4 w-full rounded-lg bg-blue-700 px-4 py-3 text-sm font-semibold text-white hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50">{saving ? 'Submitting…' : 'Submit confirmation'}</button>
              </form> : <div className="rounded-xl border border-slate-200 bg-slate-50 p-4"><h3 className="text-sm font-semibold text-slate-900">No confirmation action needed</h3><p className="mt-1 text-sm leading-6 text-slate-600">{selected.status === 'submitted' ? 'Your confirmation is with barangay staff for review.' : 'See the status and history for the latest staff decision.'}</p></div>}
            </aside>
          </div>
        </>}
      </section>
    </div>
  </main>
}
