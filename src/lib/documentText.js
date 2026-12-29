// The bot keeps a document as overlapping parts, saved in no set order. For reading, the parts are put
// back in order by the text they share, and the shared text is shown once.

const LEAST = 25 // shorter shared text than this is chance, not overlap

/** How many characters at the end of `a` are also the start of `b`. */
function shared(a, b) {
  const head = b.slice(0, LEAST)
  if (head.length < LEAST) return 0
  for (let at = a.indexOf(head, Math.max(0, a.length - b.length)); at >= 0; at = a.indexOf(head, at + 1))
    if (b.startsWith(a.slice(at))) return a.length - at
  return 0
}

/** parts: [{ page, continued, text, ... }]. Returns them in reading order, each without the text the one before already showed. */
export function inReadingOrder(parts) {
  const links = []
  parts.forEach((a, i) => parts.forEach((b, j) => {
    const length = i === j || Math.abs((a.page ?? 0) - (b.page ?? 0)) > 1 ? 0 : shared(a.text, b.text)
    if (length) links.push({ i, j, length })
  }))
  links.sort((x, y) => y.length - x.length)
  const next = new Map(), before = new Map()
  const reaches = (from, to) => { for (let at = from; at !== undefined; at = next.get(at)?.j) if (at === to) return true; return false }
  for (const link of links) if (!next.has(link.i) && !before.has(link.j) && !reaches(link.j, link.i)) { next.set(link.i, link); before.set(link.j, link) }
  const starts = parts.map((_, i) => i).filter(i => !before.has(i))
    .sort((i, j) => (parts[i].page ?? 0) - (parts[j].page ?? 0) || Number(parts[i].continued) - Number(parts[j].continued))
  return starts.flatMap(start => {
    const run = []
    for (let at = start; at !== undefined; at = next.get(at)?.j) run.push({ ...parts[at], text: parts[at].text.slice(before.get(at)?.length ?? 0).trim() })
    return run
  }).filter(part => part.text)
}

const BEGINS = /^(\d+(\.\d+)*[.)]?\s|\(?[a-zA-Z0-9ivx]{1,4}\)\s|[-•]\s|WHEREAS\b|RESOLVED\b|BE IT\b|NOW,)/
const capitals = line => /[A-Z]/.test(line) && line === line.toUpperCase()

/** Lines a PDF broke only because the paper ran out are joined again. Titles, lists and clauses keep their own line. */
export function tidyLines(text) {
  const out = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const last = out.at(-1)
    // Capitals join only capitals, so a long title reads as one and never runs into the text around it.
    if (last && last.tail >= 55 && !/[.;:!?]["”’)]?$/.test(last.text) && !BEGINS.test(line) && capitals(last.text) === capitals(line))
      Object.assign(last, { text: `${last.text} ${line}`, tail: line.length })
    else out.push({ text: line, tail: line.length })
  }
  return out.map(item => item.text)
}
