import { sameQuestion } from './barangayBotData'
import { amountsIn, peso, plainAnswer, valueOf } from './fixAnswer'

// Five rules keep written answers from contradicting each other. The document decides; a written answer only patches it.
// Nothing here names a service or a fee: amounts, "per ...", who pays and time limits are read from the text itself.

const UNITS = { hour: 'hour', hr: 'hour', oras: 'hour', day: 'day', araw: 'day', month: 'month', buwan: 'month', year: 'year', taon: 'year', minute: 'minute', minuto: 'minute' }
const PER = /(?:\bper\b|\bkada\b|\bbawat\b|\/)\s*(hour|hr|oras|day|araw|month|buwan|year|taon|minute|minuto)/i
const LASTS = /(\d+)\s*(?:ka\s*)?(hour|hr|oras|day|araw|month|buwan|year|taon|minute|minuto)s?\b/gi
// Who a fee is for is worked out from the words: residents, non-residents, everyone, or not sure. Staff are asked when it is not sure.
// "non-residents", "hindi ka resident", "not a resident", "hindi taga-rito"; also "dayo", "outsiders", "taga-ibang barangay", "nakatira sa labas".
const NOT_RESIDENT = /\bnon[\s-]*residen|(?:\bhindi|\bdi|\bnot|n['’]t)\b(?:[\s-]+(?:po|ka|ba|rin|din|talaga|daw|raw|kayo|siya|sila|ikaw|kami|na|naman|pa|isang|a|an|the)\b)*[\s-]*(?:residents?\b|residente|taga\b|nakatira\b)|\boutsiders?\b|\bdayo\b|\btaga[\s-]+(?:ibang?|labas)\b|\bibang barangay\b|\b(?:from|of) (?:another|other|a different) barangays?\b|\boutside (?:of )?(?:the |our |this )?barangay\b|\blabas ng (?:aming |ating )?barangay\b|\bnakatira (?:(?:ka|po|kayo|siya|sila|na) )*sa labas\b|(?:\bnot|n['’]t) (?:\w+ )?liv(?:e|es|ing)\b/i
const RESIDENT = /residents?\b|residente|\btaga[\s-]*(?:barangay|rito|dito|milagrosa)\b|\bnakatira (?:sa barangay|sa milagrosa|dito|rito)\b|\bliv(?:e|es|ing) in (?:the |our |this )?barangay\b/i
// "residents and non-residents", "resident ka man o hindi": both. Not when an amount follows, as in "for residents and non-residents pay ₱350".
const BOTH = /\b(?:mga )?resident(?:s|e|es)? (?:and|at|or|o) (?:mga )?(?:non[\s-]?resident(?:s|e)?|hindi resident(?:e)?|di[\s-]?residente)\b(?!\s*(?:pay|ay|:|-)?\s*(?:₱|php|P\d))|\bresident(?:s|e)? (?:(?:ka|po|kayo|siya|man|ba) )*(?:o|or) (?:hindi|not)\b|\b(?:whether|regardless (?:of )?(?:if|whether)) (?:you are |they are )?(?:an? )?residen\w*(?: or not)?|\bkahit (?:po )?hindi (?:(?:ka|po|kayo) )*(?:residente?|taga[\s-]*\w+)\b|\bpara sa lahat\b|\b(?:for )?everyone\b|\blahat ng tao\b|\bkahit sino\b|\banyone\b/gi
const UNSURE = /\bkung hindi\b|\botherwise\b|\bfor others\b|\bsa iba\b|\btaga\b|\bnakatira\b|\bliv(?:e|es|ing)\b|\boutside\b|\blabas\b|\b(?:bisita|visitors?|guests?)\b/i
const QUALIFIED = /\b(?:for|para sa|kung|if|pag|kapag)\b/i
const OTHERS = [['senior citizens', /senior/i], ['students', /student|estudyante/i]]
function whoIn(text) {
  const rest = text.replace(BOTH, ' ¤ '), both = rest !== text
  const residency = both ? ['everyone'] : NOT_RESIDENT.test(rest) ? ['non-residents'] : RESIDENT.test(rest) ? ['residents'] : []
  return [...residency, ...OTHERS.filter(([, pattern]) => pattern.test(rest)).map(([name]) => name)]
}
const per = text => UNITS[text.match(PER)?.[1].toLowerCase()]

/** A sentence in pieces of one amount each. Words with no amount go with the amount after them, or before when last. */
function clausesOf(sentence) {
  const out = []; let held = []
  for (const piece of sentence.replace(BOTH, ' everyone ').split(/,(?!\d)|\s+(?:and|at|while|pero|samantalang)\s+/i)) {
    if (amountsIn(piece).length) { out.push([...held, piece].join(', ')); held = [] } else held.push(piece)
  }
  if (held.length && out.length && !whoIn(out.at(-1)).length) out[out.length - 1] += `, ${held.join(', ')}`
  return out
}

/** The amounts an answer gives, each with what the same sentence or clause says about it. */
export function ratesIn(answer) {
  return plainAnswer(answer).split(/\n|(?<=[.!?;])\s+/).flatMap(sentence => clausesOf(sentence)
    .flatMap(clause => amountsIn(clause).map(({ value }) => ({ value, clause, unit: per(clause) ?? per(sentence), who: whoIn(clause) }))))
}

// Who a printed line gives an amount to: its own piece of the line, or the whole line.
const lineWho = (line, value) => { const own = clausesOf(line).find(clause => amountsIn(clause).some(item => item.value === value)); const who = own ? whoIn(own) : []; return who.length ? who : whoIn(line) }

/** The printed lines that give this number. A line that is only the number takes the one above it, which names it. */
function printed(sections, value) {
  return sections.flatMap(section => {
    const lines = (section.text ?? '').split('\n')
    return lines.flatMap((line, at) => [...line.matchAll(/\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?/g)].some(found => valueOf(found[0]) === value)
      ? [line.replace(/[^a-z]/gi, '').length < 4 ? `${lines[at - 1] ?? ''} ${line}` : line] : [])
  })
}

/** Rule 2: what an answer states against the documents. missing: not what they print. unsure: who it is for cannot be told. */
export function review(answer, sections) {
  const missing = [], unsure = []
  for (const rate of ratesIn(answer)) {
    const lines = printed(sections, rate.value), amount = peso(rate.value)
    if (!lines.length) { missing.push(`${amount} is not in any document.`); continue }
    if (rate.unit && !lines.some(line => per(line) === rate.unit)) missing.push(`“per ${rate.unit}” is not printed with ${amount}.`)
    const given = lines.map(line => lineWho(line, rate.value)), has = who => given.some(list => list.includes(who))
    const open = lines.some((line, at) => !given[at].length && UNSURE.test(line)) // the document itself names a group in other words
    const ask = `Please check who ${amount} is for: “${rate.clause.trim().replace(/^[-•*\s]+|[.\s]+$/g, '')}”.`
    for (const who of rate.who) {
      const backed = who === 'everyone' ? given.some(list => !list.some(name => /resident|everyone/.test(name))) || has('everyone') || (has('residents') && has('non-residents'))
        : has(who) || (/resident/.test(who) && has('everyone'))
      if (backed) continue
      if (open) unsure.push(ask)
      else missing.push(who === 'everyone' ? `The documents do not give ${amount} to everyone.` : `The documents do not say ${amount} is for ${who}.`)
    }
    // Words that may name a group, but not ones known here.
    if (!rate.who.length && (UNSURE.test(rate.clause) || (QUALIFIED.test(rate.clause) && given.every(list => list.length && !list.includes('everyone'))))) unsure.push(ask)
  }
  const all = sections.map(section => section.text ?? '').join('\n').split('\n')
  for (const [text, count, unit] of plainAnswer(answer).matchAll(LASTS)) {
    if (!all.some(line => new RegExp(`(^|\\D)${count}(\\D|$)`).test(line) && [...line.toLowerCase().matchAll(/[a-zñ]+/g)].some(([word]) => UNITS[word.replace(/s$/, '')] === UNITS[unit.toLowerCase()]))) missing.push(`“${text}” is not in any document.`)
  }
  return { missing: [...new Set(missing)], unsure: [...new Set(unsure)] }
}
export const unbacked = (answer, sections) => review(answer, sections).missing

const words = text => new Set((text.toLowerCase().match(/[a-zñ]{4,}/g) ?? []).filter(word => !['barangay', 'what', 'where', 'when', 'much', 'does', 'paano', 'magkano', 'there', 'saan', 'kailan'].includes(word)))
const overlap = (a, b) => { const one = words(a), two = words(b), same = [...one].filter(word => two.has(word)).length; return one.size && two.size ? same / (one.size + two.size - same) : 0 }

/** Every answer staff wrote that is or will be in use, once. */
export function writtenAnswers(faqs, fixes) {
  const entries = (faqs ?? []).map(row => ({ id: row.id, question: row.faq_draft?.question ?? row.question, answer: row.faq_draft?.answer ?? row.answer, faq: true }))
  const rest = (fixes ?? []).filter(row => row.answer && row.status !== 'right' && !entries.some(entry => entry.id === row.id)).map(row => ({ id: row.id, question: row.question, answer: row.answer, faq: false }))
  return [...entries, ...rest].filter(entry => entry.question && entry.answer)
}

/** Rule 1: answers already there for this question. same: in other words than capitals and marks. near: probably, so staff decide. */
export function alreadyAnswered(question, written, close = []) {
  if (question.trim().length < 5) return { same: [], near: [] }
  const same = written.filter(entry => sameQuestion(entry.question, question))
  const near = written.filter(entry => !same.includes(entry) && (close.includes(entry.question) || overlap(entry.question, question) >= .4)).slice(0, 3)
  return { same, near }
}

/** Rule 3: another answer about the same service that gives a different amount under the same condition. */
export function clashes(question, answer, others) {
  const mine = ratesIn(answer)
  return others.flatMap(other => {
    const theirs = ratesIn(other.answer)
    if (!mine.length || !theirs.length || !(sameQuestion(question, other.question) || overlap(question, other.question) >= .5)) return []
    const group = item => item.who.filter(name => name !== 'everyone').join()
    const under = (list, rate) => list.filter(item => group(item) === group(rate) && (!item.unit || !rate.unit || item.unit === rate.unit))
    const found = mine.find(rate => { const same = under(theirs, rate); return same.length && !same.some(item => item.value === rate.value) && !under(mine, rate).some(item => same.some(their => their.value === item.value)) })
    return found ? [{ other, mine: found.value, theirs: under(theirs, found)[0].value }] : []
  })
}

/** All rules at once. blocked says why it cannot be saved or approved, or is empty. approving: residents get it right away. */
export function checkAnswer({ id, question, answer, written, sections, close, different, approving }) {
  const others = written.filter(entry => entry.id !== id)
  const { same, near } = alreadyAnswered(question, others, close)
  const clash = clashes(question, answer, others), { missing, unsure } = sections?.length ? review(answer, sections) : { missing: [], unsure: [] }
  const blocked = same.length ? 'This question already has an answer. Edit that one.' : clash.length ? 'Another answer gives a different amount.' : approving && missing.length ? 'Update the document first.' : ''
  return { same, near: different ? [] : near, clash, missing, unsure, blocked }
}

/** Rule 5: does the bot's own reply from the documents give what the written answer gives? */
export function givesTheSame(reply, answer) {
  const amounts = text => new Set(amountsIn(text).map(item => item.value))
  const said = amounts(reply), wanted = [...amounts(answer)]
  return /(?:^|\n)(?:Source|Pinagmulan):/i.test(reply) && (wanted.length ? wanted.every(value => said.has(value)) : overlap(plainAnswer(reply), plainAnswer(answer)) >= .5)
}

/** Amounts changed from what a document prints to what none prints, to say it in one sentence. */
export function changedFromDocument(before, answer, sections) {
  if (!before || !sections?.length) return null
  const printedIn = value => printed(sections, value).length > 0
  const now = amountsIn(answer).map(item => item.value), then = amountsIn(before).map(item => item.value)
  const was = then.filter(value => !now.includes(value) && printedIn(value)), wrote = now.filter(value => !then.includes(value) && !printedIn(value))
  return was.length && wrote.length ? { was: was.map(peso), wrote: wrote.map(peso) } : null
}

// An answer that waits for its document is kept in this browser. The database would give it to residents if the Captain saved it.
const draftKey = question => `bb-answer-waiting:${question.trim().toLowerCase()}`
export const readDraft = question => { try { return localStorage.getItem(draftKey(question)) ?? '' } catch { return '' } }
export function keepDraft(question, text) {
  try { if (text) localStorage.setItem(draftKey(question), text); else localStorage.removeItem(draftKey(question)); return true } catch { return false }
}
// New words for a line of a document, kept the same way until they are sent: { name, page, line, written }.
const lineKey = question => `bb-line-waiting:${question.trim().toLowerCase()}`
export const readLine = question => { try { const kept = JSON.parse(localStorage.getItem(lineKey(question))); return kept?.line && kept.written ? kept : null } catch { return null } }
export function keepLine(question, kept) {
  try { if (kept) localStorage.setItem(lineKey(question), JSON.stringify(kept)); else localStorage.removeItem(lineKey(question)); return true } catch { return false }
}
