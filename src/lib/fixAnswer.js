// Text work for correcting an answer of the Barangay Bot: amounts, the matching part of the document, and before and after.

const NUMBER = '(\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?)'
// The same ways of writing money that the bot knows (fees_in in insights.py).
const money = () => new RegExp(`(?:₱\\s?|\\b[Pp][Hh][Pp]\\.?\\s?|\\bP)${NUMBER}|\\b${NUMBER}\\s?(?:[Pp]esos?|[Pp]iso)\\b`, 'g')
export const valueOf = text => { const found = String(text).match(new RegExp(NUMBER)); return found ? Number(found[1].replaceAll(',', '')) : NaN }
export const peso = value => `₱${value.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** The different amounts in a text, in the order they appear, each with the line it is in. */
export function amountsIn(text) {
  const found = new Map()
  for (const line of (text ?? '').split('\n')) for (const match of line.matchAll(money())) {
    const value = valueOf(match[0])
    // The most telling line is kept: "₱50.00 per hour for residents" says more than "Fee: ₱50.00".
    if (!found.has(value) || (found.get(value).length < line.trim().length && line.length < 160)) found.set(value, line.trim().replace(/^[-*•]\s+/, ''))
  }
  return [...found].map(([value, line]) => ({ value, line }))
}

// Words that only say "this is a fee". An amount with nothing else around it needs no note.
const PLAIN = new Set('the a an is are fee fees for this service services cost costs amount of it ang ay ng sa bayad para po and at'.split(' '))
/** What each amount is for, in the words of the answer: "kung hindi ka residente, ₱350.00 kada oras". Returns a Map of value to note. */
export function purposesIn(text) {
  const found = new Map()
  for (const sentence of plainAnswer(text).split(/\n|(?<=[.!?])\s+(?=\p{Lu}|\d)/u)) {
    let from = 0
    for (const match of sentence.matchAll(money())) {
      const end = match.index + match[0].length, more = sentence.slice(end).match(/^[^,;.]*/)[0]
      const until = Math.min(end + more.length, sentence.slice(end).search(money()) < 0 ? Infinity : end + sentence.slice(end).search(/₱|\b[Pp][Hh][Pp]|\bP\d/))
      const note = sentence.slice(from, until).replace(/^[\s,;.:•*-]+|^\s*\d+[.)]\s+/, '').replace(/^(?:and|at|or|o)\s+/i, '').replace(/[\s,;:]+(?:and|at|or|o)?\s*$/i, '').replace(/^(?:₱|php|p)\s?[\d,]+(?:\.\d+)?\s+(?=(?:for|kung|para|sa)\b)/i, '').trim(), value = valueOf(match[0])
      from = until
      const says = (note.replace(match[0], '').toLowerCase().match(/[a-zñ]+/g) ?? []).some(word => !PLAIN.has(word))
      if (says && note.length <= 110 && note.length > (found.get(value)?.length ?? 0)) found.set(value, note[0].toUpperCase() + note.slice(1))
    }
  }
  return found
}

/** Replaces amounts everywhere at once. changes: Map of old value to new value. */
export const swapAmounts = (text, changes) => text.replace(money(), match => { const next = changes.get(valueOf(match)); return next == null ? match : peso(next) })

/** The answer without its marks and its source line, as staff edit it and residents read it. */
export const plainAnswer = text => (text ?? '').replace(/\n+(?:Source|Pinagmulan): [^\n]*\s*$/, '').replaceAll('**', '').trim()

/** The documents and pages an answer names in its source line. */
export function sourcesOf(text, names) {
  const line = (text ?? '').match(/\n(?:Source|Pinagmulan): ([^\n]*)\s*$/)?.[1] ?? ''
  const places = names.map(name => ({ name, at: line.indexOf(name) })).filter(place => place.at >= 0).sort((a, b) => a.at - b.at)
  return places.map(({ name, at }, index) => ({ name, pages: [...line.slice(at + name.length, places[index + 1]?.at).matchAll(/\d+/g)].map(Number) }))
}

const wordsOf = text => new Set((text ?? '').toLowerCase().match(/[a-zñ]{4,}/g) ?? [])
export const hasValue = (text, values) => [...(text ?? '').matchAll(new RegExp(NUMBER, 'g'))].some(match => values.includes(valueOf(match[0])))

/** The parts of the document this answer most likely came from: on the named pages, about the same thing, with the same amounts. */
export function partsAbout(sections, pages, question, values) {
  const near = pages.length ? sections.filter(item => pages.includes(item.page)) : sections, words = wordsOf(question)
  const about = near.filter(item => [...wordsOf(`${item.heading} ${item.text}`)].some(word => words.has(word)))
  const money = list => list.filter(item => hasValue(item.text, values))
  return [money(about), money(near), about, pages.length ? near : []].find(list => list.length)?.slice(0, 6) ?? []
}

// Words that say how a thing is asked or charged, not which thing it is.
const ASKED = new Set(('barangay milagrosa para ang mga the and for you your sana how much what which when where who does with from this that are can need get have has per hour hours day days month year copy oras araw buwan taon kopya kada bawat ' +
  'magkano paano pano saan kailan sino ano anong upa pero lang naman kung ito iyon dito ung yung may mayroon meron wala hindi non resident residente fee rate rates cost price bayad bayarin halaga additional dagdag pesos piso php section article').split(' '))
const topicWords = text => [...new Set((text ?? '').toLowerCase().match(/[a-zñ]{3,}/g) ?? [])].map(word => word.length > 4 ? word.replace(/s$/, '') : word).filter(word => !ASKED.has(word))
/** What an answer says first, which is its reply to the question. What follows (other fees, requirements) is extra. */
function opening(answer) {
  const parts = (answer ?? '').split(/\n/).map(part => part.trim()).filter(part => part && !/^(?:source|pinagmulan):/i.test(part))
  const at = parts.findIndex(part => amountsIn(part).length)
  return at < 0 ? parts[0] ?? '' : /^[-*•]/.test(parts[at]) || at === 0 ? parts[at] : `${parts[0]}\n${parts[at]}`
}
/** The printed lines that a question and the start of its answer are about, best first. Extra fees that the answer adds do not count, and a line
 *  about something more than was asked ("court lights" for "court") ranks lower. lines: [{ text, ... }]. Empty when nothing fits. */
export function linesAbout(lines, question, answer) {
  const said = opening(answer), values = amountsIn(said).map(item => item.value), asked = topicWords(question), told = topicWords(said)
  const each = lines.map(line => new Set(topicWords(line.text))), seen = new Map()
  for (const words of each) for (const word of words) seen.set(word, (seen.get(word) ?? 0) + 1)
  const known = words => words.filter(word => seen.has(word)), weight = word => 1 / Math.sqrt(seen.get(word) ?? 1)
  const share = (words, has) => { const all = known(words).reduce((sum, word) => sum + weight(word), 0); return all ? known(words).filter(word => has.has(word)).reduce((sum, word) => sum + weight(word), 0) / all : 0 }
  const mine = new Set([...asked, ...(known(asked).length ? [] : told)])
  const ranked = lines.map((line, index) => {
    const words = each[index], money = values.length > 0 && hasValue(line.text, values), topic = share(asked, words), rest = share(told, words)
    const more = words.size && line.text.length < 120 ? [...words].filter(word => !mine.has(word)).length / words.size : 0
    return { line, money, fits: money || topic > 0 || rest > .3, score: (money ? 2 : 0) + topic * 2 + rest - more }
  }).filter(item => item.fits).sort((a, b) => b.score - a.score)
  const [best] = ranked
  if (!best) return []
  return best.money ? ranked.filter(item => item.money && best.score - item.score < .75).slice(0, 4).map(item => item.line) : [best.line]
}

// Words in most questions or most documents, so sharing one says nothing.
const COMMON = new Set('barangay milagrosa what when where which much many have does need needed there this that with from your about available being issued give provide paano magkano kailan saan anong kung para mayroon meron pwede puwede kailangan hall resident residents residente'.split(' '))
/** Up to three document parts that share the most telling words with a question. Empty when none does. */
export function partsLike(sections, question) {
  const words = [...wordsOf(question)].filter(word => !COMMON.has(word))
  const stem = word => word.replace(/(?:ates?|ations?|es|s)$/, '')
  return sections.map(part => { const all = new Set([...wordsOf(`${part.heading} ${part.text}`)].map(stem)); return { part, score: words.filter(word => all.has(stem(word))).length } })
    .filter(({ score }) => score > 0 && score >= words.length / 2).sort((a, b) => b.score - a.score).slice(0, 3).map(({ part }) => part)
}

/**
 * The parts an answer comes from. Documents are often in English while the question is in Tagalog, so the words of the
 * answer count too, such as "summons" or "clearance". With a chosen document, its parts are shown even when no word matches.
 */
export function partsFor(sections, question, answer, doc) {
  const stem = word => word.replace(/(?:ates?|ations?|es|s)$/, '')
  const words = [...new Set([...wordsOf(`${question ?? ''} ${answer ?? ''}`)].filter(word => !COMMON.has(word)).map(stem))]
  const seen = new Set()
  const pool = sections.filter(part => (!doc || part.name === doc) && !seen.has(part.text) && seen.add(part.text))
  const ranked = pool.map(part => { const all = new Set([...wordsOf(`${part.heading} ${part.text}`)].map(stem)); return { part, score: words.filter(word => all.has(word)).length } })
    .sort((a, b) => b.score - a.score)
  const hits = ranked.filter(({ score }) => score >= (doc ? 1 : 3))
  return (hits.length || !doc ? hits : ranked).slice(0, 3).map(({ part }) => part)
}

const stemmed = word => word.replace(/(?:ates?|ations?|es|s)$/, '')
const telling = text => [...new Set([...wordsOf(text)].filter(word => !COMMON.has(word)).map(stemmed))]
const stems = text => new Set([...wordsOf(text)].map(stemmed))

/**
 * Only what is about the question. A part holding several articles is cut at each one. A match in a title counts
 * most, the words and amounts of the answer help, and what scores far below the best is set aside.
 * Returns { best, other, words }: what to show, what else mentions it, and the words to mark.
 */
export function relevantParts(sections, question, answer, doc) {
  const asked = telling(question ?? ''), said = telling(answer ?? '').filter(word => !asked.includes(word))
  const amounts = amountsIn(answer ?? '').map(amount => amount.value), seen = new Set()
  const pieces = sections.filter(part => !doc || part.name === doc).flatMap(part => part.text.split(/\n(?=[ \t]*(?:ARTICLE|Article|CHAPTER|Chapter)\s+[IVXLC\d]+\b)/)
    .map((text, index) => ({ ...part, text: text.trim(), id: `${part.id}-${index}`, heading: index ? null : part.heading })))
    .filter(part => part.text && !seen.has(part.text) && seen.add(part.text))
  const ranked = pieces.map(part => {
    const all = stems(`${part.heading ?? ''} ${part.text}`), title = stems(`${part.heading ?? ''} ${part.text.split('\n').slice(0, 3).join(' ')}`)
    const mine = asked.filter(word => all.has(word)).length, theirs = said.filter(word => all.has(word)).length
    const score = 2 * mine + 2 * asked.filter(word => title.has(word)).length + Math.min(theirs, 6) / 2 + (amounts.length && hasValue(part.text, amounts) ? 2 : 0)
    return { part, score, about: mine > 0 || theirs >= 3 }
  }).filter(item => item.about).sort((a, b) => b.score - a.score)
  const best = ranked.filter(item => item.score >= ranked[0].score * .7).slice(0, 2)
  return { best: best.map(item => item.part), other: ranked.slice(best.length, best.length + 3).map(item => item.part), words: asked }
}

/** Word by word, what was taken out and what was put in. Returns [before, after], each a list of [text, changed]. */
export function changes(before, after) {
  const a = before.match(/\s+|\S+/g) ?? [], b = after.match(/\s+|\S+/g) ?? []
  const best = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) best[i][j] = a[i] === b[j] ? best[i + 1][j + 1] + 1 : Math.max(best[i + 1][j], best[i][j + 1])
  const out = [[], []], put = (side, text, changed) => { const last = out[side].at(-1); if (last && last[1] === changed) last[0] += text; else out[side].push([text, changed]) }
  let i = 0, j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { put(0, a[i++], false); put(1, b[j++], false) }
    else if (j >= b.length || (i < a.length && best[i + 1][j] >= best[i][j + 1])) put(0, a[i++], true)
    else put(1, b[j++], true)
  }
  return out
}

const TITLE = /^\s*((?:section|sec\.?|seksyon|article|artikulo|chapter|rule)\s+(?:\d+|[ivxlc]+)(?:-?[a-z])?)\s*[.:]\s*([^.:\n]*)/i
/** Where a line sits in its document, as printed there: { article, section }. Each is '' when the document has none. */
export function placeOf(item, line) {
  const at = item.text.indexOf(line), own = TITLE.test(line)
  let article = (item.heading ?? '').trim(), section = ''
  if (/^(?:section|article)\s+\S+\s+[a-z]/.test(article.replace(/^./, first => first.toLowerCase()))) article = '' // a sentence that was read as a heading
  if (/\s(?:an?|the|of|to|and|or|in|ng|sa|at)$/i.test(article)) article += '…' // cut where its printed line ended
  if (at >= 0 && !own) for (const row of item.text.slice(0, at).split('\n').reverse()) {
    const [, number, title] = TITLE.exec(row) ?? []
    if (!number) continue
    if (!/^(?:art|cha)/i.test(number)) section = title.trim() && title.trim().length <= 60 ? `${number}. ${title.trim()}` : number
    break
  }
  return { article: article && line.startsWith(article) ? '' : article, section: section && article.startsWith(section) ? '' : section }
}
