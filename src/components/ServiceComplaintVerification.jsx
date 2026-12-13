import { useCallback, useEffect, useMemo, useState } from 'react'
import { MapPin } from 'lucide-react'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from '../context/AuthContext'
import { useData } from '../context/DataContext'
import Modal from './Modal'

const MANAGERS = ['Barangay Secretary', 'Barangay Captain', 'Punong Barangay', 'System Administrator']
const TANOD = 'Tanod / BPSO'
const RESULT_LABELS = { confirmed: 'Confirmed on site', not_found: 'Not found during visit', unable_to_verify: 'Unable to verify' }
const STATUS_LABELS = { assigned: 'Awaiting field check', submitted: 'For staff review', reviewed: 'Reviewed', follow_up: 'Follow-up assigned', awaiting_resident: 'Waiting for resident details', referred: 'Referred for action' }
const DECISIONS = [
  ['accept', 'Accept findings · continue complaint handling'],
  ['follow_up', 'Request another field check'],
  ['contact_resident', 'Ask resident for more details'],
  ['refer', 'Refer to the appropriate office'],
]
const safeDate = (value, options = { dateStyle: 'medium', timeStyle: 'short' }) => value ? new Date(value).toLocaleString('en-PH', { ...options, timeZone: 'Asia/Manila' }) : 'Not recorded'

export default function ServiceComplaintVerification({ report, onContinue }) {
  const { user } = useAuth()
  const { users } = useData()
  const canManage = MANAGERS.includes(user?.role)
  const [record, setRecord] = useState(null)
  const [history, setHistory] = useState([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [selectedTanod, setSelectedTanod] = useState('')
  const [dueAt, setDueAt] = useState('')
  const [assignmentNote, setAssignmentNote] = useState('')
  const [decision, setDecision] = useState('accept')
  const [reviewNote, setReviewNote] = useState('')
  const [detailsOpen, setDetailsOpen] = useState(false)
  const [detailsTab, setDetailsTab] = useState('overview')

  const tanods = useMemo(() => (users || []).filter(item => item.role === TANOD && !['Suspended', 'Deactivated'].includes(item.status)), [users])
  const reload = useCallback(async () => {
    const { data, error: failure } = await supabase.rpc('list_service_verification_cases', { p_source: report.sourceTable, p_report_id: String(report.dbId) })
    if (failure) throw failure
    const cases = Array.isArray(data) ? data : []
    const current = cases[0] || null
    setRecord(current)
    setSelectedTanod(current?.assigned_to || '')
    setDueAt(current?.due_at ? new Date(current.due_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' }) : '')
    if (current) {
      const { data: activity } = await supabase.from('bb_service_verification_history').select('id,event_type,actor_name,actor_role,details,created_at').eq('source_table', report.sourceTable).eq('report_id', String(report.dbId)).order('created_at', { ascending: false })
      setHistory(activity || [])
    } else setHistory([])
    setError('')
  }, [report.dbId, report.sourceTable])

  useEffect(() => {
    let active = true
    setLoading(true)
    void reload().catch(() => { if (active) setError('Could not load the field-verification record. Apply the field-verification database migration, then retry.') }).finally(() => { if (active) setLoading(false) })
    const channel = supabase.channel(`service-verification:${report.sourceTable}:${report.dbId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'bb_service_verifications', filter: `report_id=eq.${report.dbId}` }, () => { void reload().catch(() => {}) })
      .subscribe()
    return () => { active = false; void supabase.removeChannel(channel) }
  }, [reload, report.dbId, report.sourceTable])

  async function assign(event) {
    event.preventDefault()
    if (!selectedTanod || busy) return
    setBusy(true); setError('')
    try {
      const { error: failure } = await supabase.rpc('assign_service_complaint_verifier', {
        p_source: report.sourceTable,
        p_report_id: String(report.dbId),
        p_assigned_to: selectedTanod,
        p_due_at: dueAt ? new Date(dueAt).toISOString() : null,
        p_note: assignmentNote.trim(),
        p_request_id: crypto.randomUUID(),
      })
      if (failure) throw failure
      setAssignmentNote(''); setDueAt('')
      await reload()
      setDetailsTab('overview')
    } catch (failure) { setError(failure.message || 'Could not assign the field check.') }
    finally { setBusy(false) }
  }

  async function review(event) {
    event.preventDefault()
    if (!reviewNote.trim() || busy) return
    setBusy(true); setError('')
    try {
      const { error: failure } = await supabase.rpc('review_service_complaint_verification', {
        p_source: report.sourceTable, p_report_id: String(report.dbId), p_decision: decision, p_note: reviewNote.trim(),
      })
      if (failure) throw failure
      setReviewNote('')
      await reload()
      setDetailsTab('overview')
    } catch (failure) { setError(failure.message || 'Could not save the review.') }
    finally { setBusy(false) }
  }

  const nextStep = (() => {
    if (!record) return null
    if (record.status === 'assigned') return { title: 'Tanod field check', detail: 'The assigned Tanod submits the on-site result, location, and observations. Staff review follows.' }
    if (record.status === 'submitted') return { title: 'Staff review', detail: 'Review the field findings and record the appropriate next action.' }
    if (record.review_decision === 'accept' && record.result === 'confirmed') return { title: 'Next: Continue complaint handling', detail: 'Use the complaint actions below to record the work done. Mark it resolved only after the reported issue has actually been addressed.' , action: 'note', label: 'Go to complaint actions' }
    if (record.review_decision === 'follow_up' || record.status === 'follow_up') return { title: 'Next: Assign another field check', detail: 'Choose a Tanod and state what still needs to be verified.', focus: 'assignment', label: 'Go to assignment' }
    if (record.review_decision === 'contact_resident' || record.status === 'awaiting_resident') return { title: 'Next: Wait for resident details', detail: 'The resident was notified. When they respond, record the update below, then decide whether another field check is needed.', action: 'note', label: 'Record an update' }
    if (record.review_decision === 'refer' || record.status === 'referred') return { title: 'Next: Record the referral', detail: 'Document the receiving office and referral details in complaint actions. Close the complaint only when the referral or other next step is recorded.', action: 'close_unresolved', label: 'Record referral details' }
    if (record.status === 'reviewed' && record.result !== 'confirmed') return { title: 'Next: Decide how to proceed', detail: 'The field check did not confirm the concern. Request another visit, contact the resident, or record a supported referral before deciding the complaint outcome.', focus: 'assignment', label: 'Assign another field check' }
    return null
  })()

  const statusTone = record?.status === 'reviewed' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : record?.status === 'submitted' ? 'border-blue-200 bg-blue-50 text-blue-800' : 'border-amber-200 bg-amber-50 text-amber-800'
  return <>
    <section className="mt-5 border-t border-slate-200 pt-4" aria-label="Field verification">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div><h3 className="text-sm font-semibold text-slate-900">Tanod verification</h3><p className="mt-0.5 text-xs text-slate-500">On-site check and staff review</p></div>
        {!loading && record && <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${statusTone}`}>{STATUS_LABELS[record.status] || record.status}</span>}
      </div>
      {error && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
      {loading ? <p className="mt-3 text-sm text-slate-500">Loading verification…</p> : record ? <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3">
        <div className="grid min-w-0 flex-1 grid-cols-2 gap-x-4 gap-y-1">
          <div className="col-span-2"><span className="text-xs text-slate-500">Assigned to</span><p className="truncate text-sm font-semibold text-slate-900">{record.assigned_name || 'Tanod assigned'}</p></div>
          {record.due_at && <div><span className="text-xs text-slate-500">Target date</span><p className="text-sm text-slate-800">{safeDate(record.due_at, { dateStyle: 'medium' })}</p></div>}
          {record.result && <div><span className="text-xs text-slate-500">Result</span><p className="text-sm font-medium text-slate-800">{RESULT_LABELS[record.result]}</p></div>}
        </div>
        <button type="button" onClick={() => { setDetailsTab('overview'); setDetailsOpen(true) }} className="shrink-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800">View details</button>
      </div> : <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3"><p className="text-sm text-slate-600">No Tanod assigned yet.</p>{canManage && <button type="button" onClick={() => { setDetailsTab('assignment'); setDetailsOpen(true) }} className="rounded-lg bg-bb-blue px-3 py-2 text-sm font-semibold text-white hover:bg-bb-blue-dark">Assign Tanod</button>}</div>}
    </section>

    <Modal open={detailsOpen} onClose={() => setDetailsOpen(false)} title="Field verification" maxWidth="max-w-3xl h-[min(720px,calc(100dvh-32px))] sm:h-[min(720px,calc(100dvh-48px))] flex flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="min-w-0"><p className="text-[11px] font-bold uppercase tracking-[0.12em] text-slate-500">Service complaint</p><p className="mt-1 truncate text-sm font-semibold text-slate-900">{report.reference || report.id || 'Case details'} <span className="px-1 font-normal text-slate-300">·</span> {report.title || report.category || 'Field check'}</p></div>
          {record && <span className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold ${statusTone}`}>{STATUS_LABELS[record.status] || record.status}</span>}
        </div>
        {error && <p role="alert" className="mb-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{error}</p>}
        <div role="tablist" aria-label="Verification sections" className="flex shrink-0 gap-1 rounded-lg bg-slate-100 p-1">
          {[
            ['overview', 'Overview'],
            ...(canManage ? [['assignment', 'Assignment']] : []),
            ['activity', `Activity${history.length ? ` · ${history.length}` : ''}`],
          ].map(([tab, label]) => <button key={tab} type="button" role="tab" aria-selected={detailsTab === tab} onClick={() => setDetailsTab(tab)} className={`min-h-10 flex-1 rounded-md px-3 py-2 text-sm font-semibold transition-colors ${detailsTab === tab ? 'bg-white text-blue-800 shadow-sm ring-1 ring-slate-200/70' : 'text-slate-600 hover:bg-white/70 hover:text-slate-900'}`}>{label}</button>)}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto py-4 pr-1">
        {detailsTab === 'overview' && <div className="space-y-5">
          {record ? <>
            <section className="overflow-hidden rounded-lg border border-slate-200">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-3"><h4 className="text-sm font-semibold text-slate-900">Assignment details</h4></div>
              <div className="grid sm:grid-cols-3">
                <div className="border-b border-slate-100 px-4 py-3 sm:border-b-0 sm:border-r"><p className="text-xs font-medium text-slate-500">Assigned Tanod</p><p className="mt-1 text-sm font-semibold text-slate-900">{record.assigned_name || 'Tanod assigned'}</p></div>
                <div className="border-b border-slate-100 px-4 py-3 sm:border-b-0 sm:border-r sm:border-slate-100"><p className="text-xs font-medium text-slate-500">Target date</p><p className="mt-1 text-sm font-medium text-slate-800">{record.due_at ? safeDate(record.due_at, { dateStyle: 'medium' }) : 'No target date'}</p></div>
                <div className="px-4 py-3"><p className="text-xs font-medium text-slate-500">Assigned on</p><p className="mt-1 text-sm text-slate-800">{safeDate(record.assigned_at)}</p></div>
              </div>
            </section>
            {record.result ? <section className="space-y-3"><div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-2"><h4 className="text-sm font-semibold text-slate-900">Field findings</h4><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700">{RESULT_LABELS[record.result]}</span></div><dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2"><div><dt className="text-xs font-medium text-slate-500">Visit time</dt><dd className="mt-1 text-sm text-slate-800">{safeDate(record.observed_at)}</dd></div><div><dt className="text-xs font-medium text-slate-500">Checked location</dt><dd className="mt-1 flex items-start gap-1.5 text-sm leading-6 text-slate-800"><MapPin size={15} className="mt-1 shrink-0 text-slate-500"/>{record.observed_location || report.location || 'Not recorded'}</dd></div><div className="sm:col-span-2 border-t border-slate-100 pt-3"><dt className="text-xs font-medium text-slate-500">Tanod observations</dt><dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-800">{record.field_notes || 'No field notes'}</dd></div></dl></section> : <section className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50/60 px-4 py-3"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-amber-500"/><div><p className="text-sm font-semibold text-slate-900">Awaiting field findings</p><p className="mt-1 text-sm leading-5 text-slate-600">The Tanod has not submitted the site check yet.</p></div></section>}
            {record.review_decision && <section className="border-t border-slate-200 pt-4"><div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-sm font-semibold text-slate-900">Staff review</h4><span className="text-xs font-semibold text-emerald-700">{DECISIONS.find(([key]) => key === record.review_decision)?.[1] || record.review_decision}</span></div><p className="mt-2 text-sm leading-6 text-slate-700">{record.review_note}</p><p className="mt-2 text-xs text-slate-500">{safeDate(record.reviewed_at)}{record.reviewed_by_name ? ` · ${record.reviewed_by_name}` : ''}</p></section>}
            {nextStep && <section className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-blue-100 bg-blue-50/70 px-4 py-3"><div className="min-w-0"><p className="text-[11px] font-bold uppercase tracking-wide text-blue-800">Next step</p><p className="mt-1 text-sm font-semibold text-slate-900">{nextStep.title.replace(/^Next: /, '')}</p><p className="mt-1 text-sm leading-5 text-slate-700">{nextStep.detail}</p></div>{nextStep.label && canManage && <button type="button" onClick={() => { if (nextStep.focus === 'assignment') setDetailsTab('assignment'); else { setDetailsOpen(false); onContinue?.(nextStep.action) } }} className="shrink-0 rounded-lg border border-blue-200 bg-white px-3 py-2 text-sm font-semibold text-blue-800 hover:bg-blue-100">{nextStep.label}</button>}</section>}
          </> : <div className="py-8 text-center"><h4 className="text-sm font-semibold text-slate-900">No Tanod verification assigned</h4><p className="mx-auto mt-1 max-w-sm text-sm leading-6 text-slate-600">Assign a field officer to check the reported condition on site.</p>{canManage && <button type="button" onClick={() => setDetailsTab('assignment')} className="mt-4 rounded-lg bg-bb-blue px-4 py-2.5 text-sm font-semibold text-white">Assign Tanod</button>}</div>}
        </div>}

        {detailsTab === 'assignment' && canManage && <section className="space-y-4">
          <form id="service-verification-assignment" onSubmit={assign} className="space-y-4 rounded-lg border border-slate-200 p-4">
            <div><h4 className="text-base font-semibold text-slate-900">{record ? 'Assign or reassign Tanod' : 'Assign a Tanod'}</h4><p className="mt-1 text-sm text-slate-600">Choose the field officer and set an optional target date.</p></div>
            <label className="block text-sm font-medium text-slate-700">Tanod / BPSO<select required value={selectedTanod} onChange={event => setSelectedTanod(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"><option value="">Choose a Tanod</option>{tanods.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <div className="grid gap-4 sm:grid-cols-2"><label className="block text-sm font-medium text-slate-700">Target date <span className="font-normal text-slate-500">· optional</span><input type="date" value={dueAt} onChange={event => setDueAt(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm"/></label><label className="block text-sm font-medium text-slate-700">Field instruction <span className="font-normal text-slate-500">· optional</span><input maxLength={1000} value={assignmentNote} onChange={event => setAssignmentNote(event.target.value)} placeholder="What should be checked?" className="mt-1.5 block w-full rounded-lg border border-slate-300 px-3 py-2.5 text-sm"/></label></div>
            {!tanods.length && <p className="text-sm text-amber-800">No active Tanod / BPSO account is available to assign.</p>}
            <div className="flex justify-end border-t border-slate-100 pt-3"><button type="submit" disabled={!selectedTanod || busy} className="rounded-lg bg-bb-blue px-5 py-2.5 text-sm font-semibold text-white hover:bg-bb-blue-dark disabled:cursor-not-allowed disabled:opacity-50">{busy ? 'Saving…' : record ? 'Save assignment' : 'Assign field check'}</button></div>
          </form>
          {record?.status === 'submitted' && <form onSubmit={review} className="space-y-3 rounded-lg border border-blue-200 bg-blue-50/50 p-4"><div><h4 className="text-base font-semibold text-slate-900">Review field findings</h4><p className="mt-1 text-sm text-slate-600">Record the staff decision and what should happen next.</p></div><label className="block text-sm font-medium text-slate-700">Decision<select value={decision} onChange={event => setDecision(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm">{DECISIONS.map(([key,label]) => <option key={key} value={key}>{label}</option>)}</select></label><label className="block text-sm font-medium text-slate-700">Review note<textarea required maxLength={4000} rows={3} value={reviewNote} onChange={event => setReviewNote(event.target.value)} className="mt-1.5 block w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm leading-6" placeholder="Record the staff review and next step."/></label><div className="flex justify-end border-t border-blue-100 pt-3"><button type="submit" disabled={!reviewNote.trim() || busy} className="rounded-lg bg-bb-blue px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Saving…' : 'Save staff review'}</button></div></form>}
        </section>}

        {detailsTab === 'activity' && <section><div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-3"><h4 className="text-sm font-semibold text-slate-900">Activity history</h4><span className="text-xs tabular-nums text-slate-500">{history.length} entries</span></div>{history.length ? <ol className="mt-4 space-y-0">{history.map((item, index) => <li key={item.id} className="relative grid grid-cols-[16px_minmax(0,1fr)] gap-3 pb-5 last:pb-0"><span className="relative flex justify-center">{index < history.length - 1 && <i className="absolute bottom-0 top-2 w-px bg-slate-200"/>}<i className="relative mt-1 h-2.5 w-2.5 rounded-full border-2 border-blue-600 bg-white"/></span><div className="min-w-0"><div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1"><span className="text-sm font-semibold capitalize text-slate-800">{item.event_type.replaceAll('_',' ')}</span><time className="text-xs tabular-nums text-slate-500">{safeDate(item.created_at)}</time></div><p className="mt-1 text-xs text-slate-600">{item.actor_name} · {item.actor_role}</p>{item.details?.note && <p className="mt-2 text-sm leading-6 text-slate-700">{item.details.note}</p>}</div></li>)}</ol> : <p className="py-10 text-center text-sm text-slate-600">No verification activity recorded yet.</p>}</section>}
        </div>
        <footer className="flex shrink-0 items-center justify-between gap-3 border-t border-slate-200 pt-3">
          <p className="text-xs text-slate-500">Changes are recorded in the case history.</p>
          <button type="button" onClick={() => setDetailsOpen(false)} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">Close</button>
        </footer>
      </div>
    </Modal>
  </>
}
