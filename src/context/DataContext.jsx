import { createContext, useContext, useState, useEffect, useMemo } from 'react'
import { supabase } from '../lib/supabaseClient'
import { useAuth } from './AuthContext'
import {
  ROLES,
  ALWAYS_ON_MODULES,
  ASSIGNABLE_MODULE_ROLES,
  defaultModuleAccessMap,
  hasModuleAccess,
  normalizeRole,
  roleLookupNames,
  can,
} from '../config/permissions'

const DataContext = createContext(null)

function classifyAuditAction(action = '', requestedType = '') {
  if (requestedType) return String(requestedType).toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 50)
  const text = String(action).toLowerCase()
  if (/login|sign.?in/.test(text)) return 'login'
  if (/logout|sign.?out/.test(text)) return 'logout'
  if (/password|password/.test(text)) return 'password_change'
  if (/unmap|alis sa mapa|in-alis sa mapa|i-map|naka-mapa|mapa/.test(text)) return 'map'
  if (/delete|remove|tinanggal|binura|inalis/.test(text)) return 'delete'
  if (/approve|apruba|na-apruba|inaprubahan/.test(text)) return 'approve'
  if (/reject|tinanggihan/.test(text)) return 'reject'
  if (/suspend|block|blocked|spam|deactivate/.test(text)) return 'restrict'
  if (/create|add|nagdagdag|lumikha|gumawa|upload|indexed|nag-upload|nagpadala/.test(text)) return 'create'
  if (/export|download|print/.test(text)) return 'export'
  if (/map|gis|pin/.test(text)) return 'map'
  if (/status|role|access|enable|disable|in-update|nag-update|in-edit|binago/.test(text)) return 'update'
  return 'other'
}

function inferAuditTable(action = '', pathname = '') {
  const text = `${action} ${pathname}`.toLowerCase()
  if (/emergency contact|emergency-directory|directory/.test(text)) return 'emergency_contacts'
  if (/chatbot|document|knowledge-base|source|index/.test(text)) return 'documents'
  if (/notification|alert|abiso/.test(text)) return 'notifications'
  if (/blotter|service complaint|complaint|reklamo|report/.test(text)) return 'reports'
  if (/incident|insidente|gis|\bpin\b/.test(text)) return 'incidents'
  if (/login|logout|2fa|authentication/.test(text)) return 'login_logs'
  if (/account|user|profile|password|role|module access/.test(text)) return 'users'
  return null
}

function inferAuditTargetKey(action = '') {
  const text = String(action)
  return text.match(/\b(?:BGY|SC|REF|BLT)-[A-Z0-9-]+\b/i)?.[0]
    || text.match(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/i)?.[0]
    || null
}

function normalizeAuditSeverity(value) {
  if (value === 'warning' || value === 'critical') return value
  return 'normal'
}

function auditColorForSeverity(severity) {
  return ({ warning: 'orange', critical: 'red' })[severity] || 'blue'
}

function sanitizeAuditMetadata(value, depth = 0) {
  if (depth > 4 || value == null) return value ?? null
  if (typeof value === 'string') return value.slice(0, 1200)
  if (typeof value === 'number' || typeof value === 'boolean') return value
  if (Array.isArray(value)) return value.slice(0, 30).map(item => sanitizeAuditMetadata(item, depth + 1))
  if (typeof value !== 'object') return String(value)
  const safeSecurityFlags = new Set(['password_changed', 'temporary_password_replaced', 'must_change_password', 'password_reset', 'recovery_completed'])
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => safeSecurityFlags.has(key) || !/(password|passcode|token|secret|authorization|cookie|email|phone|mobile|address|birth|id_number)/i.test(key))
    .slice(0, 40)
    .map(([key, item]) => [key, sanitizeAuditMetadata(item, depth + 1)]))
}

function unpackLegacyAuditDetails(details = '') {
  const marker = '\n\n[AUDIT_CONTEXT]'
  const splitAt = String(details).lastIndexOf(marker)
  if (splitAt < 0) return { action: details, context: {} }
  const action = String(details).slice(0, splitAt)
  try { return { action, context: JSON.parse(String(details).slice(splitAt + marker.length)) } }
  catch { return { action: details, context: {} } }
}

function calculateAge(birthdateString) {
  if (!birthdateString) return ''
  const today = new Date()
  const birthDate = new Date(birthdateString)
  let age = today.getFullYear() - birthDate.getFullYear()
  const m = today.getMonth() - birthDate.getMonth()
  if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
    age--
  }
  return age
}

function formatDateTimeLocal(dateString) {
  if (!dateString) return ''
  try {
    const d = new Date(dateString)
    if (isNaN(d.getTime())) return ''
    const year = d.getFullYear()
    const month = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    const hours = String(d.getHours()).padStart(2, '0')
    const minutes = String(d.getMinutes()).padStart(2, '0')
    return `${year}-${month}-${day}T${hours}:${minutes}`
  } catch (e) {
    return ''
  }
}

function sanitizeText(val, fallback = 'N/A') {
  if (val === null || val === undefined || val === '') return fallback
  if (typeof val === 'string') return val.trim() || fallback
  if (typeof val === 'number' || typeof val === 'boolean') return String(val)
  if (Array.isArray(val)) {
    if (val.length === 0) return fallback
    return val
      .map((v) =>
        typeof v === 'object' && v !== null
          ? v?.name || v?.fullName || v?.title || JSON.stringify(v)
          : String(v)
      )
      .join(', ')
  }
  if (typeof val === 'object') {
    return (
      val.name ||
      val.fullName ||
      val.title ||
      val.summary ||
      val.description ||
      val.address ||
      JSON.stringify(val)
    )
  }
  return String(val)
}

function normalizeIncidentSeverity(value) {
  return ({
    high: 'Mataas', mataas: 'Mataas',
    medium: 'Katamtaman', moderate: 'Katamtaman', katamtaman: 'Katamtaman',
    low: 'Mababa', mababa: 'Mababa',
  })[String(value || '').trim().toLowerCase()] || ''
}

function isPendingWorkflowStatus(status) {
  return ['sinuri', 'under review', 'pending', 'for review', ''].includes(String(status || '').trim().toLowerCase())
}

function extractPhotoPaths(report) {
  const details = report?.full_details && typeof report.full_details === 'object'
    ? report.full_details
    : {}
  const candidates = [
    report?.photo_paths,
    report?.photos,
    report?.attachments,
    details.photoPaths,
    details.photo_paths,
    details.photos,
    details.attachments,
  ]

  return [...new Set(
    candidates
      .flatMap((candidate) => Array.isArray(candidate) ? candidate : [])
      .map((item) => {
        if (typeof item === 'string') return item.trim()
        if (!item || typeof item !== 'object') return ''
        if (item.type && !String(item.type).toLowerCase().startsWith('image')) return ''
        return String(item.path || item.storagePath || item.storage_path || item.url || item.signedUrl || '').trim()
      })
      .filter(Boolean)
  )]
}

export function DataProvider({ children }) {
  const { user } = useAuth()
  const [users, setUsers] = useState([])
  const [incidents, setIncidents] = useState([])
  const [blotterReports, setBlotterReports] = useState([])
  const [serviceComplaints, setServiceComplaints] = useState([])
  const [serviceComplaintsError, setServiceComplaintsError] = useState(null)
  const [documents, setDocuments] = useState([])
  const [alertHistory, setAlertHistory] = useState([])
  const [auditLog, setAuditLog] = useState([])
  const [roleModuleAccess, setRoleModuleAccess] = useState(defaultModuleAccessMap)
  const [emergencyContacts, setEmergencyContacts] = useState([])
  const [dashboardSubmissionCounts, setDashboardSubmissionCounts] = useState(null)
  const [loading, setLoading] = useState(true)

  const assertCan = (moduleKey, action) => {
    if (!can(user?.role, moduleKey, action)) {
      throw new Error(`Unauthorized ${action} operation on ${moduleKey}.`)
    }
  }

  const assertAny = (moduleKey, actions) => {
    if (!actions.some(action => can(user?.role, moduleKey, action))) {
      throw new Error(`Unauthorized operation on ${moduleKey}.`)
    }
  }

  // Fetch all tables from Supabase
  const fetchData = async () => {
    try {
      const { data: submissionCounts, error: submissionCountsError } = await supabase
        .rpc('bb_report_submission_counts', { p_days: 7 })
      if (!submissionCountsError) {
        setDashboardSubmissionCounts((submissionCounts || []).map(row => ({
          date: row.submission_day,
          count: Number(row.report_count) || 0,
        })))
      } else {
        setDashboardSubmissionCounts(null)
        console.warn('[dashboard] Aggregate submission analytics unavailable; using visible-report fallback.', submissionCountsError.message)
      }

      // 1. Fetch Users
      const { data: usersData, error: usersErr } = await supabase
        .from('users')
        .select('*, roles(role_name)')

      if (!usersErr && usersData) {
        const mappedUsers = usersData
          .filter(u => u.roles?.role_name !== 'System Administrator')
          .map(u => ({
            id: u.id,
            name: `${u.first_name} ${u.last_name}`.trim(),
            role: normalizeRole(u.roles?.role_name || 'Residente'),
            committeeId: u.committee_id || u.committee?.committee_id || null,
            committeeName: u.committee?.committee_name || '',
            verified: u.verification_status === 'Verified' || u.verification_status === 'pb_authorized' ? 'Verified' : 'Pending',
            barangayIdStatus: u.verification_status || 'unverified',
            status: u.approval_status === 'Suspended' || u.approval_status === 'Deactivated'
              ? u.approval_status
              : (u.verification_status === 'pb_authorized' ? 'Active' : (u.approval_status || 'Pending')),
            email: u.email,
            phone: u.mobile_number || '',
            address: u.address || '',
            dateRegistered: new Date(u.created_at).toLocaleDateString('en-US', {
              month: 'long',
              day: 'numeric',
              year: 'numeric'
            })
          }))
        setUsers(mappedUsers)
      }

      // 2. Fetch Pre Blotters & Incidents
      // 2. Fetch Pre Blotters & Incidents
      let { data: pbsData, error: pbsErr } = await supabase
        .from('pre_blotters')
        .select('*, ai_extractions(*), barangay_sectors(*), committee:barangay_committees(committee_id,committee_name)')
      if (pbsErr && /barangay_committees|committee_id|relationship|schema cache/i.test(pbsErr.message || '')) {
        const fallback = await supabase.from('pre_blotters').select('*, ai_extractions(*), barangay_sectors(*)')
        pbsData = fallback.data
        pbsErr = fallback.error
      }

      let mappedBlotter = []
      let mappedIncidents = []

      if (!pbsErr && pbsData) {
        pbsData.forEach(b => {
          const json = b.ai_extractions?.json_output || {}
          const workflowStatus = b.status || 'Sinuri'
          const intakeSeverity = normalizeIncidentSeverity(json.severity || json.suggestedSeverity)
          const severityConfirmed = json.severityConfirmed === true || (Boolean(intakeSeverity) && !isPendingWorkflowStatus(workflowStatus))
          const complainantName = json.complainant || b.ai_extractions?.complainant || 'Residente'

          const userObj = usersData?.find(u => u.id === b.user_id) ||
                          usersData?.find(u => `${u.first_name} ${u.last_name}`.trim().toLowerCase() === complainantName.toLowerCase())

          const rawLat = b.latitude != null ? parseFloat(b.latitude) : null
          const rawLng = b.longitude != null ? parseFloat(b.longitude) : null
          const hasValidCoords = rawLat != null && rawLng != null && !isNaN(rawLat) && !isNaN(rawLng) && rawLat >= -90 && rawLat <= 90 && rawLng >= -180 && rawLng <= 180

          const isMapped = hasValidCoords && (
            b.is_mapped === true ||
            b.map_status === 'Approved' ||
            (b.is_mapped !== false && b.map_status !== 'Pending' && b.map_status !== 'Rejected')
          )

          const lat = hasValidCoords ? rawLat : null
          const lng = hasValidCoords ? rawLng : null

          const incidentItem = {
            id: b.reference_no,
            ref: b.reference_no,
            blotterId: b.blotter_id,
            sourceTable: 'pre_blotters',
            title: json.what || b.ai_extractions?.incident_type || 'Kaso',
            classification: json.classification || b.ai_extractions?.incident_type || 'Kaso',
            severity: severityConfirmed ? intakeSeverity : '',
            suggestedSeverity: severityConfirmed ? '' : intakeSeverity,
            severityConfirmed,
            excerpt: b.ai_extractions?.narrative_summary || b.remarks || '',
            location: b.location_address || b.ai_extractions?.incident_location || 'Quezon City',
            address: b.location_address || b.ai_extractions?.incident_location || 'Quezon City',
            dateISO: b.ai_extractions?.incident_datetime || b.submitted_at,
            lat,
            lng,
            latitude: lat,
            longitude: lng,
            sector: b.barangay_sectors?.sector_name || 'Sector 1',
            committeeId: b.committee_id || b.committee?.committee_id || null,
            committeeName: b.committee?.committee_name || '',
            mapStatus: isMapped ? 'Approved' : (b.map_status || 'Pending'),
            is_mapped: isMapped,
            isMapped,
            mapReviewedBy: b.map_reviewed_by || b.mapped_by || null,
            mapReviewedAt: b.map_reviewed_at || b.mapped_at || null,
            filedBy: complainantName,
            submittedById: b.user_id || null,
            status: workflowStatus,
          }

          // Incidents collection contains all incidents; mapped ones have is_mapped = true and lat/lng
          mappedIncidents.push(incidentItem)

          // Map to Blotter reports
          mappedBlotter.push({
            id: b.reference_no,
            ref: b.reference_no,
            blotterId: b.blotter_id,
            reportType: 'blotter',
            sourceTable: 'pre_blotters',
            isFormReport: false,
            intakeDetails: null,
            legacyDetails: {
              complainant: b.complainant_details,
              respondent: b.respondent_details,
              extraction: json,
              incident_type: b.incident_type,
              motive_cause: b.motive_cause,
              modus_operandi: b.modus_operandi,
              action_taken: b.action_taken,
              remarks: b.remarks,
            },
            rawDate: b.submitted_at || b.created_at,
            title: b.incident_type || b.ai_extractions?.incident_type || 'Kaganapan',
            status: b.status || 'Sinuri',
            datetime: new Date(b.submitted_at || Date.now()).toLocaleString('en-US', {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
              hour12: true
            }).toUpperCase(),
            filedBy: sanitizeText(complainantName, 'Residente'),
            submittedById: b.user_id || null,
            what: sanitizeText(json.what || b.incident_type || b.ai_extractions?.incident_type, 'Kaganapan'),
            who: sanitizeText(json.who || b.ai_extractions?.respondent, 'Hindi Alam'),
            where: sanitizeText(json.where || b.location_address || b.ai_extractions?.incident_location, 'N/A'),
            location: sanitizeText(b.location_address || b.ai_extractions?.incident_location || json.where, 'N/A'),
            address: sanitizeText(b.location_address || b.ai_extractions?.incident_location || json.where, 'N/A'),
            when: sanitizeText(json.when, 'N/A'),
            why: sanitizeText(json.why, 'N/A'),
            how: sanitizeText(json.how || b.ai_extractions?.narrative_summary, 'N/A'),
            severity: intakeSeverity,
            suggestedSeverity: severityConfirmed ? '' : intakeSeverity,
            severityConfirmed,
            sector: b.barangay_sectors?.sector_name || 'Sector 1',
            committeeId: b.committee_id || b.committee?.committee_id || null,
            committeeName: b.committee?.committee_name || '',
            lat,
            lng,
            latitude: lat,
            longitude: lng,
            is_mapped: isMapped,
            isMapped,
            hearingDate: formatDateTimeLocal(b.hearing_date),
            hearingNote: sanitizeText(b.hearing_note || b.remarks, ''),
            hearingCompleted: b.hearing_completed !== undefined && b.hearing_completed !== null ? b.hearing_completed : (b.status === 'Nareselba' || b.status === 'Spam'),
            outcome: sanitizeText(b.outcome || (b.status === 'Nareselba' ? (b.remarks || 'Resolbado na.') : ''), ''),
            complainantPhone: sanitizeText(userObj?.mobile_number || json.phone || json.complainant_phone || userObj?.phone, 'N/A'),
            complainantAddress: sanitizeText(userObj?.address || json.address || json.complainant_address, 'N/A'),
            complainantGender: sanitizeText(userObj?.gender || json.gender || json.complainant_gender, 'N/A'),
            complainantAge: userObj?.birthdate ? calculateAge(userObj.birthdate) : sanitizeText(json.age || json.complainant_age, ''),
            isMinor: userObj?.birthdate ? calculateAge(userObj.birthdate) < 18 : (json.is_minor || false),
            mapStatus: isMapped ? 'Approved' : (b.map_status || 'Pending'),
            mappedAt: b.mapped_at || b.map_reviewed_at || null,
            mappedBy: b.mapped_by || b.map_reviewed_by || null,
          })
        })
      }

      // 3. Fetch Mobile Form Reports submitted by residents from `reports` table
      let { data: reportsData, error: reportsErr } = await supabase
        .from('reports')
        .select('*, committee:barangay_committees(committee_id,committee_name)')
        .order('created_at', { ascending: false })
      if (reportsErr && /barangay_committees|committee_id|relationship|schema cache/i.test(reportsErr.message || '')) {
        const fallback = await supabase.from('reports').select('*').order('created_at', { ascending: false })
        reportsData = fallback.data
        reportsErr = fallback.error
      }

      let mappedReports = []
      if (!reportsErr && reportsData) {
        mappedReports = reportsData.map(r => {
          const userObj = usersData?.find(u => u.id === r.user_id)
          const filedBy = sanitizeText(r.full_details?.complainantName || r.full_details?.complainant_name || (userObj ? `${userObj.first_name} ${userObj.last_name}`.trim() : 'Residente'), 'Residente')

          let adminStatus = 'Sinuri'
          if (r.status === 'Under Review' || r.status === 'Pending') adminStatus = 'Sinuri'
          else if (r.status === 'Investigating') adminStatus = 'Inimbestigahan'
          else if (r.status === 'Resolved' || r.status === 'Nareselba') adminStatus = 'Nareselba'
          else if (r.status === 'Spam') adminStatus = 'Spam'
          else if (r.status) adminStatus = r.status

          const intakeSeverity = normalizeIncidentSeverity(r.full_details?.severity || r.full_details?.suggestedSeverity)
          const severityConfirmed = r.full_details?.severityConfirmed === true || (Boolean(intakeSeverity) && !isPendingWorkflowStatus(adminStatus))

          const finalAge = sanitizeText(r.full_details?.complainantAge || r.full_details?.age || (userObj?.birthdate ? calculateAge(userObj.birthdate) : ''), '')
          const rawDateStr = r.created_at || r.submitted_at || new Date().toISOString()

          const residentPin = r.full_details?.staffLocationPin || r.full_details?.locationPin
          const detailsMapApproved = r.full_details?.gisMapped === true || r.full_details?.mapStatus === 'Approved'
          const hasApprovedDetailsCoordinates = detailsMapApproved &&
            typeof r.full_details?.staffLocationPin?.latitude === 'number' &&
            typeof r.full_details?.staffLocationPin?.longitude === 'number'
          const hasStaffCoordinates = (r.latitude != null && r.longitude != null) || hasApprovedDetailsCoordinates
          const rawRepLat = typeof r.full_details?.staffLocationPin?.latitude === 'number' ? r.full_details.staffLocationPin.latitude : hasStaffCoordinates ? parseFloat(r.latitude) : (typeof residentPin?.latitude === 'number' ? residentPin.latitude : null)
          const rawRepLng = typeof r.full_details?.staffLocationPin?.longitude === 'number' ? r.full_details.staffLocationPin.longitude : hasStaffCoordinates ? parseFloat(r.longitude) : (typeof residentPin?.longitude === 'number' ? residentPin.longitude : null)
          const repValid = rawRepLat != null && rawRepLng != null && !isNaN(rawRepLat) && !isNaN(rawRepLng) && rawRepLat >= -90 && rawRepLat <= 90 && rawRepLng >= -180 && rawRepLng <= 180
          const repIsMapped = repValid && (
            r.is_mapped === true ||
            r.map_status === 'Approved' ||
            detailsMapApproved ||
            // A resident's pin is a location suggestion until staff approve its GIS mapping.
            (hasStaffCoordinates && r.is_mapped !== false && r.map_status !== 'Pending' && r.map_status !== 'Rejected')
          )

          const reportItem = {
            id: r.reference_no || (r.id ? `REP-${String(r.id).substring(0, 8)}` : `REP-${Math.floor(100000 + Math.random() * 900000)}`),
            ref: r.reference_no || (r.id ? `REP-${String(r.id).substring(0, 8)}` : `REP-${Math.floor(100000 + Math.random() * 900000)}`),
            dbId: r.id,
            isFormReport: true,
            // Older reports rows were service forms; newer mobile blotters mark type explicitly.
            reportType: r.full_details?.type === 'blotter' ? 'blotter' : 'service_complaint',
            sourceTable: 'reports',
            intakeDetails: r.full_details && typeof r.full_details === 'object' ? r.full_details : null,
            rawDate: rawDateStr,
            title: sanitizeText(r.category || r.summary, 'Resident Form Report'),
            classification: sanitizeText(r.category || r.summary, 'Resident Form Report'),
            severity: severityConfirmed ? intakeSeverity : '',
            suggestedSeverity: severityConfirmed ? '' : intakeSeverity,
            severityConfirmed,
            status: adminStatus,
            datetime: new Date(rawDateStr).toLocaleString('en-US', {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
              hour12: true
            }).toUpperCase(),
            filedBy,
            submittedById: r.user_id || null,
            committeeId: r.committee_id || r.committee?.committee_id || null,
            committeeName: r.committee?.committee_name || '',
            what: sanitizeText(r.full_details?.what || r.category || r.summary, 'Unspecified Incident'),
            who: sanitizeText(r.full_details?.respondentName || r.full_details?.who || r.other_party || r.respondent || r.full_details?.otherParties, 'Hindi Alam'),
            where: sanitizeText(r.location || r.full_details?.where || r.full_details?.location, 'N/A'),
            location: sanitizeText(r.location || r.full_details?.where || r.full_details?.location, 'N/A'),
            address: sanitizeText(r.location || r.full_details?.where || r.full_details?.location, 'N/A'),
            when: sanitizeText(r.full_details?.when || r.date_time || r.incident_date || r.full_details?.incidentAt, 'N/A'),
            why: sanitizeText(r.full_details?.why, 'N/A'),
            how: sanitizeText(r.description || r.full_details?.how || r.incident_details || r.full_details?.description, 'N/A'),
            excerpt: sanitizeText(r.description || r.full_details?.how || r.incident_details, ''),
            hearingDate: formatDateTimeLocal(r.hearing_date),
            hearingNote: sanitizeText(r.hearing_note, ''),
            hearingCompleted: r.hearing_completed !== undefined && r.hearing_completed !== null ? r.hearing_completed : (adminStatus === 'Nareselba' || adminStatus === 'Spam'),
            outcome: sanitizeText(r.outcome || (adminStatus === 'Nareselba' ? 'Resolbado na.' : ''), ''),
            complainantPhone: sanitizeText(r.full_details?.complainantContact || r.full_details?.complainant_phone || userObj?.mobile_number || r.full_details?.phone || userObj?.phone, 'N/A'),
            complainantAddress: sanitizeText(r.full_details?.complainantAddress || r.full_details?.complainant_address || userObj?.address || r.full_details?.address, 'N/A'),
            complainantGender: sanitizeText(r.full_details?.complainantGender || r.full_details?.complainant_gender || userObj?.gender || r.full_details?.gender, 'N/A'),
            complainantAge: finalAge,
            isMinor: finalAge ? Number(finalAge) < 18 : false,
            lat: repValid ? rawRepLat : null,
            lng: repValid ? rawRepLng : null,
            latitude: repValid ? rawRepLat : null,
            longitude: repValid ? rawRepLng : null,
            is_mapped: repIsMapped,
            isMapped: repIsMapped,
            mapStatus: repIsMapped ? 'Approved' : 'Pending',
            photoPaths: extractPhotoPaths(r),
          }

          if (repIsMapped) {
            mappedIncidents.push(reportItem)
          }

          return reportItem
        })
      }

      // Older service complaints have their own table; current mobile submissions
      // are identified by full_details.type in reports above.
      let { data: complaintsData, error: complaintsErr } = await supabase
        .from('service_complaints')
        .select('*, committee:barangay_committees(committee_id,committee_name)')
        .order('created_at', { ascending: false })
      if (complaintsErr && /barangay_committees|committee_id|relationship|schema cache/i.test(complaintsErr.message || '')) {
        const fallback = await supabase.from('service_complaints').select('*').order('created_at', { ascending: false })
        complaintsData = fallback.data
        complaintsErr = fallback.error
      }

      if (complaintsErr) {
        console.error('Error loading service complaints:', complaintsErr)
        setServiceComplaintsError('Hindi ma-load ang mga service complaint mula sa database.')
        setServiceComplaints([])
      } else {
        setServiceComplaintsError(null)
        setServiceComplaints((complaintsData || []).map((row) => {
          const owner = usersData?.find((u) => u.id === row.user_id)
          const createdAt = row.created_at || row.submitted_at || ''
          return {
            id: row.reference_no || `SC-${row.complaint_id}`,
            ref: row.reference_no || `SC-${row.complaint_id}`,
            dbId: row.complaint_id,
            sourceTable: 'service_complaints',
            reportType: 'service_complaint',
            rawDate: createdAt,
            datetime: createdAt ? new Date(createdAt).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' }) : '',
            title: row.category || 'Service Complaint',
            classification: row.category || 'Service Complaint',
            status: row.status || 'Under Review',
            filedBy: owner ? `${owner.first_name || ''} ${owner.last_name || ''}`.trim() : 'Residente',
            location: row.location || row.location_address || '',
            excerpt: row.description || '',
            photoPaths: row.image_url ? [row.image_url] : [],
            assignedTo: row.assigned_to || null,
            submittedById: row.user_id || null,
            committeeId: row.committee_id || row.committee?.committee_id || null,
            committeeName: row.committee?.committee_name || '',
          }
        }))
      }

      // Deduplicate blotter reports by unique ID / reference_no
      const blotterReportsMap = new Map()

      mappedBlotter.forEach((item) => {
        const key = item.id || item.ref
        if (key) {
          if (!blotterReportsMap.has(key)) {
            blotterReportsMap.set(key, item)
          } else {
            const existing = blotterReportsMap.get(key)
            blotterReportsMap.set(key, {
              ...existing,
              ...item,
              isMapped: existing.isMapped || item.isMapped,
              is_mapped: existing.is_mapped || item.is_mapped,
              lat: existing.lat ?? item.lat,
              lng: existing.lng ?? item.lng,
              latitude: existing.latitude ?? item.latitude,
              longitude: existing.longitude ?? item.longitude,
            })
          }
        }
      })

      mappedReports.forEach((item) => {
        const key = item.id || item.ref
        if (key) {
          if (!blotterReportsMap.has(key)) {
            blotterReportsMap.set(key, item)
          } else {
            const existing = blotterReportsMap.get(key)
            blotterReportsMap.set(key, {
              ...item,
              ...existing,
              dbId: item.dbId || existing.dbId,
              isMapped: existing.isMapped || item.isMapped,
              is_mapped: existing.is_mapped || item.is_mapped,
              lat: existing.lat ?? item.lat,
              lng: existing.lng ?? item.lng,
            })
          }
        }
      })

      // Attach the latest lifecycle case assignment when that optional table is present.
      const { data: assignmentRows } = await supabase
        .from('bb_blotter_events')
        .select('source_table,reference_no,payload,sequence')
        .eq('kind', 'assignment')
        .order('sequence', { ascending: false })
      const assignments = new Map()
      ;(assignmentRows || []).forEach(row => {
        const key = `${row.source_table}:${row.reference_no}`
        if (!assignments.has(key)) assignments.set(key, row.payload?.assigned_to || null)
      })

      // GIS uses the same case assignment as the report workspaces. This lets a
      // Tanod keep an Investigating pin only when the case is assigned to them.
      mappedIncidents = mappedIncidents.map(incident => ({
        ...incident,
        assignedTo: incident.assignedTo || assignments.get(
          `${incident.sourceTable || 'pre_blotters'}:${incident.ref || incident.id}`,
        ) || null,
      }))

      // Combine and sort by newest date first
      const combinedBlotter = Array.from(blotterReportsMap.values()).map(report => ({
        ...report,
        assignedTo: report.assignedTo || assignments.get(`${report.sourceTable}:${report.ref || report.id}`) || null,
      })).sort((a, b) => {
        const timeA = new Date(a.rawDate).getTime() || 0
        const timeB = new Date(b.rawDate).getTime() || 0
        return timeB - timeA
      })

      // Cross-sync mapped status between incidents and blotter reports so both modules always agree
      const mappedIncidentsMap = new Map()
      mappedIncidents
        .filter((i) => (i.is_mapped || i.isMapped || i.mapStatus === 'Approved') && i.lat != null && i.lng != null)
        .forEach((i) => {
          if (i.ref) mappedIncidentsMap.set(i.ref, i)
          if (i.id) mappedIncidentsMap.set(i.id, i)
          if (i.blotterId) mappedIncidentsMap.set(String(i.blotterId), i)
        })

      combinedBlotter.forEach((b) => {
        const matchingInc =
          mappedIncidentsMap.get(b.id) ||
          mappedIncidentsMap.get(b.ref) ||
          (b.blotterId && mappedIncidentsMap.get(String(b.blotterId)))

        if (matchingInc) {
          b.is_mapped = true
          b.isMapped = true
          b.mapStatus = 'Approved'
          if (b.lat == null || b.lng == null) {
            b.lat = matchingInc.lat
            b.lng = matchingInc.lng
            b.latitude = matchingInc.lat
            b.longitude = matchingInc.lng
          }
        }
      })

      // Deduplicate incidents by unique ref / id
      const uniqueIncidentsMap = new Map()
      mappedIncidents.forEach((item) => {
        const key = item.ref || item.id
        if (key) {
          if (!uniqueIncidentsMap.has(key)) {
            uniqueIncidentsMap.set(key, item)
          } else {
            const existing = uniqueIncidentsMap.get(key)
            uniqueIncidentsMap.set(key, {
              ...existing,
              ...item,
              is_mapped: existing.is_mapped || item.is_mapped,
              isMapped: existing.isMapped || item.isMapped,
              lat: existing.lat ?? item.lat,
              lng: existing.lng ?? item.lng,
            })
          }
        }
      })

      setIncidents(Array.from(uniqueIncidentsMap.values()))
      setBlotterReports(combinedBlotter)

      // 4. Fetch Documents
      const { data: docsData, error: docsErr } = await supabase
        .from('documents')
        .select('*')
        .order('document_id', { ascending: false })

      if (!docsErr && docsData) {
        const mappedDocs = docsData.map((d) => {
          const sections = d.sections || []
          const summary = d.summary || ''

          return {
            id: d.document_id,
            title: d.title,
            ordinanceNo: d.ordinance_no || '',
            category: d.document_type || 'Lokal na Ordinansa',
            dateUploaded: d.upload_date ? new Date(d.upload_date).toLocaleDateString('en-US', {
              month: 'long',
              day: 'numeric',
              year: 'numeric'
            }) : 'Recently',
            fileFormat: d.file_format || (d.title.endsWith('.docx') ? 'DOCX' : 'PDF'),
            fileSize: d.file_size || '1.2 MB',
            isMachineReadable: d.is_machine_readable ?? true,
            chunkCount: d.chunk_count || 12,
            status: !d.is_active || d.approval_status === 'Retired' ? 'Retired' : (d.vector_status || 'Fully Indexed'),
            officialStatus: d.approval_status === 'Approved' ? 'Opisyal' : (d.approval_status === 'Retired' ? 'Naka-retire' : 'Naghihintay ng Pag-apruba'),
            summary,
            sections,
            isActive: d.is_active ?? true
          }
        })
        setDocuments(mappedDocs)
      }

      // 5. Fetch Audit Logs
      const { data: logsData, error: logsErr } = await supabase
        .from('audit_logs')
        .select('*, users(first_name, last_name, roles(role_name))')
        .order('created_at', { ascending: false })
        .limit(100)

      if (!logsErr && logsData) {
        const mappedLogs = logsData.map(l => {
          const legacyContext = unpackLegacyAuditDetails(l.details).context
          const actorName = l.actor_name_snapshot || legacyContext.actor_name_snapshot || (l.users ? `${l.users.first_name} ${l.users.last_name}`.trim() : 'System')
          const actorRole = l.actor_role_snapshot || legacyContext.actor_role_snapshot || l.users?.roles?.role_name || '—'

          const severity = normalizeAuditSeverity(l.severity || legacyContext.severity)
          const color = auditColorForSeverity(severity)

          return {
            id: l.audit_id,
            actorId: l.actor_id || null,
            targetTable: l.target_table || legacyContext.target_table || '',
            targetId: l.target_id ?? null,
            targetKey: l.target_key || legacyContext.target_key || '',
            actionType: l.action_type || '',
            severity,
            source: l.source || legacyContext.source || '',
            ipAddress: l.ip_address || legacyContext.ip_address || '',
            metadata: l.metadata || legacyContext.metadata || {},
            actorName,
            actorRole,
            action: unpackLegacyAuditDetails(l.details).action || l.action_type,
            createdAt: l.created_at,
            rawEvent: { audit_id: l.audit_id, actor_id: l.actor_id, actor_name_snapshot: l.actor_name_snapshot || legacyContext.actor_name_snapshot, actor_role_snapshot: l.actor_role_snapshot || legacyContext.actor_role_snapshot, action_type: l.action_type, target_table: l.target_table || legacyContext.target_table, target_id: l.target_id, target_key: l.target_key || legacyContext.target_key, severity, source: l.source || legacyContext.source, ip_address: l.ip_address || legacyContext.ip_address, metadata: l.metadata || legacyContext.metadata, details: unpackLegacyAuditDetails(l.details).action, legacy_context: Object.keys(legacyContext).length ? legacyContext : undefined, created_at: l.created_at },
            timestamp: new Date(l.created_at).toLocaleString('en-US', {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
              hour12: true
            }),
            color
          }
        })
        setAuditLog(mappedLogs)
      }

      // 6. Fetch Emergency Contacts
      const { data: contactsData, error: contactsErr } = await supabase
        .from('emergency_contacts')
        .select('*')
        .order('contact_id', { ascending: true })

      if (!contactsErr && contactsData) {
        setEmergencyContacts(contactsData.map(c => ({
          id: c.contact_id,
          agencyName: c.agency_name,
          contactPerson: c.contact_person || '',
          phoneNumber: c.phone_number,
          category: c.category || 'Emergency',
          isActive: c.is_active ?? true,
          authorizedBy: c.authorized_by || null
        })))
      }

      // 7. Fetch Notifications
      const { data: notificationsData, error: notificationsErr } = await supabase
        .from('notifications')
        .select(`
          *,
          sender:users!sent_by (
            first_name,
            last_name,
            roles (
              role_name
            )
          )
        `)
        .order('created_at', { ascending: false })

      if (!notificationsErr && notificationsData) {
        const mappedAlerts = notificationsData.map(n => {
          const titleStr = n.title || ''
          const match = titleStr.match(/^\[(.*?)\s*\|\s*(.*?)\]\s*(.*)$/)
          let target = 'Lahat ng Residente'
          let level = 'Normal na Pagpapayo'
          let actualTitle = titleStr
          if (match) {
            target = match[1]
            level = match[2]
            actualTitle = match[3]
          }

          const senderName = n.sender
            ? `${n.sender.first_name} ${n.sender.last_name}`.trim()
            : 'System'

          return {
            id: n.id ?? n.notification_id,
            title: actualTitle,
            message: n.message,
            target,
            level,
            type: n.notification_type || 'Community Announcement',
            sentBy: senderName,
            sentAt: new Date(n.created_at).toLocaleString('en-PH', {
              month: 'long',
              day: 'numeric',
              year: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
            })
          }
        })
        setAlertHistory(mappedAlerts)
      }
    } catch (err) {
      console.error('Error loading data from Supabase:', err)
    } finally {
      setLoading(false)
    }
  }

  // Initial setup and Supabase Realtime Subscriptions
  useEffect(() => {
    const init = async () => {
      await fetchData()
    }
    init()

    // Realtime listener for incoming mobile reports & blotters
    const realtimeChannel = supabase
      .channel('public-datacontext-updates')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'reports' },
        () => {
          fetchData()
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pre_blotters' },
        () => {
          fetchData()
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'service_complaints' },
        () => {
          fetchData()
        }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'bb_dashboard_events' },
        () => {
          // This detail-free event also arrives when the changed report itself
          // becomes hidden by RLS (for example Pending -> Investigating).
          fetchData()
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'notifications' },
        () => {
          fetchData()
        }
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'users' }, () => {
        fetchData()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'documents' }, () => {
        fetchData()
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'audit_logs' }, () => {
        fetchData()
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bb_blotter_events' }, () => {
        fetchData()
      })
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bb_service_events' }, () => {
        fetchData()
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'emergency_contacts' }, () => {
        fetchData()
      })
      .subscribe()

    return () => {
      supabase.removeChannel(realtimeChannel)
    }
  }, [user])

  const addAuditEntry = async (action, options = {}) => {
    try {
      const { data: { user: authUser } } = await supabase.auth.getUser()
      const text = String(action || '').trim().slice(0, 4000)
      const pathname = typeof window === 'undefined' ? '' : window.location.pathname
      const inferredTargetKey = inferAuditTargetKey(text)
      const targetKey = options.targetKey == null
        ? (inferredTargetKey || (/users|profile|first-login/.test(pathname) ? user?.id : null))
        : String(options.targetKey)
      const actionId = text.match(/\b(?:user|account|contact|incident|report|notification)\s*(?:id)?\s*[#:]?\s*(\d+)\b/i)?.[1]
      const targetIdNumber = options.targetId == null ? (actionId ? Number(actionId) : null) : Number(options.targetId)
      const targetId = Number.isSafeInteger(targetIdNumber) && targetIdNumber >= 0 ? targetIdNumber : null
      const targetTable = String(options.targetTable || inferAuditTable(text, pathname) || '').slice(0, 50) || null
      const severity = normalizeAuditSeverity(options.severity)
      const metadata = sanitizeAuditMetadata({
        outcome: options.outcome || 'success',
        ...(options.attemptCount !== undefined ? { failed_attempt_count: options.attemptCount } : {}),
        ...(options.metadata && typeof options.metadata === 'object' ? options.metadata : {}),
        ...(options.before !== undefined ? { before: options.before } : {}),
        ...(options.after !== undefined ? { after: options.after } : {}),
        ...(targetKey ? { target_reference: targetKey } : {}),
      })
      const legacy = {
        actor_id: authUser?.id || user?.id || null,
        action_type: classifyAuditAction(text, options.eventType),
        target_table: targetTable,
        target_id: targetId,
        details: text,
      }
      const enriched = {
        ...legacy,
        actor_name_snapshot: String(options.actorName || user?.name || '').slice(0, 160) || null,
        actor_role_snapshot: String(options.actorRole || user?.role || '').slice(0, 100) || null,
        target_key: targetKey?.slice(0, 200) || null,
        source: String(options.source || `web-admin:${pathname.replace(/^\//, '') || 'app'}`).slice(0, 120),
        severity,
        metadata,
      }
      const legacyContext = { actor_name_snapshot: enriched.actor_name_snapshot, actor_role_snapshot: enriched.actor_role_snapshot, target_table: enriched.target_table, target_key: enriched.target_key, source: enriched.source, severity: enriched.severity, metadata: enriched.metadata }
      const { error: insertError } = await supabase.from('audit_logs').insert([enriched])
      if (insertError) {
        const schemaNeedsUpdate = ['42703','PGRST204','PGRST200'].includes(insertError.code)
          || (insertError.code === '23514' && /audit_logs_severity_check|severity/i.test(insertError.message || ''))
          || /column .* does not exist|schema cache/i.test(insertError.message || '')
        if (!schemaNeedsUpdate) throw insertError
        const fallbackLegacy = { ...legacy, details: `${text}\n\n[AUDIT_CONTEXT]${JSON.stringify(legacyContext)}` }
        const { error: legacyError } = await supabase.from('audit_logs').insert([fallbackLegacy])
        if (legacyError) throw legacyError
        console.warn('[audit] Extended audit fields are not installed yet; stored the compatible legacy event.', insertError.message)
      }

      const { data: logsData, error: logsErr } = await supabase
        .from('audit_logs')
        .select('*, users(first_name, last_name, roles(role_name))')
        .order('created_at', { ascending: false })
        .limit(100)

      if (!logsErr && logsData) {
        const mappedLogs = logsData.map(l => {
          const legacyContext = unpackLegacyAuditDetails(l.details).context
          const name = l.actor_name_snapshot || legacyContext.actor_name_snapshot || (l.users ? `${l.users.first_name} ${l.users.last_name}`.trim() : 'System')
          const role = l.actor_role_snapshot || legacyContext.actor_role_snapshot || l.users?.roles?.role_name || '—'
          const storedSeverity = normalizeAuditSeverity(l.severity || legacyContext.severity)
          const logColor = auditColorForSeverity(storedSeverity)

          return {
            id: l.audit_id,
            actorId: l.actor_id || null,
            targetTable: l.target_table || legacyContext.target_table || '',
            targetId: l.target_id ?? null,
            targetKey: l.target_key || legacyContext.target_key || '',
            actionType: l.action_type || '',
            severity: storedSeverity,
            source: l.source || legacyContext.source || '',
            ipAddress: l.ip_address || legacyContext.ip_address || '',
            metadata: l.metadata || legacyContext.metadata || {},
            actorName: name,
            actorRole: role,
            action: unpackLegacyAuditDetails(l.details).action || l.action_type,
            createdAt: l.created_at,
            rawEvent: { audit_id: l.audit_id, actor_id: l.actor_id, actor_name_snapshot: l.actor_name_snapshot || legacyContext.actor_name_snapshot, actor_role_snapshot: l.actor_role_snapshot || legacyContext.actor_role_snapshot, action_type: l.action_type, target_table: l.target_table || legacyContext.target_table, target_id: l.target_id, target_key: l.target_key || legacyContext.target_key, severity: storedSeverity, source: l.source || legacyContext.source, ip_address: l.ip_address || legacyContext.ip_address, metadata: l.metadata || legacyContext.metadata, details: unpackLegacyAuditDetails(l.details).action, legacy_context: Object.keys(legacyContext).length ? legacyContext : undefined, created_at: l.created_at },
            timestamp: new Date(l.created_at).toLocaleString('en-US', {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
              hour: 'numeric',
              minute: '2-digit',
              hour12: true
            }),
            color: logColor
          }
        })
        setAuditLog(mappedLogs)
      }
    } catch (err) {
      console.error('Error adding audit entry:', err)
    }
  }

  const updateUser = async (id, patch) => {
    try {
      if (patch.role) assertCan('userAccounts', 'assignRole')
      else if (patch.status) assertCan('userAccounts', 'approve')
      else if (patch.verified !== undefined || patch.barangayIdStatus !== undefined) assertAny('userAccounts', ['verify', 'approve'])
      else assertCan('userAccounts', 'update')
      let updateFields = {}
      if (patch.name) {
        const parts = patch.name.trim().split(' ')
        updateFields.first_name = parts[0]
        updateFields.last_name = parts.slice(1).join(' ')
      }
      if (patch.phone) updateFields.mobile_number = patch.phone
      if (patch.address) updateFields.address = patch.address
      if (patch.status) updateFields.approval_status = patch.status
      if (patch.verified) updateFields.verification_status = patch.verified === 'Verified' ? 'Verified' : 'Pending'
      if (patch.barangayIdStatus) updateFields.verification_status = patch.barangayIdStatus

      if (patch.role) {
        const { data: roleObj } = await supabase
          .from('roles')
          .select('role_id')
          .in('role_name', roleLookupNames(patch.role))
          .limit(1)
          .maybeSingle()
        if (!roleObj) throw new Error('The role was not found.')
        updateFields.role_id = roleObj.role_id
      }

      if (!Object.keys(updateFields).length) return { success: false, error: 'Hindi pa ito nase-save ng database, kaya walang nabago.' }
      const { data, error } = await supabase
        .from('users')
        .update(updateFields)
        .eq('id', id)
        .select('id')
      if (error || !data?.length) throw error || new Error('No account was changed.')

      fetchData()
      return { success: true }
    } catch (err) {
      console.error('Error updating user:', err)
      return { success: false }
    }
  }

  const addUser = async (newUser) => {
    try {
      assertCan('userAccounts', 'create')
      const { data: roleObj } = await supabase
        .from('roles')
        .select('role_id')
        .eq('role_name', newUser.role || 'Residente')
        .single()

      const parts = newUser.name.trim().split(' ')
      const first_name = parts[0] || 'New'
      const last_name = parts.slice(1).join(' ') || 'User'

      await supabase
        .from('users')
        .insert([{
          id: newUser.id || undefined,
          first_name,
          last_name,
          role_id: roleObj?.role_id,
          email: newUser.email,
          mobile_number: newUser.phone,
          address: newUser.address || 'N/A',
          verification_status: newUser.verified === 'Verified' ? 'Verified' : 'Pending',
          approval_status: newUser.status || 'Pending'
        }])

      fetchData()
    } catch (err) {
      console.error('Error adding user:', err)
    }
  }

  const removeUser = async (id) => {
    try {
      assertCan('userAccounts', 'delete')
      const { data, error } = await supabase
        .from('users')
        .delete()
        .eq('id', id)
        .select('id')
      if (error || !data?.length) throw error || new Error('No account was removed.')
      fetchData()
      return { success: true }
    } catch (err) {
      console.error('Error removing user:', err)
      return { success: false, error: 'Hindi natanggal ang account. Maaaring may mga record pa itong konektado o kulang ang pahintulot.' }
    }
  }

  const suspendUserByName = async (name) => {
    try {
      assertCan('userAccounts', 'update')
      const parts = name.trim().split(' ')
      const first_name = parts[0] || ''
      const last_name = parts.slice(1).join(' ') || ''

      // A name can belong to more than one person, so nobody is suspended unless it is clear who is meant.
      const { data: found, error: readError } = await supabase.from('users').select('id').eq('first_name', first_name).eq('last_name', last_name).limit(2)
      if (readError) throw readError
      if (found.length !== 1) return { success: false, error: found.length ? 'May higit sa isang account na may ganitong pangalan. Suspendihin ito sa User Accounts.' : 'Walang nahanap na account na may ganitong pangalan.' }
      const { data, error } = await supabase
        .from('users')
        .update({ approval_status: 'Suspended' })
        .eq('id', found[0].id)
        .select('id')
      if (error || !data?.length) throw error || new Error('No account was changed.')

      fetchData()
      return { success: true }
    } catch (err) {
      console.error('Error suspending user:', err)
      return { success: false, error: 'Hindi na-suspend ang account.' }
    }
  }

  const addEmergencyContact = async (contact) => {
    try {
      assertCan('directory', 'create')
      const { data, error } = await supabase.from('emergency_contacts').insert([{
        agency_name: contact.agencyName,
        contact_person: contact.contactPerson || '',
        phone_number: contact.phoneNumber,
        category: contact.category,
        is_active: contact.isActive ?? true,
        authorized_by: user?.id || null
      }]).select('contact_id').single()
      if (error) throw error
      fetchData()
      return { success: true, id: data.contact_id }
    } catch (err) {
      console.error('Error adding emergency contact:', err)
      return { success: false, error: err.message }
    }
  }

  const updateEmergencyContact = async (id, patch) => {
    try {
      assertAny('directory', ['update', 'approve'])
      const updateFields = {}
      if (patch.agencyName !== undefined) updateFields.agency_name = patch.agencyName
      if (patch.contactPerson !== undefined) updateFields.contact_person = patch.contactPerson
      if (patch.phoneNumber !== undefined) updateFields.phone_number = patch.phoneNumber
      if (patch.category !== undefined) updateFields.category = patch.category
      if (patch.isActive !== undefined) {
        updateFields.is_active = patch.isActive
        if (patch.isActive) {
          updateFields.authorized_by = user?.id || null
        }
      }

      const { data, error } = await supabase
        .from('emergency_contacts')
        .update(updateFields)
        .eq('contact_id', id)
        .select('contact_id')
        .maybeSingle()
      if (error || !data) throw error || new Error('Emergency contact was not found.')
      fetchData()
      return { success: true, id: data.contact_id }
    } catch (err) {
      console.error('Error updating emergency contact:', err)
      return { success: false, error: err.message }
    }
  }

  const deleteEmergencyContact = async (id) => {
    try {
      assertCan('directory', 'delete')
      const { data, error } = await supabase
        .from('emergency_contacts')
        .delete()
        .eq('contact_id', id)
        .select('contact_id')
        .maybeSingle()
      if (error || !data) throw error || new Error('Emergency contact was not found.')
      fetchData()
      return { success: true, id: data.contact_id }
    } catch (err) {
      console.error('Error deleting emergency contact:', err)
      return { success: false, error: err.message }
    }
  }

  const mapIncidentLocation = async (refOrId, { lat, lng, location, address, report } = {}, auditOptions = {}) => {
    try {
      assertAny('gis', ['create', 'update'])
      if (lat == null || lng == null) {
        throw new Error('Pumili muna ng lokasyon sa mapa bago i-map ang insidente.')
      }
      const parsedLat = parseFloat(lat)
      const parsedLng = parseFloat(lng)
      if (isNaN(parsedLat) || isNaN(parsedLng) || parsedLat < -90 || parsedLat > 90 || parsedLng < -180 || parsedLng > 180) {
        throw new Error('Di-wastong coordinates ng lokasyon. Siguraduhing nasa wastong saklaw ang latitude at longitude.')
      }

      let reviewerId = null
      if (user?.id && users.some((u) => u.id === user.id)) {
        reviewerId = user.id
      }

      const existingReport = report || blotterReports.find(r => r.id === refOrId || r.ref === refOrId || String(r.blotterId) === String(refOrId))
      const existingIncident = incidents.find(i => i.ref === refOrId || i.id === refOrId || String(i.blotterId) === String(refOrId))

      const targetLocation = (location || address || existingReport?.location || existingReport?.address || existingReport?.where || existingIncident?.location || 'Quezon City').trim() || 'Quezon City'

      let pb = null
      let rep = null
      let isNewlyCreated = false

      // 1. Try finding by numeric blotter_id in pre_blotters
      const candidateBlotterIds = [
        existingReport?.blotterId,
        existingIncident?.blotterId,
        !isNaN(Number(refOrId)) ? Number(refOrId) : null,
        typeof refOrId === 'string' && refOrId.startsWith('SC-') && !isNaN(Number(refOrId.slice(3))) ? Number(refOrId.slice(3)) : null,
      ].filter(Boolean)

      for (const bId of candidateBlotterIds) {
        const { data } = await supabase
          .from('pre_blotters')
          .select('blotter_id, extraction_id, reference_no, status')
          .eq('blotter_id', bId)
          .maybeSingle()
        if (data) {
          pb = data
          break
        }
      }

      // 2. Try candidate reference numbers in pre_blotters
      if (!pb) {
        const candidateRefs = [
          refOrId,
          existingReport?.ref,
          existingReport?.id,
          existingReport?.reference_no,
          existingIncident?.ref,
          existingIncident?.id,
        ].filter(Boolean)

        for (const refCandidate of candidateRefs) {
          const { data } = await supabase
            .from('pre_blotters')
            .select('blotter_id, extraction_id, reference_no, status')
            .eq('reference_no', refCandidate)
            .maybeSingle()
          if (data) {
            pb = data
            break
          }
        }
      }

      // 3. Check reports table to link if applicable
      const dbTarget = existingReport?.dbId || refOrId
      const isUuid = typeof dbTarget === 'string' && dbTarget.includes('-') && dbTarget.length > 20
      if (isUuid) {
        const { data } = await supabase
          .from('reports')
          .select('id, reference_no, status, full_details')
          .eq('id', dbTarget)
          .maybeSingle()
        if (data) rep = data
      }
      if (!rep) {
        const candidateRefs = [refOrId, existingReport?.ref, existingReport?.id, existingReport?.reference_no].filter(Boolean)
        for (const refCandidate of candidateRefs) {
          const { data } = await supabase
            .from('reports')
            .select('id, reference_no, status, full_details')
            .eq('reference_no', refCandidate)
            .maybeSingle()
          if (data) {
            rep = data
            break
          }
        }
      }

      // 4. Standalone blotters store GIS data in pre_blotters. Reports remain in
      // reports and receive explicit GIS metadata below; do not duplicate them.
      if (!pb && !rep) {
        let refNo = rep?.reference_no || existingReport?.ref || existingReport?.id || (typeof refOrId === 'string' ? refOrId : `SC-${Math.floor(100000 + Math.random() * 900000)}`)

        // Quick check if a pre_blotter already exists with this reference_no
        const { data: existingPbByRef } = await supabase
          .from('pre_blotters')
          .select('blotter_id, extraction_id, reference_no, status')
          .eq('reference_no', refNo)
          .maybeSingle()

        if (existingPbByRef) {
          pb = existingPbByRef
        } else {
          const reportTitle = existingReport?.title || existingReport?.classification || existingIncident?.title || 'Flooding / Drainage'
          let safeIsoDate = new Date().toISOString()
          try {
            const rawCandidate = existingReport?.rawDate || existingReport?.dateISO || existingReport?.datetime
            if (rawCandidate) {
              const parsed = new Date(rawCandidate)
              if (!isNaN(parsed.getTime())) safeIsoDate = parsed.toISOString()
            }
          } catch {
            // fallback to now
          }

          const filedByName = existingReport?.filedBy || 'Residente'
          const narrative = existingReport?.how || existingReport?.excerpt || existingReport?.what || reportTitle

          const { data: ext, error: extErr } = await supabase
            .from('ai_extractions')
            .insert([{
              incident_type: reportTitle,
              incident_datetime: safeIsoDate,
              incident_location: targetLocation,
              complainant: filedByName,
              narrative_summary: narrative,
              json_output: {
                what: existingReport?.what || reportTitle,
                who: existingReport?.who || 'Hindi Alam',
                where: targetLocation,
                when: existingReport?.when || safeIsoDate,
                why: existingReport?.why || 'N/A',
                how: narrative,
                classification: existingReport?.classification || reportTitle,
                severity: existingReport?.severity || 'Katamtaman',
                phone: existingReport?.complainantPhone || '',
                address: existingReport?.complainantAddress || '',
                gender: existingReport?.complainantGender || '',
                age: existingReport?.complainantAge || null,
                is_minor: existingReport?.isMinor || false,
              }
            }])
            .select()

          if (!extErr && ext && ext[0]) {
            const { data: newPb, error: newPbErr } = await supabase
              .from('pre_blotters')
              .insert([{
                reference_no: refNo,
                extraction_id: ext[0].extraction_id,
                status: existingReport?.status || rep?.status || 'Sinuri',
                latitude: parsedLat,
                longitude: parsedLng,
                map_status: 'Approved',
                map_reviewed_at: new Date().toISOString(),
                incident_type: reportTitle,
                location_address: targetLocation,
              }])
              .select()

            if (!newPbErr && newPb && newPb[0]) {
              pb = newPb[0]
              isNewlyCreated = true
            } else if (newPbErr) {
              console.warn('Insert pre_blotters failed, retrying with unique ref:', newPbErr)
              const altRef = `SC-${Math.floor(100000 + Math.random() * 900000)}`
              const { data: retryPb } = await supabase
                .from('pre_blotters')
                .insert([{
                  reference_no: altRef,
                  extraction_id: ext[0].extraction_id,
                  status: existingReport?.status || rep?.status || 'Sinuri',
                  latitude: parsedLat,
                  longitude: parsedLng,
                  map_status: 'Approved',
                  map_reviewed_at: new Date().toISOString(),
                  incident_type: reportTitle,
                  location_address: targetLocation,
                }])
                .select()
              if (retryPb && retryPb[0]) {
                pb = retryPb[0]
                isNewlyCreated = true
              }
            }
          }
        }
      }

      if (pb && !isNewlyCreated) {
        const pbUpdate = {
          latitude: parsedLat,
          longitude: parsedLng,
          location_address: targetLocation,
          map_status: 'Approved',
          map_reviewed_at: new Date().toISOString(),
        }

        let { error: pbErr } = await supabase
          .from('pre_blotters')
          .update(pbUpdate)
          .eq('blotter_id', pb.blotter_id)

        if (pbErr && pb.reference_no) {
          console.warn('Update by blotter_id failed, trying reference_no:', pbErr)
          const { error: pbRefErr } = await supabase
            .from('pre_blotters')
            .update(pbUpdate)
            .eq('reference_no', pb.reference_no)
          if (pbRefErr) {
            console.error('Update by reference_no failed:', pbRefErr)
            throw new Error(pbRefErr.message || 'Hindi na-save ang lokasyon ng insidente.')
          }
        } else if (pbErr) {
          console.error('Update pre_blotters error:', pbErr)
          throw new Error(pbErr.message || 'Hindi na-save ang lokasyon ng insidente.')
        }

        if (pb.extraction_id && targetLocation) {
          try {
            await supabase
              .from('ai_extractions')
              .update({ incident_location: targetLocation })
              .eq('extraction_id', pb.extraction_id)
          } catch (e) {
            console.warn('Non-fatal error updating ai_extractions:', e)
          }
        }
      }

      // Publish an existing report directly. GIS metadata lives in full_details so
      // this remains compatible with databases that do not yet have map columns
      // on reports.
      if (rep) {
        const currentDetails = rep.full_details || existingReport?.intakeDetails || {}
        let { data: savedReport, error: repErr } = await supabase.rpc('bb_publish_report_gis', {
          p_report_id: rep.id,
          p_latitude: parsedLat,
          p_longitude: parsedLng,
          p_location: targetLocation,
        })
        // Compatibility while the migration is being deployed.
        if (repErr && ['42883', 'PGRST202'].includes(repErr.code)) {
          const fallback = await supabase
            .from('reports')
            .update({
              location: targetLocation,
              full_details: {
                ...currentDetails,
                staffLocationPin: { latitude: parsedLat, longitude: parsedLng },
                gisMapped: true,
                mapStatus: 'Approved',
                gisMappedAt: new Date().toISOString(),
              },
            })
            .eq('id', rep.id)
            .select('id, reference_no, status, location, full_details')
            .maybeSingle()
          savedReport = fallback.data
          repErr = fallback.error
        }
        if (repErr) {
          throw new Error(repErr.message || 'Hindi na-save ang GIS pin ng report.')
        }
        if (!savedReport || savedReport.full_details?.gisMapped !== true) {
          throw new Error('Hindi tinanggap ng database ang GIS pin. Walang report na na-update.')
        }
        rep = savedReport
      }

      if (!pb && !rep) {
        throw new Error('Hindi nagawa ang GIS record. Pakisubukan muli o tingnan ang database migration.')
      }

      const matchId = pb?.reference_no || rep?.reference_no || refOrId
      const finalBlotterId = pb?.blotter_id || existingReport?.blotterId

      // Reactively and optimistically synchronize local React state
      setBlotterReports((prev) =>
        prev.map((b) => {
          const isMatch =
            b.id === refOrId ||
            b.ref === refOrId ||
            b.id === matchId ||
            b.ref === matchId ||
            (finalBlotterId && String(b.blotterId) === String(finalBlotterId)) ||
            (rep?.id && b.dbId === rep.id)
          if (isMatch) {
            return {
              ...b,
              lat: parsedLat,
              lng: parsedLng,
              latitude: parsedLat,
              longitude: parsedLng,
              location: targetLocation,
              address: targetLocation,
              is_mapped: true,
              isMapped: true,
              mapStatus: 'Approved',
              mappedAt: new Date().toISOString(),
            }
          }
          return b
        })
      )

      setIncidents((prev) => {
        let matched = false
        const updated = prev.map((inc) => {
          const isMatch =
            inc.ref === refOrId ||
            inc.id === refOrId ||
            inc.ref === matchId ||
            inc.id === matchId ||
            (finalBlotterId && String(inc.blotterId) === String(finalBlotterId))
          if (isMatch) {
            matched = true
            return {
              ...inc,
              lat: parsedLat,
              lng: parsedLng,
              latitude: parsedLat,
              longitude: parsedLng,
              location: targetLocation,
              address: targetLocation,
              is_mapped: true,
              isMapped: true,
              mapStatus: 'Approved',
            }
          }
          return inc
        })
        if (!matched && existingReport) {
          updated.unshift({
            id: matchId,
            ref: matchId,
            blotterId: finalBlotterId,
            title: existingReport.title || 'Kaganapan',
            classification: existingReport.classification || existingReport.title || 'Kaganapan',
            severity: existingReport.severity || 'Katamtaman',
            excerpt: existingReport.how || existingReport.excerpt || existingReport.title || '',
            location: targetLocation,
            address: targetLocation,
            dateISO: existingReport.rawDate || new Date().toISOString(),
            lat: parsedLat,
            lng: parsedLng,
            latitude: parsedLat,
            longitude: parsedLng,
            sector: existingReport.sector || 'Sector 1',
            mapStatus: 'Approved',
            is_mapped: true,
            isMapped: true,
            filedBy: existingReport.filedBy || 'Residente',
            status: existingReport.status || 'Inimbestigahan',
          })
        }
        return updated
      })

      addAuditEntry(auditOptions.action || `I-map ang insidente ${refOrId} sa GIS map`, {
        color: auditOptions.color || 'green', eventType: auditOptions.eventType || 'map', targetTable: existingReport ? 'reports' : 'incidents', targetKey: String(refOrId),
        before: auditOptions.before ?? { mapped: Boolean(existingIncident?.isMapped ?? existingIncident?.is_mapped), map_status: existingIncident?.mapStatus || 'Pending' },
        after: auditOptions.after ?? { mapped: true, map_status: 'Approved', location_updated: Boolean(targetLocation) },
      })

      // The mutation above is verified through a database read-back. Keep the
      // synchronized local record visible instead of replacing it with a second,
      // overlapping full-page fetch.
      return { success: true, ref: matchId }
    } catch (err) {
      console.error('Error in mapIncidentLocation:', err)
      throw err
    }
  }

  const unmapIncidentLocation = async (refOrId, auditOptions = {}) => {
    try {
      assertCan('gis', 'update')
      const existingReport = blotterReports.find(r => r.id === refOrId || r.ref === refOrId || String(r.blotterId) === String(refOrId))
      const existingIncident = incidents.find(i => i.ref === refOrId || i.id === refOrId || String(i.blotterId) === String(refOrId))

      let pb = null

      const targetBlotterId = existingReport?.blotterId || (!isNaN(Number(refOrId)) ? Number(refOrId) : null)
      if (targetBlotterId) {
        const { data } = await supabase
          .from('pre_blotters')
          .select('blotter_id, extraction_id')
          .eq('blotter_id', targetBlotterId)
          .maybeSingle()
        if (data) pb = data
      }
      if (!pb) {
        const candidateRefs = [refOrId, existingReport?.ref, existingReport?.id, existingIncident?.ref].filter(Boolean)
        for (const refCandidate of candidateRefs) {
          const { data } = await supabase
            .from('pre_blotters')
            .select('blotter_id, extraction_id')
            .eq('reference_no', refCandidate)
            .maybeSingle()
          if (data) {
            pb = data
            break
          }
        }
      }

      if (pb) {
        const pbUnmap = {
          latitude: null,
          longitude: null,
          map_status: 'Pending',
        }
        let { error: pbErr } = await supabase
          .from('pre_blotters')
          .update(pbUnmap)
          .eq('blotter_id', pb.blotter_id)

        if (pbErr) {
          console.error('Error unmapping pre_blotters:', pbErr)
          throw new Error('Hindi na-save ang mapping ng insidente. Pakisubukan muli.')
        }
      }

      setBlotterReports((prev) =>
        prev.map((b) => {
          const isMatch = b.id === refOrId || b.ref === refOrId || (pb && String(b.blotterId) === String(pb.blotter_id))
          if (isMatch) {
            return {
              ...b,
              lat: null,
              lng: null,
              latitude: null,
              longitude: null,
              is_mapped: false,
              isMapped: false,
              mapStatus: 'Pending',
            }
          }
          return b
        })
      )

      setIncidents((prev) =>
        prev.map((i) => {
          const isMatch = i.ref === refOrId || i.id === refOrId || (pb && String(i.blotterId) === String(pb.blotter_id))
          if (isMatch) {
            return {
              ...i,
              lat: null,
              lng: null,
              latitude: null,
              longitude: null,
              is_mapped: false,
              isMapped: false,
              mapStatus: 'Pending',
            }
          }
          return i
        })
      )

      addAuditEntry(auditOptions.action || `Inalis sa GIS map ang insidente ${refOrId}`, {
        color: auditOptions.color || 'orange', eventType: auditOptions.eventType || 'map', targetTable: existingReport ? 'reports' : 'incidents', targetKey: String(refOrId),
        before: auditOptions.before ?? { mapped: Boolean(existingIncident?.isMapped ?? existingIncident?.is_mapped), map_status: existingIncident?.mapStatus || 'Approved' },
        after: auditOptions.after ?? { mapped: false, map_status: 'Pending' },
      })

      // Immediately refetch from backend so database is the absolute source of truth
      await fetchData()

      return { success: true }
    } catch (err) {
      console.error('Error in unmapIncidentLocation:', err)
      throw err
    }
  }

  const addBlotterReport = async (reportData) => {
    try {
      assertCan('blotter', 'create')
      let reviewerId = null
      if (user?.id && users.some((u) => u.id === user.id)) {
        reviewerId = user.id
      }

      const isMapped = Boolean(reportData.isMapped) && reportData.lat != null && reportData.lng != null
      const parsedLat = isMapped ? parseFloat(reportData.lat) : null
      const parsedLng = isMapped ? parseFloat(reportData.lng) : null
      const refNo = reportData.ref || `SC-${Math.floor(100000 + Math.random() * 900000)}`
      const isoDate = reportData.dateISO ? new Date(reportData.dateISO).toISOString() : new Date().toISOString()
      const titleValue = reportData.title || reportData.classification || 'Kaganapan'
      const classificationValue = reportData.classification || titleValue
      const locationValue = reportData.location || reportData.where || 'Quezon City'

      const { data: ext, error: extErr } = await supabase
        .from('ai_extractions')
        .insert([{
          incident_type: titleValue,
          incident_datetime: isoDate,
          incident_location: locationValue,
          complainant: reportData.filedBy || 'Residente',
          respondent: reportData.who || 'Hindi Alam',
          narrative_summary: reportData.how || reportData.excerpt || reportData.what || '',
          json_output: {
            what: reportData.what || titleValue,
            who: reportData.who || 'Hindi Alam',
            where: locationValue,
            when: reportData.when || isoDate,
            why: reportData.why || 'N/A',
            how: reportData.how || reportData.excerpt || '',
            classification: classificationValue,
            severity: reportData.severity || 'Katamtaman',
            phone: reportData.complainantPhone || '',
            address: reportData.complainantAddress || '',
            gender: reportData.complainantGender || '',
            age: reportData.complainantAge || null,
            is_minor: reportData.isMinor || false,
          }
        }])
        .select()

      if (extErr) throw new Error(extErr.message || 'Hindi maipasok ang AI extraction record.')

      const { data: sec } = await supabase
        .from('barangay_sectors')
        .select('sector_id')
        .eq('sector_name', reportData.sector || 'Sector 1')
        .maybeSingle()

      const pbInsert = {
        reference_no: refNo,
        extraction_id: ext[0].extraction_id,
        sector_id: sec?.sector_id || null,
        latitude: parsedLat,
        longitude: parsedLng,
        status: reportData.status || 'Sinuri',
        remarks: reportData.remarks || '',
        map_status: isMapped ? 'Approved' : 'Pending',
        map_reviewed_at: isMapped ? new Date().toISOString() : null,
      }

      const { data: pbData, error: pbErr } = await supabase
        .from('pre_blotters')
        .insert([pbInsert])
        .select()

      if (pbErr) {
        await supabase.from('ai_extractions').delete().eq('extraction_id', ext[0].extraction_id)
        throw new Error(pbErr.message || 'Hindi maipasok ang pre-blotter record.')
      }

      const newReportItem = {
        id: refNo,
        ref: refNo,
        blotterId: pbData?.[0]?.blotter_id,
        reportType: 'blotter',
        isFormReport: false,
        rawDate: isoDate,
        title: titleValue,
        status: reportData.status || 'Sinuri',
        datetime: new Date(isoDate).toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true
        }).toUpperCase(),
        filedBy: reportData.filedBy || 'Residente',
        what: reportData.what || titleValue,
        who: reportData.who || 'Hindi Alam',
        where: locationValue,
        location: locationValue,
        address: locationValue,
        when: reportData.when || 'N/A',
        why: reportData.why || 'N/A',
        how: reportData.how || reportData.excerpt || 'N/A',
        severity: reportData.severity || 'Katamtaman',
        sector: reportData.sector || 'Sector 1',
        lat: parsedLat,
        lng: parsedLng,
        latitude: parsedLat,
        longitude: parsedLng,
        is_mapped: isMapped,
        isMapped,
        hearingDate: '',
        hearingNote: '',
        hearingCompleted: false,
        outcome: '',
        complainantPhone: reportData.complainantPhone || 'N/A',
        complainantAddress: reportData.complainantAddress || 'N/A',
        complainantGender: reportData.complainantGender || 'N/A',
        complainantAge: reportData.complainantAge || '',
        isMinor: reportData.isMinor || false,
        mapStatus: isMapped ? 'Approved' : 'Pending',
        mappedAt: isMapped ? new Date().toISOString() : null,
        mappedBy: reviewerId,
      }

      setBlotterReports(prev => [newReportItem, ...prev])

      if (isMapped) {
        setIncidents(prev => [{
          ref: refNo,
          id: refNo,
          blotterId: pbData?.[0]?.blotter_id,
          title: titleValue,
          classification: classificationValue,
          severity: reportData.severity || 'Katamtaman',
          excerpt: reportData.how || reportData.excerpt || titleValue,
          location: locationValue,
          address: locationValue,
          dateISO: isoDate,
          lat: parsedLat,
          lng: parsedLng,
          latitude: parsedLat,
          longitude: parsedLng,
          sector: reportData.sector || 'Sector 1',
          mapStatus: 'Approved',
          is_mapped: true,
          isMapped: true,
          filedBy: reportData.filedBy || 'Residente',
          status: reportData.status || 'Sinuri',
        }, ...prev])
      }

      addAuditEntry(`Lumikha ng blotter report ${refNo} (${isMapped ? 'Naka-mapa na' : 'Hindi naka-mapa'})`, { color: 'green', eventType: 'create', targetTable: 'reports', targetKey: refNo, after: { record_type: 'blotter_report', category: classificationValue, status: reportData.status || 'Sinuri', severity: reportData.severity || 'Katamtaman', mapped: isMapped } })
      fetchData().catch(() => {})
      return { success: true, ref: refNo }
    } catch (err) {
      console.error('Error in addBlotterReport:', err)
      throw err
    }
  }

  const addIncident = async (incident) => {
    try {
      assertCan('gis', 'create')
      // If administrator picked an existing blotter report from dropdown in GIS, map that existing report!
      if (incident.existingReportId) {
        return await mapIncidentLocation(incident.existingReportId, {
          lat: incident.lat,
          lng: incident.lng,
          location: incident.location,
          address: incident.location,
        })
      }

      let reviewerId = null
      if (user?.id && users.some((u) => u.id === user.id)) {
        reviewerId = user.id
      }

      const isoDate = incident.dateISO ? new Date(incident.dateISO).toISOString() : new Date().toISOString()
      const classificationValue = incident.classification || incident.title || 'Insidente'
      const titleValue = incident.title || classificationValue
      const isMapped = incident.lat != null && incident.lng != null
      const parsedLat = isMapped ? parseFloat(incident.lat) : null
      const parsedLng = isMapped ? parseFloat(incident.lng) : null

      const [sectorRes, extRes] = await Promise.all([
        supabase
          .from('barangay_sectors')
          .select('sector_id')
          .eq('sector_name', incident.sector || 'Sector 1')
          .maybeSingle(),
        supabase
          .from('ai_extractions')
          .insert([{
            incident_type: classificationValue,
            incident_datetime: isoDate,
            incident_location: incident.location,
            narrative_summary: incident.excerpt,
            json_output: {
              what: titleValue,
              who: 'Unknown',
              where: incident.location,
              when: isoDate,
              why: 'Community hazard requiring barangay inspection and action',
              how: incident.excerpt,
              classification: classificationValue,
              severity: incident.severity || 'Katamtaman',
            }
          }])
          .select()
      ])

      const { data: ext, error: extErr } = extRes
      if (extErr) {
        console.error('Error inserting ai_extractions for incident:', extErr)
        throw new Error(extErr.message || 'Hindi maipasok ang AI extraction record.')
      }

      const sectorId = sectorRes.data?.sector_id || null
      const refNo = incident.ref || `SC-${Math.floor(100000 + Math.random() * 900000)}`
      const mapStatus = isMapped ? 'Approved' : 'Pending'

      const pbPayload = {
        reference_no: refNo,
        extraction_id: ext[0].extraction_id,
        sector_id: sectorId,
        latitude: parsedLat,
        longitude: parsedLng,
        status: 'Sinuri',
        remarks: '',
        map_status: mapStatus,
        map_reviewed_at: isMapped ? new Date().toISOString() : null,
      }

      const { data: pbData, error: pbErr } = await supabase
        .from('pre_blotters')
        .insert([pbPayload])
        .select()

      if (pbErr) {
        await supabase.from('ai_extractions').delete().eq('extraction_id', ext[0].extraction_id)
        throw new Error(pbErr.message || 'Hindi maipasok ang pre-blotter record.')
      }

      const createdIncident = {
        ref: refNo,
        id: refNo,
        blotterId: pbData?.[0]?.blotter_id,
        title: titleValue,
        classification: classificationValue,
        severity: incident.severity || 'Katamtaman',
        excerpt: incident.excerpt || '',
        location: incident.location,
        address: incident.location,
        dateISO: isoDate,
        lat: parsedLat,
        lng: parsedLng,
        latitude: parsedLat,
        longitude: parsedLng,
        sector: incident.sector || 'Sector 1',
        mapStatus: mapStatus,
        is_mapped: isMapped,
        isMapped,
        mapReviewedBy: isMapped ? reviewerId : null,
        mapReviewedAt: isMapped ? new Date().toISOString() : null,
        filedBy: 'Residente',
        status: 'Sinuri',
      }

      setIncidents((prev) => [createdIncident, ...prev.filter((i) => i.ref !== refNo)])

      // Also add to blotterReports so Digital Blotter is in sync immediately
      const newBlotterItem = {
        id: refNo,
        ref: refNo,
        blotterId: pbData?.[0]?.blotter_id,
        reportType: 'blotter',
        isFormReport: false,
        rawDate: isoDate,
        title: titleValue,
        status: 'Sinuri',
        datetime: new Date(isoDate).toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
          hour12: true
        }).toUpperCase(),
        filedBy: 'Residente',
        what: titleValue,
        who: 'Hindi Alam',
        where: incident.location,
        location: incident.location,
        address: incident.location,
        when: isoDate,
        why: 'N/A',
        how: incident.excerpt || '',
        severity: incident.severity || 'Katamtaman',
        sector: incident.sector || 'Sector 1',
        lat: parsedLat,
        lng: parsedLng,
        latitude: parsedLat,
        longitude: parsedLng,
        is_mapped: isMapped,
        isMapped,
        mapStatus: mapStatus,
        hearingDate: '',
        hearingNote: '',
        hearingCompleted: false,
        outcome: '',
        complainantPhone: 'N/A',
        complainantAddress: incident.location || 'N/A',
        complainantGender: 'N/A',
        complainantAge: '',
        isMinor: false,
      }
      setBlotterReports((prev) => [newBlotterItem, ...prev.filter((b) => b.id !== refNo)])

      addAuditEntry(`Nagdagdag ng insidente ${refNo} (${isMapped ? 'Naka-mapa na' : 'Hindi naka-mapa'})`, { color: 'blue', eventType: 'create', targetTable: 'incidents', targetKey: refNo, after: { title: titleValue, classification: classificationValue, severity: incident.severity || 'Katamtaman', map_status: mapStatus, mapped: isMapped } })
      fetchData().catch((e) => console.error('Background sync error:', e))

      return { success: true, data: createdIncident }
    } catch (err) {
      console.error('Error adding incident:', err)
      throw err
    }
  }

  const setIncidentMapStatus = async (ref, status) => {
    try {
      assertCan('gis', 'update')
      const isApproved = status === 'Approved'
      if (!isApproved) {
        return await unmapIncidentLocation(ref, { action: `Tinanggihan ang pin ${ref} para sa mapa`, eventType: 'reject', color: 'orange', before: { map_status: 'Pending', published: false }, after: { map_status: 'Pending', published: false, review_decision: 'Rejected' } })
      }

      const existingIncident = incidents.find(i => i.ref === ref || i.id === ref)
      if (existingIncident?.lat != null && existingIncident?.lng != null) {
        return await mapIncidentLocation(ref, {
          lat: existingIncident.lat,
          lng: existingIncident.lng,
          location: existingIncident.location,
        }, { action: `Na-apruba ang pin ${ref} para sa pampublikong mapa`, eventType: 'approve', color: 'green', before: { map_status: existingIncident.mapStatus || 'Pending', published: false }, after: { map_status: 'Approved', published: true } })
      }
      throw new Error('Wala pang lokasyon ang insidente. Ilagay muna ito sa mapa bago aprubahan.')
    } catch (err) {
      console.error('Error updating incident map status:', err)
      throw err // the page reports it, instead of saying it was saved
    }
  }

  const deleteIncident = async (ref) => {
    try {
      assertCan('gis', 'delete')
      const existing = blotterReports.find(b => b.id === ref || b.ref === ref) || incidents.find(i => i.ref === ref || i.id === ref)
      if (existing && existing.status !== 'Sinuri' && existing.status !== 'Under Review') {
        throw new Error(`Hindi maaaring burahin ang opisyal na blotter record ${ref}.`)
      }

      const { data: pb } = await supabase
        .from('pre_blotters')
        .select('blotter_id, extraction_id')
        .eq('reference_no', ref)
        .maybeSingle()

      if (pb) {
        const { error: removeBlotterError } = await supabase.from('pre_blotters').delete().eq('blotter_id', pb.blotter_id)
        if (removeBlotterError) throw removeBlotterError
        if (pb.extraction_id) {
          const { error: removeExtractionError } = await supabase.from('ai_extractions').delete().eq('extraction_id', pb.extraction_id)
          if (removeExtractionError) throw removeExtractionError
        }
      }

      setIncidents((prev) => prev.filter((i) => i.ref !== ref))
      setBlotterReports((prev) => prev.filter((b) => b.id !== ref && b.ref !== ref))

      if (existing) addAuditEntry(`Binura ang insidente ${ref}`, { color: 'red', eventType: 'delete', targetTable: 'incidents', targetKey: String(ref), before: { title: existing.title, classification: existing.classification, severity: existing.severity, status: existing.status, map_status: existing.mapStatus }, after: null })

      fetchData()
      return { success: true }
    } catch (err) {
      console.error('Error deleting incident:', err)
      throw err
    }
  }

  const replaceIncident = async (ref, record) => {
    try {
      assertCan('gis', 'update')
      const { data: pb } = await supabase
        .from('pre_blotters')
        .select('blotter_id, extraction_id, ai_extractions(json_output)')
        .eq('reference_no', ref)
        .maybeSingle()

      if (!pb) return

      const existingJson = pb.ai_extractions?.json_output || {}
      const isoDate = record.dateISO ? new Date(record.dateISO).toISOString() : new Date().toISOString()
      const classificationValue = record.classification || record.title || 'Insidente'
      const titleValue = record.title || classificationValue

      const isMapped = record.lat != null && record.lng != null
      const parsedLat = isMapped ? parseFloat(record.lat) : null
      const parsedLng = isMapped ? parseFloat(record.lng) : null

      const updatedJson = {
        ...existingJson,
        what: titleValue,
        where: record.location,
        when: isoDate,
        how: record.excerpt,
        classification: classificationValue,
        severity: record.severity || existingJson.severity || 'Katamtaman',
      }

      const { error: extractionUpdateError } = await supabase
        .from('ai_extractions')
        .update({
          incident_type: classificationValue,
          incident_location: record.location,
          narrative_summary: record.excerpt,
          incident_datetime: isoDate,
          json_output: updatedJson,
        })
        .eq('extraction_id', pb.extraction_id)
      if (extractionUpdateError) throw extractionUpdateError

      const pbUpdate = {
        latitude: parsedLat,
        longitude: parsedLng,
        map_status: isMapped ? 'Approved' : 'Pending',
      }

      const { error: mapUpdateError } = await supabase.from('pre_blotters').update(pbUpdate).eq('blotter_id', pb.blotter_id)
      if (mapUpdateError) throw mapUpdateError

      setIncidents((prev) =>
        prev.map((i) =>
          i.ref === ref
            ? {
                ...i,
                ...record,
                title: titleValue,
                classification: classificationValue,
                severity: record.severity || i.severity,
                dateISO: isoDate,
                lat: parsedLat,
                lng: parsedLng,
                latitude: parsedLat,
                longitude: parsedLng,
                is_mapped: isMapped,
                isMapped,
                mapStatus: isMapped ? 'Approved' : 'Pending',
              }
            : i
        )
      )

      setBlotterReports((prev) =>
        prev.map((b) =>
          b.id === ref || b.ref === ref
            ? {
                ...b,
                title: titleValue,
                what: titleValue,
                where: record.location,
                location: record.location,
                address: record.location,
                how: record.excerpt,
                lat: parsedLat,
                lng: parsedLng,
                latitude: parsedLat,
                longitude: parsedLng,
                is_mapped: isMapped,
                isMapped,
                mapStatus: isMapped ? 'Approved' : 'Pending',
              }
            : b
        )
      )

      const previous = incidents.find((item) => item.ref === ref)
      addAuditEntry(`Na-update ang insidente ${ref}`, { color: 'blue', eventType: 'update', targetTable: 'incidents', targetKey: String(ref), before: previous ? { title: previous.title, classification: previous.classification, severity: previous.severity, map_status: previous.mapStatus } : null, after: { title: titleValue, classification: classificationValue, severity: record.severity || existingJson.severity || 'Katamtaman', map_status: isMapped ? 'Approved' : 'Pending', mapped: isMapped } })
      fetchData().catch((e) => console.error('Background sync error:', e))
      return { success: true }
    } catch (err) {
      console.error('Error replacing incident:', err)
      throw err
    }
  }

  const confirmIncident = async (ref, severity) => {
    assertCan('blotter', 'confirm')
    const incident = incidents.find(item => item.ref === ref || item.id === ref)
    if (!incident) throw new Error('Hindi natagpuan ang insidente.')
    if (!['Mataas', 'Katamtaman', 'Mababa'].includes(severity)) {
      throw new Error('Pumili ng opisyal na severity bago kumpirmahin.')
    }

    const sourceTable = incident.sourceTable === 'reports' ? 'reports' : 'pre_blotters'
    const recordId = sourceTable === 'reports'
      ? String(incident.dbId || incident.ref || incident.id)
      : String(incident.ref || incident.id || incident.blotterId)
    const { data, error } = await supabase.rpc('bb_confirm_gis_incident', {
      p_source: sourceTable,
      p_record_id: recordId,
      p_severity: severity,
    })
    if (error || !data) throw new Error(error?.message || 'Hindi nakumpirma ang insidente.')

    setIncidents(prev => prev.map(item =>
      item.ref === ref || item.id === ref
        ? { ...item, severity, suggestedSeverity: '', status: 'Inimbestigahan', severityConfirmed: true }
        : item
    ))
    setBlotterReports(prev => prev.map(report =>
      report.ref === ref || report.id === ref
        ? { ...report, severity, suggestedSeverity: '', status: 'Inimbestigahan', severityConfirmed: true }
        : report
    ))
    addAuditEntry(`Kinumpirma ang insidente ${ref} bilang Investigating`, {
      color: 'green', eventType: 'confirm', targetTable: sourceTable, targetKey: String(ref),
      before: { status: incident.status, severity: incident.severity || null },
      after: { status: 'Inimbestigahan', severity },
    })
    return { success: true, ref, severity }
  }

  const updateBlotterReport = async (id, patch) => {
    try {
      const existingReport = blotterReports.find(r => r.id === id)
      const moduleKey = existingReport?.reportType === 'service_complaint' ? 'serviceComplaints' : 'blotter'
      const action = moduleKey === 'serviceComplaints'
        ? 'update'
        : patch.status === 'Inimbestigahan'
          ? 'confirm'
          : patch.status === 'Nareselba'
            ? 'finalize'
            : 'update'
      assertCan(moduleKey, action)

      if (existingReport?.isFormReport || id.startsWith('REP-')) {
        const updateFields = {}
        if (patch.status) {
          let residentStatus = 'Under Review'
          if (patch.status === 'Sinuri') residentStatus = 'Under Review'
          else if (patch.status === 'Inimbestigahan') residentStatus = 'Investigating'
          else if (patch.status === 'Nareselba') residentStatus = 'Resolved'
          else if (patch.status === 'Spam') residentStatus = 'Spam'
          else residentStatus = patch.status
          updateFields.status = residentStatus
        }
        if (patch.hearingDate !== undefined) updateFields.hearing_date = patch.hearingDate || null
        if (patch.hearingNote !== undefined) updateFields.hearing_note = patch.hearingNote
        if (patch.hearingCompleted !== undefined) updateFields.hearing_completed = patch.hearingCompleted
        if (patch.outcome !== undefined) updateFields.outcome = patch.outcome

        const dbTarget = existingReport?.dbId || id
        const isUuid = typeof dbTarget === 'string' && dbTarget.includes('-') && dbTarget.length > 20

        const updateQuery = supabase.from('reports').update(updateFields)
        const { data: saved, error: updateError } = await (isUuid
          ? updateQuery.eq('id', dbTarget)
          : updateQuery.eq('reference_no', id)).select('id').maybeSingle()
        if (updateError || !saved) throw new Error(updateError?.message || 'Hindi nakumpirma ang pagbabago sa report.')
      } else {
        const { data: pb, error: lookupError } = await supabase
          .from('pre_blotters')
          .select('blotter_id, extraction_id')
          .eq('reference_no', id)
          .single()

        if (lookupError || !pb) throw new Error(lookupError?.message || 'Hindi natagpuan ang blotter record.')

        let pbPatch = {}
        if (patch.status) pbPatch.status = patch.status
        if (patch.hearingDate !== undefined) pbPatch.hearing_date = patch.hearingDate || null
        if (patch.hearingNote !== undefined) pbPatch.hearing_note = patch.hearingNote
        if (patch.hearingCompleted !== undefined) pbPatch.hearing_completed = patch.hearingCompleted
        if (patch.outcome !== undefined) pbPatch.outcome = patch.outcome
        if (patch.remarks !== undefined) pbPatch.remarks = patch.remarks

        const { data: saved, error: updateError } = await supabase
          .from('pre_blotters')
          .update(pbPatch)
          .eq('blotter_id', pb.blotter_id)
          .select('blotter_id')
          .maybeSingle()
        if (updateError || !saved) throw new Error(updateError?.message || 'Hindi nakumpirma ang pagbabago sa blotter.')
      }
      setBlotterReports((prev) => prev.map((report) => (report.id === id || report.ref === id ? { ...report, ...patch } : report)))
      if (patch.status) setIncidents((prev) => prev.map((incident) => (incident.ref === id || incident.id === id ? { ...incident, status: patch.status } : incident)))
      fetchData().catch((refreshError) => console.error('Error refreshing blotter reports:', refreshError))
      return true
    } catch (err) {
      console.error('Error updating blotter report:', err)
      throw err
    }
  }

  const addDocument = async (doc) => {
    assertCan('knowledgeBase', 'create')
    const newDocItem = {
      id: doc.id || Date.now(),
      title: doc.title,
      ordinanceNo: doc.ordinanceNo || '',
      category: doc.category || doc.type || 'Lokal na Ordinansa',
      dateUploaded: doc.dateUploaded || new Date().toLocaleDateString('en-US', {
        month: 'long',
        day: 'numeric',
        year: 'numeric',
      }),
      fileFormat: doc.fileFormat || (doc.title.endsWith('.docx') ? 'DOCX' : 'PDF'),
      fileSize: doc.fileSize || '1.2 MB',
      isMachineReadable: doc.isMachineReadable ?? true,
      chunkCount: doc.chunkCount || 10,
      status: doc.status || 'Indexing',
      officialStatus: doc.officialStatus || 'Naghihintay ng Pag-apruba',
      summary: doc.summary || '',
      sections: doc.sections || [],
      isActive: true,
    }

    setDocuments((prev) => [newDocItem, ...prev.filter((d) => d.title !== doc.title)])

    try {
      await supabase
        .from('documents')
        .insert([{
          title: doc.title,
          document_type: doc.category || doc.type || 'Lokal na Ordinansa',
          ordinance_no: doc.ordinanceNo || null,
          file_path: `/uploads/${doc.title}`,
          file_format: newDocItem.fileFormat,
          file_size: newDocItem.fileSize,
          is_machine_readable: newDocItem.isMachineReadable,
          chunk_count: newDocItem.chunkCount,
          vector_status: doc.status === 'Fully Indexed' ? 'Fully Indexed' : 'Indexing',
          summary: doc.summary || '',
          sections: doc.sections || [],
          approval_status: doc.officialStatus === 'Opisyal' ? 'Approved' : 'Pending',
          is_active: true,
        }])

      fetchData()
    } catch (err) {
      console.error('Error adding document:', err)
    }
  }

  const updateDocument = async (identifier, patch) => {
    assertCan('knowledgeBase', patch.officialStatus === 'Opisyal' ? 'approve' : 'update')
    setDocuments((prev) =>
      prev.map((d) => {
        if (d.title === identifier || d.id === identifier) {
          return { ...d, ...patch }
        }
        return d
      })
    )

    try {
      const docPatch = {}
      if (patch.officialStatus !== undefined) {
        docPatch.approval_status =
          patch.officialStatus === 'Opisyal'
            ? 'Approved'
            : patch.officialStatus === 'Naka-retire'
            ? 'Retired'
            : 'Pending'

        if (patch.officialStatus === 'Opisyal') {
          docPatch.approved_at = new Date().toISOString()
          docPatch.approved_by = user?.id || null
          docPatch.is_active = true
        }
      }

      if (patch.status !== undefined) {
        if (patch.status === 'Retired') {
          docPatch.is_active = false
          docPatch.approval_status = 'Retired'
        } else {
          docPatch.vector_status = patch.status
        }
      }

      if (patch.title !== undefined) docPatch.title = patch.title
      if (patch.category !== undefined) docPatch.document_type = patch.category
      if (patch.ordinanceNo !== undefined) docPatch.ordinance_no = patch.ordinanceNo
      if (patch.summary !== undefined) docPatch.summary = patch.summary

      const query = supabase.from('documents').update(docPatch)
      let result
      if (identifier && !isNaN(Number(identifier))) {
        result = await query.eq('document_id', Number(identifier))
      } else {
        result = await query.eq('title', String(identifier))
      }
      if (result.error) throw result.error

      await fetchData()
      return { success: true }
    } catch (err) {
      console.error('Error updating document:', err)
      await fetchData()
      return { success: false, error: err.message }
    }
  }

  const deleteDocument = async (identifier, optionalTitle) => {
    assertCan('knowledgeBase', 'delete')
    setDocuments((prev) =>
      prev.filter(
        (d) =>
          d.id !== identifier &&
          (typeof identifier !== 'number' || Number(d.id) !== identifier) &&
          d.title !== identifier &&
          (!optionalTitle || d.title !== optionalTitle)
      )
    )

    try {
      if (identifier && !isNaN(Number(identifier))) {
        await supabase.from('documents').delete().eq('document_id', Number(identifier))
      }
      const titleToDelete = optionalTitle || (typeof identifier === 'string' && isNaN(Number(identifier)) ? identifier : null)
      if (titleToDelete) {
        await supabase.from('documents').delete().eq('title', titleToDelete)
      }

      await fetchData()
    } catch (err) {
      console.error('Error deleting document:', err)
    }
  }

  const addAlert = async (entry) => {
    try {
      assertCan('alerts', 'create')
      const { data, error } = await supabase
        .rpc('bb_send_official_notification', {
          p_title: entry.title,
          p_message: entry.message,
          p_notification_type: entry.type,
          p_target: entry.target,
          p_level: entry.level,
        })

      if (!error) {
        await fetchData()
        return { success: true, id: data }
      } else {
        console.error('Error inserting notification:', error)
        return { success: false, error: error.message || 'Notification was rejected by the database.' }
      }
    } catch (err) {
      console.error('Error adding alert:', err)
      return { success: false, error: err.message || 'Notification could not be sent.' }
    }
  }

  const deleteAlert = async (id) => {
    try {
      assertCan('alerts', 'delete')
      setAlertHistory((prev) => prev.filter((a) => String(a.id) !== String(id)))

      const { error } = await supabase
        .from('notifications')
        .delete()
        .eq('id', id)

      if (!error) {
        await fetchData()
        return { success: true }
      } else {
        console.error('Error deleting notification:', error)
        await fetchData()
        return { success: false, error }
      }
    } catch (err) {
      console.error('Error deleting alert:', err)
      await fetchData()
      return { success: false, error: err }
    }
  }

  const assignRecordCommittee = async (report, committeeId) => {
    if (normalizeRole(user?.role) !== ROLES.ADMIN) return { success: false, error: 'Only the System Administrator may tag committee records.' }
    const source = report?.sourceTable
    const recordKey = String(report?.dbId || report?.blotterId || report?.ref || report?.id || '')
    if (!source || !recordKey) return { success: false, error: 'Record source is unavailable.' }
    const { data, error } = await supabase.rpc('bb_assign_record_committee', {
      p_source: source,
      p_record_key: recordKey,
      p_committee_id: committeeId ? Number(committeeId) : null,
    })
    if (error || !data) return { success: false, error: error?.message || 'Committee tag was not saved.' }
    await fetchData()
    return { success: true }
  }

  const setModuleAccess = (role, moduleKey, enabled) => {
    if (!ASSIGNABLE_MODULE_ROLES.includes(role)) return
    setRoleModuleAccess((prev) => ({
      ...prev,
      [role]: { ...prev[role], [moduleKey]: enabled },
    }))
  }

  const hasDynamicModuleAccess = (role, moduleKey) => {
    role = normalizeRole(role)
    if (ALWAYS_ON_MODULES.includes(moduleKey)) return true
    if (role === ROLES.ADMIN) return hasModuleAccess(role, moduleKey)
    const override = roleModuleAccess[role]?.[moduleKey]
    return hasModuleAccess(role, moduleKey) && override !== false
  }

  // Client-side scoping limits what reaches pages and dashboard widgets. RLS in
  // the companion migration is still the security boundary for direct requests.
  const scopedData = useMemo(() => {
    const role = normalizeRole(user?.role)
    const assigned = report => report.assignedTo === user?.id
    const pendingIntake = report => ['Sinuri', 'Under Review', 'Pending'].includes(report.status)
    const tanodScope = report => pendingIntake(report) || report.assignedTo === user?.id
    const committee = record => Boolean(user?.committeeId) && record.committeeId === user.committeeId

    if (role === ROLES.LUPON) return {
      users: [], incidents: [], serviceComplaints: [],
      blotterReports: blotterReports.filter(assigned),
      documents: [], auditLog: [],
    }
    if (role === ROLES.TANOD) return {
      users: [], incidents: incidents.filter(tanodScope),
      blotterReports: blotterReports.filter(tanodScope), serviceComplaints: serviceComplaints.filter(tanodScope),
      documents: [], auditLog: [],
    }
    if (role === ROLES.KAGAWAD) return {
      users: [], incidents: incidents.filter(committee),
      blotterReports: blotterReports.filter(committee), serviceComplaints: serviceComplaints.filter(committee),
      documents: [], auditLog: [],
    }
    if (role === ROLES.SECRETARY) return {
      users: users.filter(account => account.role === 'Residente'), incidents, blotterReports,
      serviceComplaints, documents, auditLog: auditLog.filter(entry => entry.severity !== 'critical'),
    }
    if (role === ROLES.CAPTAIN || role === ROLES.ADMIN) return { users, incidents, blotterReports, serviceComplaints, documents, auditLog }
    return { users: [], incidents: [], blotterReports: [], serviceComplaints: [], documents: [], auditLog: [] }
  }, [user, users, incidents, blotterReports, serviceComplaints, documents, auditLog])

  // Dashboard aggregates intentionally contain dates only. Keeping this outside
  // role-scoped report details preserves submission history after a report moves
  // from Pending to a restricted workflow state such as Investigating.
  const dashboardSubmissionDates = useMemo(() => Array.from(
    new Map([...blotterReports, ...serviceComplaints]
      .map(report => [report.ref || report.id, report])).values(),
  ).map(report => (
    report.rawDate || report.submittedAt || report.createdAt || report.dateISO
  )).filter(Boolean), [blotterReports, serviceComplaints])

  return (
    <DataContext.Provider
      value={{
        users: scopedData.users,
        updateUser,
        addUser,
        removeUser,
        suspendUserByName,
        incidents: scopedData.incidents,
        addIncident,
        replaceIncident,
        confirmIncident,
        setIncidentMapStatus,
        deleteIncident,
        mapIncidentLocation,
        unmapIncidentLocation,
        blotterReports: scopedData.blotterReports,
        serviceComplaints: scopedData.serviceComplaints,
        dashboardSubmissionDates,
        dashboardSubmissionCounts,
        serviceComplaintsError,
        addBlotterReport,
        updateBlotterReport,
        documents: scopedData.documents,
        addDocument,
        updateDocument,
        deleteDocument,
        alertHistory,
        addAlert,
        deleteAlert,
        assignRecordCommittee,
        auditLog: scopedData.auditLog,
        addAuditEntry,
        roleModuleAccess,
        setModuleAccess,
        hasDynamicModuleAccess,
        emergencyContacts,
        addEmergencyContact,
        updateEmergencyContact,
        deleteEmergencyContact,
        loading,
        fetchData,
      }}
    >
      {!loading && children}
    </DataContext.Provider>
  )
}

export function useData() {
  const ctx = useContext(DataContext)
  if (!ctx) throw new Error('useData must be used within DataProvider')
  return ctx
}

export function mapSupabaseToBlotterReport(row) {
  const complainant = Array.isArray(row.complainant_details) && row.complainant_details.length > 0
    ? row.complainant_details[0]
    : (row.complainant_details || {})

  const respondentNames = Array.isArray(row.respondent_details) && row.respondent_details.length > 0
    ? row.respondent_details.map((r) => r.full_name || r.name).filter(Boolean).join(', ')
    : 'Hindi Alam'

  return {
    id: row.reference_no || `SC-${row.blotter_id}`,
    title: row.incident_type || 'Unspecified Incident',
    status: row.status || 'Sinuri',
    datetime: row.submitted_at
      ? new Date(row.submitted_at).toLocaleString('en-US', {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : 'N/A',

    filedBy: complainant.full_name || complainant.name || 'Anonymous',
    complainantPhone: complainant.contact_number || complainant.phone || 'N/A',
    complainantGender: complainant.gender || 'N/A',
    complainantAge: complainant.age || null,
    complainantAddress: complainant.address || row.location_address || 'N/A',
    isMinor: complainant.age ? complainant.age < 18 : false,

    what: row.incident_type || 'Unspecified Incident',
    who: respondentNames || 'Hindi Alam',
    where: row.location_address || 'N/A',
    when: row.submitted_at
      ? new Date(row.submitted_at).toLocaleString('en-US', {
          dateStyle: 'medium',
          timeStyle: 'short',
        })
      : 'N/A',
    why: row.motive_cause || 'N/A',
    how: row.modus_operandi || 'N/A',

    actionTaken: row.action_taken || '',
    hearingDate: row.hearing_date || '',
    hearingNote: row.hearing_note || '',
    hearingCompleted: row.hearing_completed || false,
    outcome: row.outcome || '',
  }
}
