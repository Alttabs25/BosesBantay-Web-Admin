import { supabase } from './supabaseClient'
import { BARANGAY, sameQuestion } from './barangayBotData'
import { amountsIn } from './fixAnswer'

// The FAQ of the Barangay Bot page. An entry is a row of bot_fixes, where the answers staff write already are, so the bot has one source of them.
const OLD = 180 * 864e5 // an answer nobody compared with its document for half a year

/** All entries in their order. null while the database does not have the FAQ yet. */
export async function readFaqs() {
  const { data, error } = await supabase.from('bot_fixes').select('id,topic,question,answer,approved,problem,status,history,changed_at,faq_order,faq_hidden,faq_draft,faq_doc,checked_at')
    .eq('barangay', BARANGAY).eq('faq', true).neq('status', 'right').order('faq_order').order('id').limit(500)
  if (['PGRST204', 'PGRST205', '42P01', '42703'].includes(error?.code)) return null
  if (error) throw new Error('The database did not accept this request. Please sign in again.')
  return data
}

const CALLS = {
  save: ({ id = null, question, topic, answer, doc }) => ['bot_faq_save', { p_id: id, p_barangay: BARANGAY, p_question: question, p_topic: topic, p_answer: answer, p_doc: doc || null }],
  approve: id => ['bot_faq_approve', { p_id: id }], hide: (id, hidden) => ['bot_faq_hide', { p_id: id, p_hidden: hidden }], order: ids => ['bot_faq_order', { p_ids: ids }],
  checked: id => ['bot_faq_checked', { p_id: id }], remove: id => ['bot_faq_remove', { p_id: id }],
}
/** Saves one change. The database checks the officer's role. */
export async function saveFaq(step, ...values) {
  const { data, error } = await supabase.rpc(...CALLS[step](...values))
  if (error) throw new Error(['42501', '22023'].includes(error.code) ? error.message : error.code === '23505' ? 'This question is already in the FAQ.' : 'This could not be saved. Please try again.')
  if (!data) throw new Error('Someone else already changed this. Please look at it again.')
  return data
}

/** Why an answer residents get should be compared with its document again. Empty when it is fine. files: the documents, with when each one was last changed. */
export function outOfDate(faq, files, now = Date.now()) {
  if (!faq.approved) return ''
  const checked = new Date(faq.checked_at ?? 0).getTime(), file = faq.faq_doc && files?.find(item => item.name === faq.faq_doc)
  if (faq.faq_doc && files && !file) return 'Its document was removed.'
  if (file?.changed && new Date(file.changed).getTime() > checked) return 'Its document changed after the last check.'
  return now - checked > OLD ? 'It was not checked for six months.' : ''
}

const plain = text => text.replace(/\n+(?:Source|Pinagmulan): [^\n]*\s*$/, '').replaceAll('**', '').trim()
/** Questions residents ask most, which the bot answers and the FAQ does not have. The bot's answer is the starting text. */
export function suggest(popular, faqs, files) {
  return (popular ?? []).filter(item => !(faqs ?? []).some(faq => sameQuestion(faq.question, item.q) || (faq.faq_draft && sameQuestion(faq.faq_draft.question, item.q)))).slice(0, 5)
    .map(item => { const source = item.a.match(/\n(?:Source|Pinagmulan): ([^\n]*)\s*$/)?.[1] ?? ''; return { ...item, answer: plain(item.a), doc: files?.find(file => source.includes(file.name))?.name ?? '', fees: amountsIn(item.a).length > 0 } })
}

/** The entries whose question, answer or topic has every word typed, in topics. The topics are in the order of their first entry. */
export function inTopics(faqs, find) {
  const words = find.toLowerCase().split(/\s+/).filter(Boolean), topics = new Map()
  for (const faq of faqs) {
    const text = [faq.topic, faq.question, faq.answer, faq.faq_draft?.question, faq.faq_draft?.answer].join(' ').toLowerCase()
    if (!words.every(word => text.includes(word))) continue
    topics.set(faq.topic, [...(topics.get(faq.topic) ?? []), faq])
  }
  return [...topics]
}
