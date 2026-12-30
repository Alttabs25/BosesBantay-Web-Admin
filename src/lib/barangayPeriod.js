// The Overview counts one calendar day, week (Monday to Sunday) or month, and compares it with the one before.
const DAY = 864e5
const day = time => { const d = new Date(time); d.setHours(0, 0, 0, 0); return d }
const added = (date, n) => { const d = new Date(date); d.setDate(d.getDate() + n); return d }

/** The period's first moment, `back` periods before the one now is in. */
export function periodStart(span, back, now = Date.now()) {
  const d = day(now)
  if (span === 'month') return new Date(d.getFullYear(), d.getMonth() - back, 1)
  return added(d, span === 'week' ? -((d.getDay() + 6) % 7) - 7 * back : -back)
}

const short = (date, extra) => date.toLocaleDateString('en', { month: 'short', day: 'numeric', ...extra })

/** The period's name, for the control. */
export function periodName(span, back, now = Date.now()) {
  const from = periodStart(span, back, now)
  if (span === 'month') return from.toLocaleDateString('en', { month: 'long', year: 'numeric' })
  if (span === 'day') return short(from, { weekday: 'short' })
  return `${short(from)} – ${short(added(from, 6))}`
}

function tally(rows, open) {
  const count = outcome => rows.filter(row => row.outcome === outcome).length
  const answered = count('answered'), unanswered = count('not_in_documents') + count('failed'), judged = answered + unanswered
  const waits = rows.filter(row => row.ms).map(row => row.ms).sort((a, b) => a - b)
  const hours = Array(24).fill(0), topics = {}
  let after = 0
  for (const row of rows) {
    const at = new Date(row.time)
    hours[at.getHours()]++
    if ([0, 6].includes(at.getDay()) || at.getHours() < open[0] || at.getHours() >= open[1]) after++
    if (row.topic !== 'Sensitive') topics[row.topic] = (topics[row.topic] ?? 0) + 1
  }
  return { total: rows.length, answered, unanswered, rate: judged ? Math.round(100 * answered / judged) : null, after_hours: after, disliked: rows.filter(row => row.disliked).length,
    wait: waits.length ? waits[Math.floor(waits.length / 2)] : null, hours,
    topics: Object.entries(topics).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([topic, total]) => ({ topic, count: total })) }
}

/** The bars of a day or a week are the days of that week. The bars of a month are its weeks. */
function bars(rows, span, from, end, now, since) {
  const parts = []
  if (span === 'month') for (let start = from; start < end;) { const next = new Date(Math.min(added(start, 7 - (start.getDay() + 6) % 7), end)); parts.push([start, next]); start = next }
  else { const monday = added(from, -((from.getDay() + 6) % 7)); for (let n = 0; n < 7; n++) parts.push([added(monday, n), added(monday, n + 1)]) }
  return parts.map(([start, next]) => {
    const week = span === 'month', last = added(next, -1), current = now >= start && now < next
    return { key: start.getTime(), count: rows.filter(row => row.time >= start && row.time < next).length, later: start > now, before: since != null && next <= since,
      shut: !week && [0, 6].includes(start.getDay()), picked: span === 'day' ? start.getTime() === from.getTime() : current,
      label: week ? String(start.getDate()) : start.toLocaleDateString('en', { weekday: 'short' }).slice(0, 2),
      name: week ? `${current ? 'this week, ' : start.getDate() === last.getDate() ? 'on ' : 'from '}${short(start)}${start.getDate() === last.getDate() ? '' : ` to ${last.getDate()}`}` : current ? 'today' : `on ${start.toLocaleDateString('en', { weekday: 'long' })}` }
  })
}

/** log: questions as summarize() gives them. since: the date the first question was saved. */
export function periodStats(log, { span, back, since, kept, open }, now = Date.now()) {
  const from = periodStart(span, back, now), end = periodStart(span, back - 1, now), prevFrom = periodStart(span, back + 1, now)
  // A period that is not over is compared with the same part of the one before, so half a week is not set against a whole one.
  const prevTo = back ? from : new Date(Math.min(from.getTime(), prevFrom.getTime() + (now - from.getTime())))
  const inside = (start, stop) => log.filter(row => row.time >= start && row.time < stop)
  const began = since ? new Date(`${since}T00:00:00`) : null, oldest = Math.max(began?.getTime() ?? Infinity, now - kept * DAY)
  return { ...tally(inside(from, end), open), from: from.getTime(), to: end.getTime(), canBack: from.getTime() > oldest,
    previous: began && began <= prevFrom && prevFrom.getTime() >= now - kept * DAY ? tally(inside(prevFrom, prevTo), open) : null,
    bars: bars(log, span, from, end, now, began) }
}
