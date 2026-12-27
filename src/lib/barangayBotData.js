import { supabase } from './supabaseClient'
import { amountsIn, purposesIn, valueOf } from './fixAnswer'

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

export async function readDocuments() {
  const rows = await all(() => supabase.from('rag_v2_chunks').select('source,approval,created_at,approved_at').eq('barangay', BARANGAY).neq('approval', 'hidden').order('id'))
  const found = {}, changed = {}
  // A document counts as approved only when all of its sections are.
  for (const { source, approval, created_at, approved_at } of rows) {
    found[source] = approval === 'pending' || found[source] === 'pending' ? 'pending' : 'approved'
    for (const time of [created_at, approved_at]) if (time && !(new Date(changed[source] ?? 0) >= new Date(time))) changed[source] = time
  }
  return Object.keys(found).sort().map(name => ({ name, status: found[name], changed: changed[name] }))
}

/** The text of one document as the bot reads it, in page order. */
export async function readDocument(name) {
  const rows = await all(() => supabase.from('rag_v2_chunks').select('id,page,heading,content').eq('barangay', BARANGAY).eq('source', name).neq('approval', 'hidden').order('id'))
  return rows.map(({ id, page, heading, content }) => {
    // Each section starts with its place in the document, in brackets, and often repeats its heading.
    let text = (content ?? '').replace(/^\[[^\n]*\]\n/, '').trim()
    if (heading && text.startsWith(heading)) text = text.slice(heading.length).trim()
    return { id, page, heading: heading ?? '', text }
  }).sort((a, b) => (a.page ?? 0) - (b.page ?? 0) || a.heading.localeCompare(b.heading, 'en', { numeric: true }))
}

export async function readInsights(days = 7) {
  const from = () => supabase.from('bot_questions').select('id,asked_at,topic,flag,question,outcome,got,ms,source,fees,answer,feedback').eq('barangay', BARANGAY)
  const [rows, oldest] = await Promise.all([
    all(() => from().gte('asked_at', new Date(Date.now() - 2 * days * DAY).toISOString()).order('asked_at').order('id')),
    from().eq('source', 'resident').neq('outcome', 'smalltalk').order('asked_at').limit(1),
  ])
  if (oldest.error) throw new Error('The database did not accept this request. Please sign in again.')
  return summarize(rows, days, oldest.data[0]?.asked_at)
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
/** The same question, apart from capitals, marks, short words and word order. */
export function sameQuestion(a, b) {
  if (!a || !b) return false
  if (plainly(a) === plainly(b)) return true
  const one = wordsOf(a), two = wordsOf(b)
  return one.size > 0 && one.size === two.size && [...one].every(word => two.has(word))
}

/** Questions still without an answer. Those staff are working on, or settled, are left out. One that fails again after it was settled returns.
 *  Questions about the same thing are put together, so staff see one gap instead of many lines. */
export function openGaps(rows, fixes) {
  const about = (fixes ?? []).filter(isGapFix), groups = []
  const settled = row => about.some(fix => sameQuestion(fix.question, row.question) && (fix.status === 'open' || (fix.status === 'right' ? !fix.answer : new Date(fix.changed_at).getTime() >= row.time)))
  for (const row of rows) {
    if (row.answered || settled(row)) continue
    const words = wordsOf(row.question ?? NO_TEXT) // those without text are counted together
    let group = groups.find(g => { if (g.topic !== row.topic || !words.size) return false; const same = [...words].filter(word => g.words.has(word)).length; return same / (g.words.size + words.size - same) >= .4 })
    if (!group) groups.push(group = { topic: row.topic, words, rows: [], q: null })
    group.rows.push(row); words.forEach(word => group.words.add(word))
    if (row.question) Object.assign(group, { q: row.question, a: row.answer ?? null, cause: { failed: 'failed', refused: 'refused' }[row.outcome] ?? 'missing' })
  }
  // Questions from residents come first. A staff test, such as asking the same thing again, does not add to how often residents asked.
  return groups.map(({ topic, rows: all, q, a, cause }) => ({ id: all[0].id, topic, q, a, count: all.filter(row => !row.test).length || all.length, last: all.at(-1).time / 1000, example: q ?? NO_TEXT, test: all.every(row => row.test),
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

/** Answers staff should compare with the document, newest first. The same answer to the same question is one item.
 *  They stay for both periods, so an answer from just before a holiday is not missed. */
function toCheck(rows) {
  const groups = new Map()
  for (const row of [...rows].reverse()) {
    const bad = row.feedback === 'down'
    if (row.held || byStaff(row) || missedOne(row.outcome) || ['smalltalk', 'urgent'].includes(row.outcome) || !(bad || (row.fees?.length && row.feedback !== 'up'))) continue
    const key = row.question && row.answer ? JSON.stringify([bad, row.question.toLowerCase().replace(/[\s?.!]+$/, ''), row.answer]) : row.id
    let group = groups.get(key)
    if (!group) groups.set(key, group = { id: row.id, ids: [], topic: row.topic, q: row.question, a: row.answer, fees: row.fees ?? [], reason: bad ? 'Marked not helpful' : 'Gives a fee', last: row.time, test: true })
    group.ids.push(row.id); if (row.source === 'resident') group.test = false
  }
  return [...groups.values()]
}

/** Where one fee is in the process: to check, being fixed, fixed (it was wrong, and has not been given since), or confirmed. */
export function feeStep(topic, { amount, last, staff }, check, fixes) {
  // Only given in an answer staff wrote: it counts while that answer is in use. After it is taken back, the bot no longer gives it.
  if (staff) return (fixes ?? []).some(fix => fix.topic === topic && fix.approved && fix.status !== 'right' && amountsIn(fix.answer).some(item => item.value === valueOf(amount))) ? 'corrected' : ''
  const about = (fixes ?? []).filter(fix => fix.topic === topic && fix.amounts?.includes(amount))
  if (about.some(fix => fix.status === 'open')) return 'fixing'
  if (check.some(item => item.topic === topic && item.fees.includes(amount))) return 'check'
  // Wrong when the corrected answer no longer has this amount.
  const wrong = fix => fix.answer ? !amountsIn(fix.answer).some(item => item.value === valueOf(amount)) : fix.problem === 'fee'
  return about.some(fix => fix.status === 'fixed' && wrong(fix) && new Date(fix.changed_at).getTime() >= last) ? 'fixed' : 'confirmed'
}

/** Everything the page shows. rows: the last two periods, oldest first. first: when the first resident question was saved. */
export function summarize(rows, days = 7, first = null, now = Date.now()) {
  // A held answer was not given, so it counts as not answered, but no document is missing.
  // A refused question about a known barangay topic is really one that the documents do not cover. Any other refused question is for staff to sort.
  const timed = rows.map(row => ({ ...row, ...(row.outcome === 'held' && { held: true, outcome: 'failed', got: 'failed' }), ...(refusedOne(row) && (row.topic === 'Other' ? { refused: true } : { outcome: 'not_in_documents', got: 'not_in_documents' })), time: new Date(row.asked_at).getTime() }))
  const recent = timed.filter(row => row.time >= now - days * DAY)
  const residents = timed.filter(row => row.source === 'resident' && row.outcome !== 'smalltalk') // test questions from this page are not residents' questions
  const real = residents.filter(row => row.time >= now - days * DAY), got = row => row.got ?? row.outcome
  const today = real.filter(row => dateOf(row.time) === dateOf(now))
  const outcomes = { answered: 0, not_in_documents: 0, failed: 0 }, topics = {}, missed = {}, before = {}, fees = {}, hours = Array(24).fill(0), perDay = {}
  let after = 0
  for (const row of real) {
    if (got(row) in outcomes) outcomes[got(row)]++
    add(topics, row.topic); if (missedOne(row.outcome)) add(missed, row.topic)
    const at = new Date(row.time); hours[at.getHours()]++; add(perDay, dateOf(row.time))
    if ([0, 6].includes(at.getDay()) || at.getHours() < OPEN[0] || at.getHours() >= OPEN[1]) after++
  }
  for (const row of residents) if (row.time < now - days * DAY) add(before, row.topic)
  // Fees from test questions count too, as in the list of answers to check, and are marked as tests unless a resident got the same amount.
  for (const row of recent) for (const amount of (row.outcome === 'answered' && row.fees) || []) {
    const found = fees[row.topic] ??= new Map()
    const old = found.get(amount), staff = byStaff(row), note = purposesIn(row.answer).get(valueOf(amount))
    found.set(amount, { amount, test: (old?.test ?? true) && row.source !== 'resident', staff: (old?.staff ?? true) && staff, note: staff && old?.note ? old.note : note ?? old?.note ?? '', last: staff && old && !old.staff ? old.last : row.time })
  }
  const judged = outcomes.answered + outcomes.not_in_documents + outcomes.failed
  const speeds = real.filter(row => ['answered', 'not_in_documents'].includes(row.outcome) && row.ms).map(row => row.ms).sort((a, b) => a - b)
  const start = first == null ? null : new Date(first).getTime()
  // Not ready until the questions cover both weeks, as every topic would look new. One more question is not a trend.
  const ready = start != null && start <= now - (2 * days - 1) * DAY
  const rising = Object.entries(topics).filter(([topic, count]) => !['Sensitive', 'Other'].includes(topic) && count - (before[topic] ?? 0) >= 2)
    .map(([topic, count]) => ({ topic, count, before: before[topic] ?? 0 })).sort((a, b) => (b.count - b.before) - (a.count - a.before) || (a.topic < b.topic ? -1 : 1))
  // A gap stays for both periods, so it is not lost before somebody works on it. Staff tests count too, and are marked as tests.
  const gone = timed.filter(row => (missedOne(row.outcome) || row.refused) && !row.held)
  const good = timed.filter(row => row.question && row.outcome === 'answered' && row.feedback !== 'down')
  const missed_rows = gone.map(row => ({ id: row.id, topic: row.topic, question: row.question ?? null, answer: row.answer ?? null, outcome: row.refused ? 'refused' : row.outcome, time: row.time, test: row.source !== 'resident',
    answered: row.question ? good.find(item => item.time >= row.time && sameQuestion(item.question, row.question))?.time ?? null : null }))
  const noon = new Date(now); noon.setHours(12, 0, 0, 0)
  return {
    days, total: real.length, since: start == null ? null : dateOf(start), retention_days: KEPT_DAYS, outcomes,
    answered_rate: judged ? Math.round(100 * outcomes.answered / judged) : null,
    today: { total: today.length, not_helped: today.filter(row => missedOne(got(row))).length },
    speed: { median: speeds.length ? speeds[Math.floor(speeds.length / 2)] : null },
    daily: Array.from({ length: days }, (_, index) => { const date = dateOf(noon.getTime() - (days - 1 - index) * DAY); return { date, count: perDay[date] ?? 0 } }),
    asked: lately(residents, now), hours, after_hours: after, open_hours: OPEN,
    top_topics: rank(topics).filter(([topic]) => topic !== 'Sensitive').slice(0, 6).map(([topic, count]) => ({ topic, count, missed: missed[topic] ?? 0 })),
    rising: { ready, topics: ready ? rising.slice(0, 3) : [] },
    missed_rows, missing: openGaps(missed_rows, []), answered_since: answeredSince(missed_rows),
    check: toCheck(timed), popular: popular(timed),
    fees: Object.keys(fees).sort().map(topic => ({ topic, amounts: [...fees[topic].values()] })),
  }
}
