import { sameQuestion } from './barangayBotData.js'
import { documentState, outOfDate } from './barangayFaq.js'

const ASKED_OFTEN = 3 // times, before a question is worth publishing
const ms = value => new Date(value ?? 0).getTime()

/**
 * The one work list of the page. Every problem and every common question is in exactly one of three states.
 * To do is in the order staff should work: a reported answer, an old one, no answer, then a question worth publishing.
 */
export function inbox({ checks = [], missing = [], fixes = [], cleared = [], faqs = [], files = null, ideas = [], drafts = [] }, isGap) {
  const todo = [], waiting = [], done = []
  for (const fix of fixes) {
    const gap = isGap(fix), entry = { key: `fix-${fix.id}`, type: 'fix', fix, gap, at: ms(fix.changed_at) }
    // An entry of the FAQ is listed from there, with its own buttons.
    const state = fix.status === 'right' || faqs.some(faq => faq.id === fix.id) ? '' : documentState(fix, files)
    if (state) todo.push({ ...entry, type: 'stale', removed: state === 'removed', rank: 2 })
    else if (fix.status !== 'open') done.push(entry)
    else if (fix.answer && !fix.approved) waiting.push(entry)
    else todo.push({ ...entry, rank: gap && !fix.answer ? 3 : 1 })
  }
  for (const faq of faqs) {
    const entry = { key: `faq-${faq.id}`, faq, at: ms(faq.changed_at) }, old = faq.faq_hidden ? '' : outOfDate(faq, files)
    if (faq.faq_draft) { if (!waiting.some(other => other.fix?.id === faq.id)) waiting.push({ ...entry, type: 'draft' }) }
    else if (old) todo.push({ ...entry, type: 'old', why: old, removed: documentState(faq, files) === 'removed', rank: 2 })
  }
  for (const item of checks) todo.push({ key: `check-${item.id}`, type: 'check', item, at: item.last, rank: item.test ? 1.5 : 1, count: item.ids.length })
  for (const item of missing) todo.push({ key: `gap-${item.id}`, type: 'gap', item, at: item.last * 1000, rank: item.reported ? 1.5 : 3, count: item.count })
  // A question that already has its own line is not offered for publishing as well.
  const taken = [...checks.map(item => item.q), ...missing.map(item => item.q), ...fixes.map(fix => fix.question)]
  for (const idea of ideas) if (idea.count >= ASKED_OFTEN && !taken.some(question => sameQuestion(question, idea.q))) todo.push({ key: `idea-${idea.id}`, type: 'idea', idea, at: idea.last, rank: 5, count: idea.count })
  // Written from a document and not yet published: after what residents really ask.
  const known = [...taken, ...ideas.map(idea => idea.q), ...faqs.flatMap(faq => [faq.question, faq.faq_draft?.question])]
  for (const draft of drafts) if (!known.some(question => sameQuestion(question, draft.question))) todo.push({ key: `draft-${draft.question}`, type: 'suggested', draft, at: 0, rank: 6 })
  for (const item of cleared) done.push({ key: `cleared-${item.id}`, type: 'cleared', item, at: item.at })
  todo.sort((a, b) => a.rank - b.rank || (b.count ?? 1) - (a.count ?? 1) || b.at - a.at)
  waiting.sort((a, b) => a.at - b.at) // the longest wait first
  done.sort((a, b) => b.at - a.at)
  return { todo, waiting, done }
}
