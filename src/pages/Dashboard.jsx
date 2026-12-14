import { useState } from 'react'
import { Link } from 'react-router-dom'
import './Dashboard.css'
import {
  Activity,
  BarChart3,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  FileText,
  Gavel,
  MapPin,
  TrendingUp,
  UserCheck,
  Users,
  X,
} from 'lucide-react'
import { useAuth } from '../context/AuthContext'
import { useData } from '../context/DataContext'
import { useToast } from '../context/ToastContext'
import { ROLES, roleDisplayName } from '../config/permissions'
import StatTile from '../components/StatTile'
import MiniBarChart from '../components/MiniBarChart'
import SubmissionTrendChart from '../components/SubmissionTrendChart'
import ConfirmDialog from '../components/ConfirmDialog'
import { isServiceComplaint } from '../lib/reportType'
import { blotterProgress } from '../lib/blotterProgress'
import { confirmPendingAccount, rejectPendingAccount } from '../lib/accountConfirmation'

const SEVERITY_COLOR = { Mataas: 'red', Katamtaman: 'orange', Mababa: 'green' }

function isToday(dateISO) {
  if (!dateISO) return false
  const date = new Date(dateISO)
  const now = new Date()
  return date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate()
}

export default function Dashboard() {
  const { user } = useAuth()
  const { users, incidents, blotterReports, serviceComplaints, dashboardSubmissionDates = [], dashboardSubmissionCounts, documents, auditLog, updateUser, addAuditEntry } = useData()
  const { showToast } = useToast()
  const [pendingAccountDecision, setPendingAccountDecision] = useState(null)

  const pendingAccounts = users.filter((account) => account.status === 'Pending')
  const pendingVerifications = pendingAccounts.length
  const underReview = blotterReports.filter((report) => report.status === 'Sinuri').length
  const investigating = blotterReports.filter((report) => report.status === 'Inimbestigahan').length
  const resolved = blotterReports.filter((report) => report.status === 'Nareselba').length
  const assignedActiveCases = blotterReports.filter((report) => (
    ['inimbestigahan', 'investigating', 'in progress', 'assigned', 'processing']
      .includes(String(report.status || '').trim().toLowerCase())
  )).length
  const visiblePendingReports = Array.from(new Map(
    [...blotterReports, ...serviceComplaints]
      .map(report => [`${report.sourceTable || report.reportType}:${report.dbId || report.id || report.ref}`, report]),
  ).values()).filter(report => (
    ['sinuri', 'under review', 'pending', 'for review', ''].includes(String(report.status || '').trim().toLowerCase())
  )).length
  const committeeReports = Array.from(new Map(
    [...blotterReports, ...serviceComplaints]
      .filter(isServiceComplaint)
      .map(report => [`${report.sourceTable || report.reportType}:${report.dbId || report.id || report.ref}`, report]),
  ).values())
  const todayKey = (() => {
    const date = new Date()
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  })()
  const todayIncidents = Array.isArray(dashboardSubmissionCounts)
    ? (dashboardSubmissionCounts.find(item => item.date === todayKey)?.count || 0)
    : dashboardSubmissionDates.filter(isToday).length

  const classificationData = Object.entries(
    incidents.reduce((counts, incident) => {
      counts[incident.classification] = (counts[incident.classification] ?? 0) + 1
      return counts
    }, {}),
  ).map(([label, value]) => ({ label, value, color: 'blue' }))

  const committeeClassificationData = Object.entries(
    committeeReports.reduce((counts, report) => {
      const classification = report.classification || report.title || 'Iba pa'
      counts[classification] = (counts[classification] ?? 0) + 1
      return counts
    }, {}),
  ).map(([label, value]) => ({ label, value, color: 'blue' }))

  const severityData = ['Mataas', 'Katamtaman', 'Mababa'].map((severity) => ({
    label: severity,
    value: incidents.filter((incident) => incident.severity === severity).length,
    color: SEVERITY_COLOR[severity],
  }))
  severityData.push({
    label: 'Hindi pa naitala',
    value: incidents.filter((incident) => !SEVERITY_COLOR[incident.severity]).length,
    color: 'gray',
  })

  const registrationData = [
    { label: 'Aktibo (Active)', value: users.filter((account) => account.status === 'Active').length, color: 'green' },
    { label: 'Pending', value: pendingVerifications, color: 'orange' },
    { label: 'Suspended', value: users.filter((account) => account.status === 'Suspended').length, color: 'red' },
    { label: 'Deactivated', value: users.filter((account) => account.status === 'Deactivated').length, color: 'gray' },
  ]

  const chatbotQueryData = [
    { label: 'Linggo 1', value: 142, color: 'blue' },
    { label: 'Linggo 2', value: 168, color: 'blue' },
    { label: 'Linggo 3', value: 121, color: 'blue' },
    { label: 'Linggo 4', value: 189, color: 'blue' },
  ]

  const blotterData = [
    { label: 'Pending', value: underReview, color: 'orange' },
    { label: 'Investigating', value: investigating, color: 'blue' },
    { label: 'Nareselba', value: resolved, color: 'green' },
    { label: 'Spam', value: blotterReports.filter((report) => report.status === 'Spam').length, color: 'red' },
  ]

  const luponStatusData = [
    { label: 'Pending', value: blotterReports.filter(report => blotterProgress(report).status === 'review').length, color: 'orange' },
    { label: 'Investigating', value: blotterReports.filter(report => blotterProgress(report).status === 'active').length, color: 'blue' },
    { label: 'Closed', value: blotterReports.filter(report => blotterProgress(report).status === 'closed').length, color: 'green' },
  ]
  const luponHearingData = [
    { label: 'Needs schedule', value: blotterReports.filter(report => ['schedule_pending', 'postponed', 'missed'].includes(blotterProgress(report).stageKey)).length, color: 'orange' },
    { label: 'Scheduled', value: blotterReports.filter(report => blotterProgress(report).stageKey === 'scheduled').length, color: 'blue' },
    { label: 'Awaiting outcome', value: blotterReports.filter(report => blotterProgress(report).stageKey === 'outcome_pending').length, color: 'red' },
    { label: 'Completed', value: blotterReports.filter(report => blotterProgress(report).stageKey === 'closed').length, color: 'green' },
  ]

  const reportDateKey = (value) => {
    const date = value ? new Date(value) : null
    if (!date || Number.isNaN(date.getTime())) return null
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  }
  const reportsSubmittedData = Array.from({ length: 7 }, (_, index) => {
    const date = new Date()
    date.setHours(0, 0, 0, 0)
    date.setDate(date.getDate() - (6 - index))
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
    return {
      label: date.toLocaleDateString('fil-PH', { month: 'short', day: 'numeric' }),
      value: Array.isArray(dashboardSubmissionCounts)
        ? (dashboardSubmissionCounts.find(item => item.date === key)?.count || 0)
        : dashboardSubmissionDates.filter((value) => reportDateKey(value) === key).length,
      color: 'blue',
    }
  })

  const activityFeed = auditLog.slice(0, 8)
  const isFullOverview = user?.role === ROLES.SECRETARY || user?.role === ROLES.CAPTAIN
  const hasActivityFeed = isFullOverview || user?.role === ROLES.ADMIN

  return (
    <div className="dashboard-page">
      <section className="dashboard-metric-section" aria-label="Mahahalagang bilang">
        <div className="dashboard-section-label">
          <div><span>Priority indicators</span><p>Mga bilang na nangangailangan ng mabilis na pagtingin</p></div>
          <strong>{roleDisplayName(user?.role)}</strong>
        </div>
        <div className="dashboard-metric-grid">
          {isFullOverview && <>
            <StatTile icon={ClipboardList} label="Pending" value={underReview} accent="orange" />
            <StatTile icon={Gavel} label="Investigating" value={investigating} accent="blue" />
            <StatTile icon={CheckCircle2} label="Nareselba" value={resolved} accent="green" />
          </>}
          {user?.role === ROLES.TANOD && <>
            <StatTile icon={MapPin} label="Mga Ulat Ngayong Araw" value={todayIncidents} accent="blue" />
            <StatTile icon={ClipboardList} label="Pending" value={visiblePendingReports} accent="orange" />
          </>}
          {user?.role === ROLES.LUPON && <>
            <StatTile icon={Gavel} label="Aktibong Nakatalagang Kaso" value={assignedActiveCases} accent="blue" />
            <StatTile icon={ClipboardList} label="Lahat ng Nakatalagang Kaso" value={blotterReports.length} accent="orange" />
          </>}
          {user?.role === ROLES.KAGAWAD && <StatTile icon={TrendingUp} label="Kabuuang Insidente" value={committeeReports.length} accent="blue" />}
          {user?.role === ROLES.ADMIN && <>
            <StatTile icon={Users} label="Kabuuang Account" value={users.length} accent="blue" />
            <StatTile icon={UserCheck} label="Naghihintay na Verification" value={pendingVerifications} accent="orange" />
            <StatTile icon={FileText} label="Mga Dokumento" value={documents.length} accent="green" />
          </>}
        </div>
      </section>

      <div className={`dashboard-workspace ${hasActivityFeed ? 'has-activity' : ''}`}>
        <section className="dashboard-panel dashboard-analytics-panel">
          <header className="dashboard-panel-heading">
            <div className="dashboard-panel-title">
              <span aria-hidden="true"><BarChart3 size={17} /></span>
              <div><h3>Analytics</h3><p>Distribution at performance ng kasalukuyang records</p></div>
            </div>
          </header>

          {isFullOverview && <div className="dashboard-chart-grid is-wide">
            <MiniBarChart title="Insidente ayon sa Klasipikasyon" data={classificationData} />
            <MiniBarChart title="Insidente ayon sa Kalubhaan" data={severityData} />
            <MiniBarChart title="Kabuuan ng Rehistradong Residente" data={registrationData} />
            <MiniBarChart title="Kabuuan ng Blotter Reports" data={blotterData} />
            <MiniBarChart title="Chatbot Query Volume (sample)" data={chatbotQueryData} />
          </div>}

          {user?.role === ROLES.KAGAWAD && <div className="dashboard-chart-grid single"><MiniBarChart title="Insidente ayon sa Klasipikasyon (Committee View)" data={committeeClassificationData} /></div>}
          {user?.role === ROLES.TANOD && <div className="dashboard-chart-grid single"><SubmissionTrendChart data={reportsSubmittedData} /></div>}
          {user?.role === ROLES.ADMIN && <div className="space-y-6">
            <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Naghihintay na Kumpirmasyon ng Account ({pendingVerifications})</h4>
                  <p className="mt-0.5 text-xs text-slate-600">Mga bagong rehistradong residente na nangangailangan ng pag-apruba ng Admin.</p>
                </div>
                <Link to="/accounts?status=Pending" className="text-xs font-semibold text-bb-blue hover:underline">
                  Buksan sa User Accounts →
                </Link>
              </div>
              {pendingAccounts.length === 0 ? (
                <p className="mt-3 rounded-lg bg-white px-3.5 py-3 text-xs text-slate-500">Walang bagong account na naghihintay ng kumpirmasyon.</p>
              ) : (
                <div className="mt-3 space-y-2">
                  {pendingAccounts.slice(0, 5).map((account) => (
                    <div key={account.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-100 bg-white px-3.5 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-slate-900">{account.name || account.fullName || account.email || 'Bagong Residente'}</p>
                        <p className="mt-0.5 truncate text-xs text-slate-500">
                          {[account.phone || account.email, account.address || 'Purok N/A', account.dateRegistered ? `Nagparehistro: ${account.dateRegistered}` : null].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPendingAccountDecision({ account, decision: 'approve' })}
                          className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          <Check size={13} /> Aprubahan
                        </button>
                        <button
                          type="button"
                          onClick={() => setPendingAccountDecision({ account, decision: 'reject' })}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-50"
                        >
                          <X size={13} /> Tanggihan
                        </button>
                      </div>
                    </div>
                  ))}
                  {pendingAccounts.length > 5 && (
                    <p className="pt-1 text-right text-xs text-slate-500">
                      May {pendingAccounts.length - 5} pang naghihintay sa <Link to="/accounts?status=Pending" className="font-semibold text-bb-blue hover:underline">User Accounts</Link>.
                    </p>
                  )}
                </div>
              )}
            </div>
            <div className="dashboard-chart-grid">
              <MiniBarChart title="Kabuuan ng Rehistradong Residente" data={registrationData} />
              <MiniBarChart title="Kabuuan ng Blotter Reports" data={blotterData} />
            </div>
          </div>}
          {user?.role === ROLES.LUPON && <div className="dashboard-chart-grid">
            <MiniBarChart title="Nakatalagang Kaso ayon sa Status" data={luponStatusData} />
            <MiniBarChart title="Hearing Workload ng Nakatalagang Kaso" data={luponHearingData} />
          </div>}
        </section>

        {hasActivityFeed && <section className="dashboard-panel dashboard-activity-panel">
          <header className="dashboard-panel-heading">
            <div className="dashboard-panel-title">
              <span aria-hidden="true"><Activity size={17} /></span>
              <div><h3>Live Activity Feed</h3><p>Pinakabagong galaw sa Command Center</p></div>
            </div>
            <span className="dashboard-feed-count">{activityFeed.length}</span>
          </header>
          <div className="dashboard-activity-list max-h-[calc(100vh-390px)] min-h-[220px] overflow-y-auto">
            {activityFeed.length === 0 && <p className="dashboard-feed-empty">Wala pang aktibidad.</p>}
            {activityFeed.map((entry) => <article key={entry.id} className="dashboard-activity-entry">
              <span className={`dashboard-activity-marker tone-${entry.color || 'blue'}`} aria-hidden="true" />
              <div className="dashboard-activity-content">
                <div className="dashboard-activity-meta">
                  <div><strong>{entry.actorName}</strong><span>{entry.actorRole}</span></div>
                  <time><Clock size={11} />{entry.timestamp}</time>
                </div>
                <p className={`dashboard-activity-action tone-${entry.color || 'blue'}`}>{entry.action}</p>
              </div>
            </article>)}
          </div>
        </section>}
      </div>

      <ConfirmDialog
        open={Boolean(pendingAccountDecision)}
        onClose={() => setPendingAccountDecision(null)}
        onConfirm={async () => {
          if (!pendingAccountDecision) return
          const { account, decision } = pendingAccountDecision
          if (decision === 'approve') {
            await confirmPendingAccount({ target: account, updateUser, addAuditEntry, showToast })
          } else {
            await rejectPendingAccount({ target: account, updateUser, addAuditEntry, showToast })
          }
          setPendingAccountDecision(null)
        }}
        title={pendingAccountDecision?.decision === 'approve' ? 'Kumpirmahin at Aprubahan ang Account' : 'Tanggihan ang Rehistrasyon'}
        message={
          pendingAccountDecision?.decision === 'approve'
            ? `Sigurado ka bang gusto mong aprubahan at i-verify ang account ni ${pendingAccountDecision?.account?.name || 'residenteng ito'}? Magiging Active ito.`
            : `Sigurado ka bang gusto mong tanggihan ang rehistrasyon ni ${pendingAccountDecision?.account?.name || 'residenteng ito'}? Ide-deactivate ang account.`
        }
        confirmLabel={pendingAccountDecision?.decision === 'approve' ? 'Aprubahan' : 'Tanggihan'}
        danger={pendingAccountDecision?.decision === 'reject'}
      />
    </div>
  )
}
