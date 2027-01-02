// Read-only checks of the public address. Nothing here sends a resident question or changes a setting.
export const STEPS = [
  ['address', 'Public address', 'Whether the address can be reached from the internet.'],
  ['gateway', 'Chatbot and connection', 'Whether the chatbot answers through the address.'],
  ['voice', 'Voice', 'Whether voice messages can be turned into text.'],
  ['ai', 'AI', 'Whether the AI models are running.'],
]

const within = (ms, work) => {
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), ms)
  return work(stop.signal).finally(() => clearTimeout(timer))
}

// The browser hides the answer of a different website, so this only tells whether something answers at the address.
export async function addressAnswers(address) {
  const started = performance.now()
  try {
    await within(8000, (signal) => fetch(`${address}/health`, { mode: 'no-cors', cache: 'no-store', signal }))
    return { up: true, ms: Math.round(performance.now() - started) }
  } catch {
    return { up: false, ms: Math.round(performance.now() - started) }
  }
}

const later = { state: 'skipped', say: 'Not checked because an earlier step failed.' }

export async function runCheck(address, token) {
  const out = { address: null, gateway: later, voice: later, ai: later }
  const reach = await addressAnswers(address)
  if (!reach.up) {
    out.address = { state: 'bad', ms: reach.ms, evidence: { request: `${address}/health`, answered: false }, say: 'Nothing answers at this address. Please check that it is correct and that a host computer is online.' }
    return out
  }
  out.address = { state: 'ok', ms: reach.ms, evidence: { request: `${address}/health`, answered: true }, say: 'The address answers.' }

  const started = performance.now()
  const fail = (say, http) => { out.gateway = { state: 'bad', say, evidence: { request: `${address}/status`, http: http ?? null } } }
  if (!token) { fail('Your sign-in has expired. Please sign in again to run the test.'); return out }
  let reply
  try {
    reply = await within(10000, (signal) => fetch(`${address}/status`, {
      cache: 'no-store', signal, headers: { Authorization: `Bearer ${token}`, 'ngrok-skip-browser-warning': '1' },
    }))
  } catch {
    fail('The address answers, but the chatbot status could not be read. Please check that a host computer is online with its services running.')
    return out
  }
  const ms = Math.round(performance.now() - started)
  if (reply.status === 401 || reply.status === 403) { fail('The chatbot refused the status request. Please sign in again, or ask a System Administrator.', reply.status); return out }
  if (reply.status === 503) { fail('The chatbot could not verify your sign-in right now. Please try again shortly.', reply.status); return out }
  let body
  try { body = await reply.json() } catch { body = null }
  if (!reply.ok || !Array.isArray(body?.services)) { fail('The address answered, but not with the chatbot status. Please check that a host computer is online with its services running.', reply.status); return out }

  out.gateway = { state: 'ok', ms, say: 'The chatbot answers.', evidence: { request: `${address}/status`, http: reply.status, ms, serverTime: body.checked_at || null, services: body.services.map((item) => ({ name: item.name || item.id, status: item.status })) } }
  const find = (id) => body.services.find((item) => item.id === id)
  out.voice = find('transcription')?.status === 'online'
    ? { state: 'ok', say: 'Voice messages can be turned into text.' }
    : { state: 'bad', say: 'Voice is not running. Please start it in the Services App.' }
  out.ai = find('ollama')?.status === 'online'
    ? { state: 'ok', say: 'The AI models are running.' }
    : { state: 'bad', say: 'The AI is not running. Please start Ollama in the Services App.' }
  return out
}

export function verdict(result) {
  if (!result) return null
  const bad = Object.entries(result).filter(([, item]) => item.state === 'bad').map(([id]) => id)
  if (bad.length === 0) return { tone: 'ok', title: 'Residents can reach the chatbot', say: 'Every step passed.' }
  if (bad.length === 1 && bad[0] === 'voice') return { tone: 'warn', title: 'Chat works, but voice does not', say: 'Residents can type to the chatbot. Voice messages will fail until voice is running.' }
  if (bad.includes('address')) return { tone: 'bad', title: 'Residents cannot reach the chatbot', say: 'Nothing answers at the public address.' }
  if (bad.includes('gateway')) return { tone: 'bad', title: 'The chatbot is not answering', say: 'The address answers, but the chatbot does not.' }
  return { tone: 'bad', title: 'The chatbot cannot answer questions right now', say: 'The chatbot is reachable, but the AI is not running.' }
}

// Plain words for a response time. Fast: up to 0.3 seconds. Normal: up to 1 second. Slow: more than 1 second.
export const speed = (ms) => (ms <= 300 ? 'Fast' : ms <= 1000 ? 'Normal' : 'Slow')

export function firstFailed(result) {
  return Object.entries(result || {}).find(([, item]) => item.state === 'bad')?.[0] || null
}

// A problem is every test that did not pass fully, in a row, up to the first test that passed fully.
// "Fixed" only means a later test passed; the time is between two tests, not exact downtime.
export function problems(history) {
  const list = []
  let open = null
  for (const item of [...history].reverse()) { // oldest first
    if (item.tone !== 'ok') {
      if (!open) { open = { n: list.length + 1, start: item.at, end: null, steps: [], members: [], failures: [] }; list.push(open) }
      if (item.failed && !open.steps.includes(item.failed)) open.steps.push(item.failed)
      open.members.push(item.at)
      open.failures.push(item.at)
    } else if (open) {
      open.end = item.at
      open.members.push(item.at)
      open = null
    }
  }
  return list.map((item) => ({ ...item, minutes: item.end ? Math.max(0, Math.round((item.end - item.start) / 60000)) : null })).reverse()
}

export const minutesText = (minutes) => (minutes < 1 ? 'under 1 min' : minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`)

export const nameList = (names) => (names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`)

// One list, newest first: a problem is one row that replaces the failed checks it is made of; passed checks are their own rows.
export function timeline(history, found, limit = 4) {
  const rows = []
  const shown = new Set()
  for (const item of history) {
    if (rows.length >= limit) break
    if (item.tone === 'ok') { rows.push({ kind: 'pass', key: item.at, at: item.at, item }); continue }
    const issue = found.find((entry) => entry.failures.includes(item.at))
    if (issue && !shown.has(issue.n)) { shown.add(issue.n); rows.push({ kind: 'problem', key: `p${issue.n}`, at: issue.start, issue }) }
  }
  return rows
}

// The raw facts behind a test, in plain lines, so the result can be checked by eye
export function evidenceLines(result, now = Date.now()) {
  const lines = []
  const short = (url) => String(url).replace(/^https:\/\//, '')
  const a = result?.address?.evidence
  if (a) lines.push(`Request 1: GET ${short(a.request)}. ${a.answered ? `Something answered in ${result.address.ms} ms.` : `No answer after ${result.address.ms} ms.`}`)
  const g = result?.gateway?.evidence
  if (g) {
    lines.push(`Request 2: GET ${short(g.request)}. ${g.http ? `The gateway replied HTTP ${g.http}${g.ms != null ? ` in ${g.ms} ms` : ''}.` : 'There was no readable reply.'}`)
    if (g.serverTime) {
      const when = new Date(g.serverTime)
      if (!Number.isNaN(when.getTime())) lines.push(`The gateway stamped its own clock: ${when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })}, ${Math.round(Math.abs(now - when.getTime()) / 1000)} seconds from this browser's clock.`)
    }
    if (g.services?.length) lines.push(`The gateway reported: ${g.services.map((item) => `${item.name} ${item.status}`).join('; ')}.`)
  }
  return lines
}

// A staff test: one real question through the public address, marked by the gateway as a staff test (never counted as a resident's).
export async function staffTest(address, token, body) {
  if (!token) return { status: 401, data: { error: 'Your sign-in has expired. Please sign in again.' } }
  const stop = new AbortController()
  const timer = setTimeout(() => stop.abort(), 100000)
  try {
    const reply = await fetch(`${address}/api/staff-test`, {
      method: 'POST', signal: stop.signal, cache: 'no-store',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'ngrok-skip-browser-warning': '1' },
      body: JSON.stringify(body),
    })
    let data = null
    try { data = await reply.json() } catch { data = null }
    // A gateway without the staff test refuses a web page's request
    const notLive = reply.status === 404 || (reply.status === 403 && /Browser origins are not enabled/.test(data?.error || ''))
    return { status: reply.status, data, notLive }
  } catch {
    return { status: 0, data: null, notLive: true }
  } finally {
    clearTimeout(timer)
  }
}
