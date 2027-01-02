import { inReadingOrder } from './documentText'
import { supabase } from './supabaseClient'
// The Barangay Bot page reads its numbers and its list of documents from the database, so it also works while the bot is off.
// The bot writes the questions (insights.py in the app repository). The database lets only the right officers read them.
export const BARANGAY = 'Milagrosa'
const KEPT_DAYS = 90
const OPEN = [8, 17] // hall hours, Monday to Friday
const DAY = 864e5
const NO_TEXT = '(details not kept)'
const pad = number => String(number).padStart(2, '0')
export const dateOf = time => { const d = new Date(time); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

/** Every row of a query. The database returns at most 1000 at a time. */
async function all(query) {
  const rows = []
  while (true) {
    const { data, error } = await query().range(rows.length, rows.length + 999)
    if (error) throw new Error(/fetch|network/i.test(error.message) ? 'Cannot reach the database. Please check the internet connection.' : 'The database did not accept this request. Please sign in again.')
    rows.push(...data)
    if (data.length < 1000) return rows
  }
}

// Asked once: a column the database has stays there. A failed look is not remembered.
const has = {}
const hasColumns = async (table, columns) => has[table] ||= !(await supabase.from(table).select(columns).limit(1)).error
export async function readDocuments() {
  // Until the database keeps versions, every document is its version 1.
  const versioned = await hasColumns('rag_v2_chunks', 'version')
  const rows = await all(() => supabase.from('rag_v2_chunks').select(`source,approval,created_at,approved_at${versioned ? ',version' : ''}`).eq('barangay', BARANGAY).neq('approval', 'hidden').order('id'))
  return libraryOf(rows, versioned)
}

/** One entry for each document. inUse: the version whose parts are 'approved', which are exactly the ones the bot searches. */
export function libraryOf(rows, versioned) {
  const found = {}
  for (const { source, approval, created_at, approved_at, version = 1 } of rows) {
    const file = found[source] ??= { name: source, versions: {} }
    const entry = file.versions[version] ??= { n: version, state: approval, added: created_at }
    if (approval === 'pending') entry.state = 'pending'
    // When the text in use last changed. A version that only waits does not count.
    if (approval === 'approved') for (const time of [created_at, approved_at]) if (time && !(new Date(file.changed ?? 0) >= new Date(time))) file.changed = time
  }
  return Object.keys(found).sort().map(name => {
    const file = found[name], versions = Object.values(file.versions).sort((a, b) => b.n - a.n)
    const inUse = versions.find(entry => entry.state === 'approved')?.n ?? null, waiting = versions.find(entry => entry.state === 'pending')?.n ?? null
    return { name, versioned, versions, inUse, waiting, status: inUse ? 'approved' : waiting ? 'pending' : 'stopped', changed: file.changed ?? versions[0].added }
  })
}

/** The text of one document as the bot reads it, in page order. */
const reading = new Map() // windows often ask for the same document at the same moment, so it is read once
export function readDocument(name, version) {
  const key = JSON.stringify([name, version])
  if (!reading.has(key)) reading.set(key, readParts(name, version).finally(() => reading.delete(key)))
  return reading.get(key)
}
async function readParts(name, version) {
  // Without a version: the one in use, or the one waiting when none is. Never a mix of two.
  const versioned = await hasColumns('rag_v2_chunks', 'version')
  const read = narrow => all(() => narrow(supabase.from('rag_v2_chunks').select('id,page,heading,content').eq('barangay', BARANGAY).eq('source', name).order('id')))
  let rows = await read(query => version && versioned ? query.eq('version', version).neq('approval', 'hidden') : versioned ? query.eq('approval', 'approved') : query.neq('approval', 'hidden'))
  if (!rows.length && versioned && !version) rows = await read(query => query.eq('approval', 'pending'))
  if (!rows.length && versioned && !version) { // turned off: its newest version
    const { data } = await supabase.from('rag_v2_chunks').select('version').eq('barangay', BARANGAY).eq('source', name).order('version', { ascending: false }).limit(1)
    if (data?.length) rows = await read(query => query.eq('version', data[0].version).neq('approval', 'hidden'))
  }
  const parts = rows.map(({ id, page, heading, content }) => {
    // Each part starts with its place in the document, in brackets. ', continued' marks a later part of a section.
    const place = /^\[([^\n]*)\]\n/.exec(content ?? '')
    return { id, page, heading: heading ?? '', continued: Boolean(place?.[1].endsWith(', continued')), text: (content ?? '').slice(place?.[0].length ?? 0).trim() }
  }).sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || a.heading.localeCompare(b.heading, 'en', { numeric: true }))
  // A part often begins by repeating its heading, which is shown on its own.
  return inReadingOrder(parts).map(({ id, page, heading, text }) => ({ id, page, heading, text: heading && text.startsWith(heading) ? text.slice(heading.length).trim() : text }))
}

const OFTEN_DAYS = 30 // how far back a question counts as asked often

export async function readInsights(days = 7, tests = false) {
  // Until the database has the two feedback columns, the page works without them.
  const reasons = await hasColumns('bot_questions', 'reason,checked_at')
  const from = () => supabase.from('bot_questions').select(`id,asked_at,topic,flag,question,outcome,got,ms,source,fees,answer,feedback${reasons ? ',reason,checked_at' : ''}`).eq('barangay', BARANGAY)
  const [rows, oldest] = await Promise.all([
    all(() => from().gte('asked_at', new Date(Date.now() - KEPT_DAYS * DAY).toISOString()).order('asked_at').order('id')),
    from().eq('source', 'resident').neq('outcome', 'smalltalk').order('asked_at').limit(1),
  ])
  if (oldest.error) throw new Error('The database did not accept this request. Please sign in again.')
  return { ...summarize(rows, days, oldest.data[0]?.asked_at, Date.now(), tests), reasons }
}

/** Marks an answer as right ('up') or wrong ('down'). A new answer may take a moment to be saved, so this tries twice. */
/** Answers being fixed, and fixed ones. null while the table for them does not exist yet. */
export async function readFixes() {
  const { data, error } = await supabase.from('bot_fixes').select('id,topic,question,bad_answer,amounts,problem,status,answer,approved,history,changed_at').eq('barangay', BARANGAY).neq('problem', 'faq').order('changed_at', { ascending: false }).limit(500)
  if (error?.code === 'PGRST205' || error?.code === '42P01') return null
  if (error) throw new Error('The database did not accept this request. Please sign in again.')
  return data
}

const STEPS = {
  open: (ids, problem) => ['bot_fix_open', { p_ids: ids, p_problem: problem }], answer: (id, text) => ['bot_fix_answer', { p_id: id, p_text: text }],
  approve: id => ['bot_fix_approve', { p_id: id }], close: (id, right) => ['bot_fix_close', { p_id: id, p_right: right }], reopen: id => ['bot_fix_reopen', { p_id: id }],
}
/** Saves one step of a fix. The database checks the officer's role. */
export async function saveFix(step, ...values) {
  const { data, error } = await supabase.rpc(...STEPS[step](...values))
  if (error) throw new Error(['42501', '22023'].includes(error.code) ? error.message : error.code === '23505' ? 'The same question is already being fixed.' : 'This could not be saved. Please try again.')
  if (!data) throw new Error('Someone else already changed this. Please look at it again.')
  return data
}

/** Takes a correction back: the bot answers from the documents again, and the old answer returns to the list to check. */
export async function undoFix({ id, status, question, bad_answer }) {
  if (status !== 'open') await saveFix('reopen', id)
  await saveFix('close', id, true)
  const { data, error } = await supabase.from('bot_questions').select('id,answer').eq('barangay', BARANGAY).eq('question', question).order('asked_at', { ascending: false }).limit(100)
  if (error) throw new Error('It was taken back, but the old answer could not be put back on the list.')
  await rateAnswers(data.filter(row => row.answer === bad_answer).map(row => row.id), 'down')
}

/** Why a Dislike. The same words as in the app and the database. */
export const REASONS = { wrong: 'Wrong information', incomplete: 'Missing details', off_topic: 'Not what I asked', unclear: 'Hard to understand', outdated: 'Out of date', tagalog: 'Poor Tagalog', other: 'Something else' }

/** Staff compared these answers and they are right. An older database only knows this as a Like. */
export async function markRight(ids, reasons) {
  if (!reasons) return rateAnswers(ids, 'up')
  const { error } = await supabase.rpc('bot_mark_answer', { p_ids: ids })
  if (error) throw new Error('This could not be saved. Please try again.')
}
export async function saveReason(id, reason) {
  const { error } = await supabase.rpc('bot_mark_answer', { p_ids: [id], p_right: false, p_reason: reason })
  if (error) throw new Error('This could not be saved. Please try again.')
}

/** The same answer given many times is checked once. */
export async function rateAnswers(ids, value) {
  for (let start = 0; start < ids.length; start += 10) await Promise.all(ids.slice(start, start + 10).map(id => rateAnswer(id, value)))
}

export async function rateAnswer(id, value) {
  for (let left = 1; ; left--) {
    const { data, error } = await supabase.rpc('bot_rate_question', { p_id: id, p_value: value })
    if (error) throw new Error('This could not be saved. Please try again.')
    if (data) return
    if (!left) throw new Error('This answer was not found.')
    await new Promise(done => setTimeout(done, 2000))
  }
}

// Before this moment "Yes, it is right" was saved in the same place as a Like, so earlier ones are not counted as likes.
const LIKES_SINCE = '2026-12-27T04:50:00'
const liked = row => row.feedback === 'up' && row.asked_at >= LIKES_SINCE
const byStaff = row => /\n(?:Source|Pinagmulan): Barangay staff$/.test(row.answer ?? '')
const wordsOf = text => new Set((text ?? '').toLowerCase().match(/[a-zñ]{4,}/g) ?? [])
const add = (counts, key) => { counts[key] = (counts[key] ?? 0) + 1 }
const rank = counts => Object.entries(counts).sort((a, b) => b[1] - a[1])
const missedOne = outcome => outcome === 'not_in_documents' || outcome === 'failed'

const GREETING = new Set('hello hi hey good morning afternoon evening day night kumusta kamusta musta po opo magandang umaga hapon gabi araw salamat maraming thank thanks you very much so who are what can do ka sino ano ang magagawa mo bye paalam ok okay sige ikaw u ako tulungan help me hoy uy hii helo halo nice ingat'.split(' '))
/** The bot saves a greeting and a question it refused as "not about the barangay" in the same way. Only the second one needs staff. */
const refusedOne = row => row.outcome === 'smalltalk' && !!row.question && !plainly(row.question).split(' ').every(word => GREETING.has(word))

/** Did the bot really answer? The bot names a document, the staff, or its list of services in every real answer. */
export const isAnswer = text => /(?:^|\n)(?:Source|Pinagmulan):|I can help with|Mga puwede kong ipaliwanag/i.test(text ?? '')
/** Was this started from a question without an answer, and not from a wrong answer? Old answers were cut at 300 characters, before their source. */
export const isGapFix = fix => !fix.amounts?.length && !isAnswer(fix.bad_answer) && fix.bad_answer?.length !== 300
const plainly = text => text.toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim()
// "non-resident", "not free", "hindi residente": the opposite question, although the short word is left out below. Same rule as the bot (fixes.py).
const NEGATED = /(?:\b(?:not|hindi|di|without|walang|wala|cannot)\b[\s-]*|\bnon[\s-]*|n't\s+)(?:(?:ba|po|pa|na|ako|siya|sila|kami|tayo|ka|ng|a|an|the|be|to)\b\s*)*([a-zñ]{4,})/g
function parts(text) {
  const not = []
  const rest = (text ?? '').toLowerCase().replace(NEGATED, (all, word) => { not.push(word.replace(/s$/, '')); return ` ${word} ` })
  return { words: wordsOf(rest), not: [...new Set(not)].sort().join(' ') }
}

/** The same question, apart from capitals, marks, short words and word order. */
export function sameQuestion(a, b) {
  if (!a || !b) return false
  if (plainly(a) === plainly(b)) return true
  const one = parts(a), two = parts(b)
  return one.not === two.not && one.words.size > 0 && one.words.size === two.words.size && [...one.words].every(word => two.words.has(word))
}

/** Questions still without an answer. Those staff are working on, or settled, are left out. One that fails again after it was settled returns.
 *  Questions about the same thing are put together, so staff see one gap instead of many lines. */
export function openGaps(rows, fixes) {
  const about = (fixes ?? []).filter(isGapFix), groups = []
  const settled = row => about.some(fix => sameQuestion(fix.question, row.question) && (fix.status === 'open' || (fix.status === 'right' ? !fix.answer : new Date(fix.changed_at).getTime() >= row.time)))
  for (const row of rows) {
    if (row.answered || settled(row)) continue
    const { words, not } = parts(row.question ?? NO_TEXT) // those without text are counted together
    let group = groups.find(g => { if (g.topic !== row.topic || g.not !== not || !words.size) return false; const same = [...words].filter(word => g.words.has(word)).length; return same / (g.words.size + words.size - same) >= .4 })
    if (!group) groups.push(group = { topic: row.topic, words, not, rows: [], q: null })
    group.rows.push(row); words.forEach(word => group.words.add(word))
    if (row.question) Object.assign(group, { q: row.question, a: row.answer ?? null, cause: { failed: 'failed', refused: 'refused' }[row.outcome] ?? 'missing' })
  }
  // Questions from residents come first. A staff test, such as asking the same thing again, does not add to how often residents asked.
  return groups.map(({ topic, rows: all, q, a, cause }) => ({ id: all[0].id, topic, q, a, count: all.filter(row => !row.test).length || all.length, last: all.at(-1).time / 1000, example: q ?? NO_TEXT, test: all.every(row => row.test), reported: all.some(row => row.reported), reportedByResident: all.some(row => row.reported && !row.test),
    cause: cause ?? (all.at(-1).outcome === 'failed' ? 'failed' : 'missing'), ids: all.filter(row => sameQuestion(row.question, q)).map(row => row.id) })).sort((a, b) => a.test - b.test || b.count - a.count || b.last - a.last)
}

/** Questions that had no answer at first, and that the bot has answered since. */
function answeredSince(rows) {
  const found = []
  for (const row of rows) if (row.answered && row.question) {
    const old = found.find(item => sameQuestion(item.q, row.question))
    if (old) { old.count++; old.at = Math.max(old.at, row.answered) } else found.push({ id: row.id, topic: row.topic, q: row.question, count: 1, at: row.answered })
  }
  return found.sort((a, b) => b.at - a.at)
}

const ASKS = /\b(how|what|where|when|who|which|can|do|does|is|are|paano|pano|magkano|ano|anong|saan|kailan|sino|ilan|pwede|puwede|may|meron|mayroon|kailangan)\b/i
/** A question that makes sense on its own: long enough to be clear, short enough to read at a glance, and really a question. */
export function isClear(text) {
  const words = (text ?? '').match(/[\p{L}\d'-]+/gu) ?? []
  return words.length >= 4 && words.length <= 18 && text.length <= 110 && !/\[\w+\]/.test(text) && (ASKS.test(text) || text.trim().endsWith('?')) && wordsOf(text).size > 0
}
const tidy = text => { const clean = text.trim().replace(/[\s?.!]+$/, ''); return `${clean[0].toUpperCase()}${clean.slice(1)}?` }

/** Up to four questions residents asked lately, for testing the bot. A question counts half as much after three days,
 *  so the list follows what people ask now. Each topic appears once, in its newest clear wording. */
function lately(residents, now) {
  const groups = []
  for (const row of residents) {
    if (row.outcome === 'urgent' || !isClear(row.question)) continue
    const words = wordsOf(row.question)
    let group = groups.find(g => { const same = [...words].filter(word => g.words.has(word)).length; return g.topic === row.topic && same / (g.words.size + words.size - same) >= .4 })
    if (!group) groups.push(group = { topic: row.topic, words, count: 0, score: 0 })
    group.count++; group.score += .5 ** ((now - row.time) / DAY / 3)
    Object.assign(group, { question: tidy(row.question), last: row.time, missed: missedOne(row.outcome) })
  }
  const seen = new Set()
  return groups.sort((a, b) => b.score - a.score || b.last - a.last).filter(group => group.topic === 'Other' || (!seen.has(group.topic) && seen.add(group.topic))).slice(0, 4)
    .map(({ topic, question, count, last, missed }) => ({ topic, question, count, last, missed }))
}

/** What residents asked most, once for each question, with the newest answer the bot gave. Answers staff wrote or marked wrong are left out. */
function popular(rows) {
  const groups = []
  for (const row of rows) {
    if (row.source !== 'resident' || row.outcome !== 'answered' || !row.answer || byStaff(row) || !isClear(row.question)) continue
    const old = groups.find(group => sameQuestion(group.q, row.question))
    if (old) Object.assign(old, { count: old.count + 1, last: row.time, a: row.answer, wrong: row.feedback === 'down' }); else groups.push({ id: row.id, topic: row.topic, q: tidy(row.question), a: row.answer, count: 1, last: row.time, wrong: row.feedback === 'down' })
  }
  return groups.filter(group => !group.wrong).sort((a, b) => b.count - a.count || b.last - a.last).slice(0, 30)
}

const LOVED = 3 // likes from residents, before an answer is suggested for saving

/** Answers residents liked several times, the most liked first. A Dislike that staff have not cleared keeps the question out.
 *  Likes within a few minutes count once, as they are most likely the same person. */
function loved(rows) {
  const disliked = rows.filter(row => row.feedback === 'down' && !row.checked_at && row.question).map(row => row.question), groups = []
  for (const row of rows) {
    if (row.source !== 'resident' || !liked(row) || row.outcome !== 'answered' || !row.question || !row.answer || byStaff(row) || disliked.some(question => sameQuestion(question, row.question))) continue
    let group = groups.find(item => sameQuestion(item.q, row.question))
    if (!group) groups.push(group = { id: row.id, topic: row.topic, q: tidy(row.question), liked: 0, at: -Infinity })
    Object.assign(group, { a: row.answer, last: row.time })
    if (row.time - group.at >= 10 * 60e3) { group.liked++; group.at = row.time }
  }
  return groups.filter(group => group.liked >= LOVED).sort((a, b) => b.liked - a.liked || b.last - a.last).map(({ at, ...group }) => ({ ...group, count: group.liked }))
}

/** Liked answers first, then what is asked most. Each question once. */
function worthSaving(rows) {
  const first = loved(rows)
  return [...first, ...popular(rows).filter(item => !first.some(other => sameQuestion(other.q, item.q)))]
}

/** Answers somebody marked as not helpful, newest first. One item for each question, however often it was reported and however the answer was worded.
 *  Reports from staff tests are apart from residents' reports. They stay for both periods, so a report from just before a holiday is not missed. */
function toCheck(rows) {
  const groups = []
  for (const row of [...rows].reverse()) {
    // A reported question without an answer is in the list of those questions, with its report.
    if (row.feedback !== 'down' || row.checked_at || row.held || row.refused || missedOne(row.outcome) || ['smalltalk', 'urgent'].includes(row.outcome)) continue
    const test = row.source !== 'resident'
    let group = groups.find(item => item.test === test && sameQuestion(item.q, row.question))
    if (!group) groups.push(group = { id: row.id, ids: [], topic: row.topic, q: row.question, a: row.answer, fees: row.fees ?? [], reason: 'Marked not helpful', last: row.time, test })
    group.ids.push(row.id)
    if (row.reason) group.why ??= REASONS[row.reason]
  }
  return groups
}

// A question the keyword list could not file ("Other") takes its topic from where its answer came from: the topic that other
// questions answered from the same page have, else the name of that document. Nothing is listed by hand, so new documents work too.
const VAGUE = new Set(['Other', 'Sensitive', 'Fees and payments'])
const citedPage = answer => (answer ?? '').match(/(?:^|\n)Source: (.+?) p\.(\d+)/)
const documentTopic = file => file.replace(/\.\w{2,5}$/, '').replace(/[_]+/g, ' ').replace(/\bs\.? ?(?:19|20)\d\d\b/i, '').replace(/^Barangay (?=(?:Resolution|Ordinance)\b)/i, '').replace(/\bNo\.\s*/i, '').replace(/\s+/g, ' ').trim()
export function namedTopics(rows) {
  const votes = new Map()
  for (const row of rows) {
    const cited = !VAGUE.has(row.topic) && citedPage(row.answer)
    if (!cited) continue
    const key = `${cited[1]} ${cited[2]}`, found = votes.get(key) ?? votes.set(key, new Map()).get(key)
    found.set(row.topic, (found.get(row.topic) ?? 0) + 1)
  }
  return rows.map(row => {
    const cited = row.topic === 'Other' && row.outcome === 'answered' && citedPage(row.answer)
    if (!cited) return row
    const found = [...(votes.get(`${cited[1]} ${cited[2]}`) ?? [])].sort((a, b) => b[1] - a[1])
    return { ...row, topic: found[0]?.[0] ?? documentTopic(cited[1]) }
  })
}

/** Everything the page shows. rows: the last two periods, oldest first. first: when the first resident question was saved. */
export function summarize(rows, days = 7, first = null, now = Date.now(), tests = false) {
  // A held answer was not given, so it counts as not answered, but no document is missing.
  // A refused question about a known barangay topic is really one that the documents do not cover. Any other refused question is for staff to sort.
  const all = namedTopics(rows).map(row => ({ ...row, ...(row.outcome === 'held' && { held: true, outcome: 'failed', got: 'failed' }), ...(refusedOne(row) && (row.topic === 'Other' ? { refused: true } : { outcome: 'not_in_documents', got: 'not_in_documents' })), time: new Date(row.asked_at).getTime() }))
  const month = all.filter(row => row.time >= now - OFTEN_DAYS * DAY) // for what residents ask often, and what staff marked
  const timed = all.filter(row => row.time >= now - 2 * days * DAY) // two periods
  const recent = timed.filter(row => row.time >= now - days * DAY)
  // Test questions from this page are not residents' questions. They are counted only while staff ask for that.
  const counted = row => tests || row.source === 'resident'
  const residents = timed.filter(row => counted(row) && row.outcome !== 'smalltalk')
  const staff = recent.filter(row => row.source !== 'resident' && row.outcome !== 'smalltalk')
  // What a test brings to the work list: only what staff marked as not helpful themselves.
  const worked = row => counted(row) || row.feedback === 'down'
  const real = residents.filter(row => row.time >= now - days * DAY), got = row => row.got ?? row.outcome
  const today = real.filter(row => dateOf(row.time) === dateOf(now))
  const outcomes = { answered: 0, not_in_documents: 0, failed: 0 }, topics = {}, missed = {}, before = {}, hours = Array(24).fill(0), perDay = {}
  let after = 0
  for (const row of real) {
    if (got(row) in outcomes) outcomes[got(row)]++
    add(topics, row.topic); if (missedOne(row.outcome)) add(missed, row.topic)
    const at = new Date(row.time); hours[at.getHours()]++; add(perDay, dateOf(row.time))
    if ([0, 6].includes(at.getDay()) || at.getHours() < OPEN[0] || at.getHours() >= OPEN[1]) after++
  }
  for (const row of residents) if (row.time < now - days * DAY) add(before, row.topic)
  const judged = outcomes.answered + outcomes.not_in_documents + outcomes.failed
  const speeds = real.filter(row => ['answered', 'not_in_documents'].includes(row.outcome) && row.ms).map(row => row.ms).sort((a, b) => a - b)
  const start = first == null ? null : new Date(first).getTime()
  // Not ready until the questions cover both weeks, as every topic would look new. One more question is not a trend.
  const ready = start != null && start <= now - (2 * days - 1) * DAY
  const rising = Object.entries(topics).filter(([topic, count]) => !['Sensitive', 'Other'].includes(topic) && count - (before[topic] ?? 0) >= 2)
    .map(([topic, count]) => ({ topic, count, before: before[topic] ?? 0 })).sort((a, b) => (b.count - b.before) - (a.count - a.before) || (a.topic < b.topic ? -1 : 1))
  // A gap stays for both periods, so it is not lost before somebody works on it. Staff tests count too, and are marked as tests.
  // Staff said the bot's reply was correct: the same question with the same reply is closed.
  const right = month.filter(row => row.checked_at && row.answer && row.question)
  const gone = timed.filter(row => worked(row) && (missedOne(row.outcome) || row.refused) && !row.held && !right.some(item => item.answer === row.answer && sameQuestion(item.question, row.question)))
  // A staff test never closes a question by itself: staff read the reply and approve it first.
  const good = timed.filter(row => row.question && row.outcome === 'answered' && row.feedback !== 'down' && (row.source === 'resident' || row.checked_at))
  const missed_rows = gone.map(row => ({ id: row.id, topic: row.topic, question: row.question ?? null, answer: row.answer ?? null, outcome: row.refused ? 'refused' : row.outcome, time: row.time, test: row.source !== 'resident', reported: row.feedback === 'down' && !row.checked_at,
    answered: row.question ? good.find(item => item.time >= row.time && sameQuestion(item.question, row.question))?.time ?? null : null }))
  const noon = new Date(now); noon.setHours(12, 0, 0, 0)
  return {
    days, total: real.length, since: start == null ? null : dateOf(start), retention_days: KEPT_DAYS, outcomes,
    answered_rate: judged ? Math.round(100 * outcomes.answered / judged) : null,
    today: { total: today.length, not_helped: today.filter(row => missedOne(got(row))).length },
    speed: { median: speeds.length ? speeds[Math.floor(speeds.length / 2)] : null },
    daily: Array.from({ length: days }, (_, index) => { const date = dateOf(noon.getTime() - (days - 1 - index) * DAY); return { date, count: perDay[date] ?? 0 } }),
    asked: lately(residents, now), hours, after_hours: after, open_hours: OPEN,
    // Every question the Overview can go back to, for its day, week and month.
    log: all.filter(row => counted(row) && row.outcome !== 'smalltalk').map(row => ({ time: row.time, outcome: row.got ?? row.outcome, topic: row.topic, ms: ['answered', 'not_in_documents'].includes(row.outcome) ? row.ms : null, disliked: row.feedback === 'down' })),
    top_topics: rank(topics).filter(([topic]) => topic !== 'Sensitive').slice(0, 6).map(([topic, count]) => ({ topic, count, missed: missed[topic] ?? 0 })),
    rising: { ready, topics: ready ? rising.slice(0, 3) : [] },
    missed_rows, missing: openGaps(missed_rows, []), answered_since: answeredSince(missed_rows),
    check: toCheck(timed.filter(worked)),
    likes: month.filter(row => liked(row) && row.question).map(row => ({ question: row.question, resident: row.source === 'resident' })),
    feedback: { up: residents.filter(row => row.time >= now - days * DAY && liked(row)).length, down: residents.filter(row => row.time >= now - days * DAY && row.feedback === 'down').length },
    checked: month.filter(row => row.checked_at).map(row => row.id),
    tests, staff: { asked: staff.length, answered: staff.filter(row => got(row) === 'answered').length, not_helpful: staff.filter(row => row.feedback === 'down').length },
    popular: worthSaving(month.filter(row => row.time >= now - OFTEN_DAYS * DAY)),
  }
}
