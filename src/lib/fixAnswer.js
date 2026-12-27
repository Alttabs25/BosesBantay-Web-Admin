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

// Words in most questions or most documents, so sharing one says nothing.
const COMMON = new Set('barangay milagrosa what when where which much many have does need needed there this that with from your about available being issued give provide paano magkano kailan saan anong kung para mayroon meron pwede puwede kailangan hall resident residents residente'.split(' '))
/** Up to three document parts that share the most telling words with a question. Empty when none does. */
export function partsLike(sections, question) {
  const words = [...wordsOf(question)].filter(word => !COMMON.has(word))
  const stem = word => word.replace(/(?:ates?|ations?|es|s)$/, '')
  return sections.map(part => { const all = new Set([...wordsOf(`${part.heading} ${part.text}`)].map(stem)); return { part, score: words.filter(word => all.has(stem(word))).length } })
    .filter(({ score }) => score > 0 && score >= words.length / 2).sort((a, b) => b.score - a.score).slice(0, 3).map(({ part }) => part)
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
