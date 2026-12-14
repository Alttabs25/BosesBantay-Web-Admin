export const OUTCOME_TEXT_TONE = {
  'CFA recorded': 'text-violet-700',
  Settled: 'text-emerald-700',
  Unsettled: 'text-amber-700',
  Dismissed: 'text-rose-700',
  Withdrawn: 'text-slate-600',
}

export function classifyOutcome(text = '') {
  const raw = String(text || '').trim()
  if (!raw) return 'Not recorded'
  if (/certificate to file action|\bcfa\b/i.test(raw)) return 'CFA recorded'
  if (/\bunsettled\b|hindi naayos/i.test(raw)) return 'Unsettled'
  if (/\bdismiss(?:ed)?\b|ibinasura/i.test(raw)) return 'Dismissed'
  if (/\bwithdrawn\b|binawi/i.test(raw)) return 'Withdrawn'
  if (/settlement|\bsettled\b|nagkaareglo|kasunduan/i.test(raw)) return 'Settled'
  return 'Not recorded'
}

// One display model for list cards, record details and staff workflow.
// Existing database status values remain unchanged.
export function blotterProgress(report) {
  const raw = String(report.status || '').trim().toLowerCase()
  const status = ['sinuri','under review','pending'].includes(raw) ? 'review' : ['inimbestigahan','investigating','in progress'].includes(raw) ? 'active' : ['nareselba','resolved','closed','completed'].includes(raw) ? 'closed' : raw === 'spam' ? 'spam' : 'unknown'
  const outcomeText = String(report.outcome || '').trim().split(/\r?\n/)[0]
  const outcome = status !== 'closed' ? null : classifyOutcome(outcomeText)
  const note = String(report.hearingNote || '')
  const lastResult = [...note.matchAll(/^Kalagayan:\s*(Naganap|Ipinagpaliban|Hindi natuloy)\s*$/gm)].at(-1)
  const freshSchedule = note.lastIndexOf('\nVenue:') > (lastResult?.index ?? -1)
  let stage = 'Not recorded', next = 'Review the record', key = 'unknown'
  if (status === 'review') { stage = 'Awaiting review'; next = 'Review and confirm receipt'; key = 'review' }
  else if (status === 'closed') { stage = 'Completed'; next = 'View final outcome'; key = 'closed' }
  else if (status === 'spam') { stage = 'Flagged as spam'; next = 'View recorded reason'; key = 'spam' }
  else if (status === 'active') {
    if (report.hearingCompleted === true) { stage = 'Hearing completed'; next = 'Record final outcome or schedule another hearing'; key = 'outcome_pending' }
    else if (!freshSchedule && lastResult?.[1] === 'Ipinagpaliban') { stage = 'Hearing postponed'; next = 'Reschedule hearing'; key = 'postponed' }
    else if (!freshSchedule && lastResult?.[1] === 'Hindi natuloy') { stage = 'Hearing did not proceed'; next = 'Reschedule hearing'; key = 'missed' }
    else if (report.hearingDate && Number.isFinite(Date.parse(report.hearingDate))) { stage = 'Hearing scheduled'; next = 'Record hearing result or change schedule'; key = 'scheduled' }
    else { stage = 'Awaiting hearing schedule'; next = 'Schedule the first hearing'; key = 'schedule_pending' }
  }
  return { status, statusLabel: { review: 'Pending', active: 'Investigating', closed: 'Closed', spam: 'Spam', unknown: 'Not recorded' }[status], stage, stageKey: key, outcome, next }
}
