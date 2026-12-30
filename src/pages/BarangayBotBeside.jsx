import { useState } from 'react'
import { FileText } from 'lucide-react'
import { placeOf } from '../lib/fixAnswer'
import { Segments } from './BarangayBotDocs'
import Reader from './BarangayBotReader'
import { docName } from './BarangayBotSide'

/** The lines alone, under the article and the section they come from. */
function withPlace(item, lines) {
  const out = []
  let last = {}
  for (const line of lines) {
    const place = placeOf(item, line), put = (heading, text = '') => out.push({ ...item, heading, text })
    if (place.article && place.article !== last.article) put(place.article)
    if (place.section && place.section !== last.section) put(place.section)
    put(place.section || place.article, line)
    last = place
  }
  return out
}

/** The document beside the work: the lines this is about, or the whole section they sit in. tone: how they are marked.
 *  view: [whole, setWhole] of the window, so that the choice stays from step to step. Only the text fades when it is switched. */
export function Beside({ name, item, lines, tone = 'suggest', view }) {
  const mine = useState(false), [open, setOpen] = view ?? mine, [turned, setTurned] = useState(false)
  return <div className={`bb-side bb-match${turned ? ' turned' : ''}${open ? '' : ' alone'}`}><div className="bb-saidbar"><h4>What the document says</h4><Segments items={[['line', lines.length > 1 ? 'Matching lines' : 'Matching line'], ['section', 'Whole section']]} value={open ? 'section' : 'line'} onChange={key => { setTurned(true); setOpen(key === 'section') }} /></div>
    <p className="bb-match-doc"><FileText size={15} aria-hidden="true" />{docName(name)}</p>
    <Reader key={open ? 'section' : 'line'} bare part paper={{ name, sections: open ? [item] : withPlace(item, lines) }} marks={lines.map(text => ({ text, page: item.page, tone }))} />
  </div>
}
