import { Check, PenLine } from 'lucide-react'
import { FixRow } from './BarangayBotFixes'
import { gapPlace, gapStep } from './BarangayBotGaps'
import { Answer, plural } from './BarangayBotParts'

// Why a question had no answer: the label, its color, and what to do.
const WHY = {
  missing: ['Not in the documents', 'bad', 'The bot found nothing about this in the documents.'],
  failed: ['Bot problem', 'warn', 'The bot could not answer at that time. Please ask it again first.'],
  refused: ['Refused as off topic', 'warn', 'The bot thought this is not about the barangay. Please answer it, or remove it.'],
}
const when = ms => new Date(ms).toLocaleString('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** A few words for one line of the list, used where there is only room for its name. */
export const titleOf = entry => ({
  fix: () => entry.fix.question, draft: () => entry.faq.faq_draft.question, old: () => entry.faq.question, idea: () => entry.idea.q, cleared: () => entry.item.q,
  check: () => entry.item.q || entry.item.topic, gap: () => entry.item.q, stale: () => entry.fix.question, suggested: () => entry.draft.question,
}[entry.type]())

/** One line of the To fix list: what it is, the question, and the one thing to do about it. */
function Item({ entry, label, mayApprove, mayAdd, canFix, busy, onFix, onGap, onRight, onFaq, onEdit, onPublish, onKeep, onDismiss }) {
  if (entry.type === 'fix') {
    const { fix, gap } = entry
    const shown = { ...fix, topic: label(fix.question, fix.topic) }
    return gap ? <FixRow fix={shown} place={gapPlace} say={gapStep} mayApprove={mayApprove} onOpen={() => onGap({ fix })} />
      : <FixRow fix={shown} mayApprove={mayApprove} onOpen={() => onFix({ fix })} />
  }
  const card = (tone, tag, topic, note, question, body, buttons) => <li className="bb-item">
    <p className="bb-item-top"><em className={`bb-tag ${tone}`}>{tag}</em><span>{label(question, topic)}</span><time>{note}</time></p>
    <strong>{question}</strong>
    {body}
    {buttons && <div className="bb-item-end">{buttons}</div>}</li>
  const main = (label, Icon, act, off = false) => <button type="button" className="bb-btn main small" disabled={off} onClick={act}><Icon size={15} aria-hidden="true" />{label}</button>
  const also = (label, act, off = false) => <button type="button" className="bb-btn small" disabled={off} onClick={act}>{label}</button>
  const asked = (count, at, test) => `${count > 1 ? `Asked ${count} times, last ` : ''}${when(at)}${test ? ', staff test' : ''}`
  if (entry.type === 'check') {
    const { item } = entry, times = item.ids.length
    return card('bad', 'Not helpful', item.topic, `${times > 1 ? `Reported ${times} times, last ` : ''}${when(item.last)}${item.test ? ', staff test' : ''}`,
      item.q || 'The question text was not kept, for privacy. If the answer is wrong, please correct the document.',
      <><p>{item.test ? 'A staff member marked this answer as not helpful.' : times > 1 ? 'Residents said this answer did not help.' : 'A resident said this answer did not help.'}{item.why ? ` Reason: ${item.why}.` : ''}</p><div className="bb-said"><Answer text={item.a} /></div></>,
      <><button type="button" className="bb-btn small" onClick={() => onRight(item)}><Check size={15} aria-hidden="true" />Yes, it is right</button>{item.q && canFix && main('No, fix it', PenLine, () => onFix({ item }))}</>)
  }
  if (entry.type === 'gap') {
    const { item } = entry, [tag, tone, note] = WHY[item.cause]
    return card(tone, tag, item.topic, asked(item.count, item.last * 1000, item.test), item.q, <p>{item.reported && `${item.reportedByResident ? 'A resident' : 'A staff member'} reported this. `}{note}</p>, canFix && main('Write answer', PenLine, () => onGap({ item })))
  }
  if (entry.type === 'draft') {
    const { faq } = entry, draft = faq.faq_draft
    return card('warn', 'Needs approval', draft.topic ?? faq.topic, when(entry.at), draft.question,
      <><p className="bb-answer">{draft.answer}</p>{!mayApprove && <p>Waiting for the Captain or the Administrator.</p>}</>,
      <>{also('Edit', () => onEdit(faq), busy)}{mayApprove && main('Approve', Check, () => onFaq('approve', faq.id), busy)}</>)
  }
  if (entry.type === 'old') {
    const { faq, why, removed } = entry
    return card('warn', 'Check again', faq.topic, when(entry.at), faq.question, <><p>{why} {removed ? 'Please choose another document, or none.' : 'Please compare the answer with it.'}</p><p className="bb-answer">{faq.answer}</p></>,
      removed ? main('Edit', PenLine, () => onEdit(faq), busy) : <>{also('No, change it', () => onEdit(faq), busy)}{main('Yes, still right', Check, () => onFaq('checked', faq.id), busy)}</>)
  }
  if (entry.type === 'stale') {
    const { fix, gap, removed } = entry
    return card('warn', 'Check again', fix.topic, when(entry.at), fix.question,
      <><p>Its document was {removed ? 'removed' : 'changed'}. Residents do not get this answer until it is checked.</p><p className="bb-answer">{fix.answer}</p></>,
      <>{also('No, change it', () => (gap ? onGap : onFix)({ fix }), busy)}{main(mayApprove ? 'Yes, still right' : 'Yes, send for approval', Check, () => onKeep(fix, removed), busy)}</>)
  }
  if (entry.type === 'idea') {
    const { idea } = entry
    return card('plain', idea.liked ? 'Residents liked it' : 'Asked often', idea.topic, idea.liked ? plural(idea.liked, 'like') : `Asked ${plural(idea.count, 'time')}`, idea.q,
      <>{idea.liked && <p>Please check it against the document. A like does not mean it is correct.</p>}<p className="bb-answer">{idea.answer}</p></>, mayAdd && main('Publish', PenLine, () => onPublish(idea)))
  }
  if (entry.type === 'suggested') {
    const { draft } = entry
    return card('plain', 'From a document', draft.topic, draft.doc, draft.question, <p className="bb-answer">{draft.answer}</p>,
      mayAdd && <>{also('Not needed', () => onDismiss(draft.question))}{main('Publish', PenLine, () => onPublish({ q: draft.question, topic: draft.topic, answer: draft.answer, doc: draft.doc }))}</>)
  }
  const { item } = entry
  return card('confirmed', 'Answered', item.topic, when(item.at), item.q, <p>The bot answered this when it was asked again.</p>)
}

export default function InboxList({ entries, ...rest }) {
  return <ul>{entries.map(entry => <Item key={entry.key} entry={entry} {...rest} />)}</ul>
}
