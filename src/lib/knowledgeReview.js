// Pure rules behind the knowledge base screen, kept apart from the interface so they can be tested.

export const newestFirst = versions => [...(versions || [])].sort((a, b) => b.version_no - a.version_no)

/** Where a document belongs in the list, and the one state worth showing for it. */
export function documentState(doc) {
  const versions = newestFirst(doc.versions)
  const live = versions.find(v => v.status === 'published')
  if (doc.status === 'archived') return { group: 'archived', state: 'archived', label: 'Archived', version: live || versions[0] }
  // Only what is newer than the live version still needs work; older drafts were passed over.
  const newer = versions.filter(v => !live || v.version_no > live.version_no)
  const processing = newer.find(v => v.status === 'processing')
  if (processing) return { group: 'review', state: 'processing', label: 'Reading', version: processing, live: Boolean(live) }
  const ready = newer.find(v => v.status === 'ready')
  if (ready) return { group: 'review', state: 'ready', label: 'To review', version: ready, live: Boolean(live) }
  if (live) return { group: 'live', state: 'live', label: 'Live', version: live, live: true }
  if (versions[0]?.status === 'failed') return { group: 'review', state: 'failed', label: 'Could not be read', version: versions[0] }
  return { group: 'review', state: 'ready', label: 'Not live', version: versions[0] }
}

export const openableVersions = doc => newestFirst(doc.versions).filter(v => !['processing', 'failed'].includes(v.status))

/** One entry per section: what can be approved in it, whether that is finished, and what deserves a closer look. */
export function reviewItems(data, fresh = new Set()) {
  return data.sections.map(section => {
    const cards = data.cards.filter(card => card.section_id === section.id)
    const tagalog = (data.tagalog || []).find(unit => unit.section_id === section.id) || null
    const waitingCards = cards.filter(card => card.status === 'draft')
    const tagalogWaits = Boolean(tagalog) && ((tagalog.review_state || 'auto') === 'auto' || fresh.has(tagalog.id))
    const missed = data.uncovered?.[section.id] || []
    const flags = [
      ...(data.enrich_errors?.[section.id] ? [data.enrich_errors[section.id]] : []),
      ...(tagalogWaits ? data.tagalog_warnings?.[section.id] || [] : []),
    ]
    const something = cards.length > 0 || Boolean(tagalog)
    const waits = waitingCards.length > 0 || tagalogWaits
    return { id: section.id, section, cards, tagalog, waitingCards, tagalogWaits, missed, flags,
      state: waits ? 'todo' : something ? 'done' : 'none',
      flagged: Boolean(data.enrich_errors?.[section.id]) || (waits && (flags.length > 0 || missed.length > 0)) }
  })
}

export function progressOf(items) {
  const counted = items.filter(item => item.state !== 'none')
  return { total: counted.length, done: counted.filter(item => item.state === 'done').length }
}

/** The next section still waiting, after the current one, going round to the start. */
export function nextWaiting(items, currentId) {
  const at = items.findIndex(item => item.id === currentId)
  return [...items.slice(at + 1), ...items.slice(0, Math.max(at, 0))].find(item => item.state === 'todo') || null
}

/** PDFs break lines where the page ends, not the sentence: join those, and keep short lines (lists, headings) apart. */
export const joinWrapped = text => String(text || '').replace(/([^\n]{55,})\n(?=[^\n\s•*-])/g, (whole, line) => /[.:;!?]$/.test(line.trimEnd()) ? whole : `${line.trimEnd()} `)

const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Split the original text into plain, "fact" (the system used it) and "missed" (an amount or time no fact covers) parts. */
export function markText(content, facts = [], missed = []) {
  const text = String(content || '')
  const spans = []
  for (const fact of facts) {
    const words = String(fact.quote || '').trim().split(/\s+/).filter(Boolean)
    if (!words.length) continue
    const found = new RegExp(words.map(escape).join('\\s+'), 'i').exec(text)
    if (found) spans.push({ start: found.index, end: found.index + found[0].length, kind: 'fact' })
  }
  for (const figure of missed) {
    const token = String(figure)
    // Figures are stored bare ("1500", "50"), while the document may write "1,500.00".
    const body = /^\d+$/.test(token) ? token.split('').join(',?') + '(?:\\.0+)?' : escape(token)
    for (const found of text.matchAll(new RegExp(`(?<![\\d.,:])${body}(?![\\d:]|[.,]\\d)`, 'g'))) spans.push({ start: found.index, end: found.index + found[0].length, kind: 'missed' })
  }
  const kinds = new Array(text.length).fill('')
  for (const kind of ['fact', 'missed']) for (const span of spans) if (span.kind === kind) kinds.fill(kind, span.start, span.end)
  const parts = []
  for (let i = 0; i < text.length;) {
    let end = i
    while (end < text.length && kinds[end] === kinds[i]) end++
    parts.push({ text: text.slice(i, end), kind: kinds[i] })
    i = end
  }
  return parts
}

export const cardFields = card => ({
  service_name: card.service_name || '',
  fee: card.fee_note || (card.fee_amount != null ? `PHP ${card.fee_amount}` : ''),
  office_hours: card.office_hours || '', processing_time: card.processing_time || '', office: card.office || '',
  requirements: card.requirements || [], steps: card.steps || [],
})

export const titleFromFile = name => name.replace(/\.(pdf|txt)$/i, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim()

export function sameTitle(docs, title) {
  const wanted = title.trim().toLowerCase()
  return wanted ? (docs || []).find(doc => doc.title.trim().toLowerCase() === wanted) || null : null
}
