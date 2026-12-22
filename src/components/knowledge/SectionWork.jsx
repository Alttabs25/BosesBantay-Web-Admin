import { useEffect, useMemo, useRef, useState } from 'react'
import { cardFields, diffWords, joinWrapped, markText } from '../../lib/knowledgeReview'
import { GrowingText, State } from './parts'

const ROWS = [['fee', 'Fee'], ['office_hours', 'Hours'], ['processing_time', 'Processing time'], ['office', 'Office'], ['requirements', 'Requirements'], ['steps', 'Steps']]

function Problem({ text }) {
  const box = useRef(null)
  useEffect(() => { box.current?.scrollIntoView({ block: 'nearest' }) }, [text])
  return <p ref={box} className="kb-problem" role="alert">{text}</p>
}

function Details({ card, canApprove, edit, onEdit, onUse, onSkip, busy, error }) {
  const [editing, setEditing] = useState(Boolean(edit))
  const fields = edit || cardFields(card)
  const off = card.status === 'retired'
  const set = (key, value) => onEdit({ ...fields, [key]: value })
  const filled = ([key]) => Array.isArray(fields[key]) ? fields[key].length > 0 : fields[key]
  return <section className={`kb-answer ${off ? 'is-off' : ''}`} aria-label={`Details: ${card.service_name}`}>
    <header><h4>Details</h4>{off ? <State state="archived">Not used</State> : card.status === 'approved' ? <State state="live">Approved</State> : <State state="ready">To check</State>}
      {canApprove && <div>{off ? <button type="button" className="kb-link" disabled={busy} onClick={onUse}>Use</button> : <>
        <button type="button" className="kb-link" disabled={busy} onClick={() => { if (editing) onEdit(null); setEditing(!editing) }}>{!editing ? 'Edit' : edit ? 'Undo changes' : 'Close'}</button>
        <button type="button" className="kb-link is-quiet" disabled={busy} onClick={onSkip}>Do not use</button></>}</div>}
    </header>
    {editing && !off ? <div className="kb-fields">
      <label><span>Service</span><GrowingText value={fields.service_name} maxLength={180} onChange={value => set('service_name', value.replace(/\n/g, ' '))} /></label>
      {ROWS.map(([key, label]) => <label key={key}><span>{label}</span>{Array.isArray(fields[key])
        ? <GrowingText value={fields[key].join('\n')} placeholder="One per line" onChange={value => set(key, value === '' ? [] : value.split('\n'))} />
        : <GrowingText value={fields[key]} maxLength={key === 'fee' ? 300 : 200} onChange={value => set(key, value.replace(/\n/g, ' '))} />}</label>)}
    </div> : <dl>
      <div><dt>Service</dt><dd>{fields.service_name}</dd></div>
      {ROWS.filter(filled).map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{Array.isArray(fields[key]) ? (key === 'steps' ? <ol>{fields[key].map((item, i) => <li key={i}>{item}</li>)}</ol> : <ul className={fields[key].length > 1 ? 'is-marked' : undefined}>{fields[key].map((item, i) => <li key={i}>{item}</li>)}</ul>) : fields[key]}</dd></div>)}
    </dl>}
    {error && <Problem text={error} />}
  </section>
}

function Wording({ unit, canApprove, text, onText, waits, flags, onUse, onSkip, busy, error }) {
  const off = unit.review_state === 'hidden' && !waits
  return <section className={`kb-answer ${off ? 'is-off' : ''}`} aria-label="Tagalog wording">
    <header><h4>Tagalog</h4>{off ? <State state="archived">Not used</State> : waits ? <State state="ready">To check</State> : <State state="live">Approved</State>}
      {canApprove && <div>{off ? <button type="button" className="kb-link" disabled={busy} onClick={onUse}>Use</button>
        : <button type="button" className="kb-link is-quiet" disabled={busy} onClick={onSkip}>Do not use</button>}</div>}
    </header>
    {canApprove && !off ? <GrowingText value={text} maxLength={600} aria-label="Tagalog wording" lang="tl" onChange={onText} /> : <p lang="tl">{unit.content}</p>}
    {waits && flags.map((flag, i) => <p key={i} className="kb-look">{flag}</p>)}
    {error && <Problem text={error} />}
  </section>
}

export default function SectionWork({ item, data, canApprove, edits, onEdit, onUse, onSkip, busy, errors, headingRef, change, onAsk }) {
  const { section, cards, tagalog } = item
  const facts = data.facts?.[section.id]
  const parts = useMemo(() => markText(joinWrapped(section.content), facts, item.missed), [section.content, facts, item.missed])
  const wordingFlags = data.tagalog_warnings?.[section.id] || []
  const [showChanges, setShowChanges] = useState(change?.kind === 'changed')
  const comparing = showChanges && change?.kind === 'changed'
  const difference = useMemo(() => comparing ? diffWords(change.before, section.content) : [], [comparing, change, section.content])
  const questions = [...new Set(data.questions?.[section.id] || [])]
  const failure = data.enrich_errors?.[section.id]
  return <article className="kb-work">
    <header className="kb-work-head"><h3 ref={headingRef} tabIndex={-1}>{section.heading || 'Untitled section'}</h3>
      {item.state === 'done' ? <State state="live">Checked</State> : item.state === 'todo' && <State state="ready">{item.flagged ? 'Needs a closer look' : 'To check'}</State>}</header>
    <div className="kb-work-main">
      <p className="kb-col">The bot will use</p>
      {section.summary && <section className="kb-answer" aria-label="Summary"><header><h4>Summary</h4></header><p>{section.summary}</p></section>}
      {failure && <p className="kb-look">{failure}</p>}
      {cards.map(card => <Details key={`${card.id}:${card.status}:${JSON.stringify(cardFields(card))}`} card={card} canApprove={canApprove} busy={busy} error={errors[card.id]} edit={edits[card.id]}
        onEdit={value => onEdit(card.id, value)} onUse={() => onUse('card', card)} onSkip={() => onSkip('card', card)} />)}
      {tagalog && <Wording unit={tagalog} canApprove={canApprove} busy={busy} waits={item.tagalogWaits} flags={wordingFlags} error={errors[tagalog.id]}
        text={edits[tagalog.id] ?? tagalog.content} onText={value => onEdit(tagalog.id, value)} onUse={() => onUse('tagalog', tagalog)} onSkip={() => onSkip('tagalog', tagalog)} />}
      {onAsk && questions.length > 0 && <section className="kb-answer" aria-label="Try asking"><header><h4>Try asking</h4></header>
        <div className="kb-ideas">{questions.slice(0, 3).map(text => <button type="button" key={text} onClick={() => onAsk(text)}>{text}</button>)}</div></section>}
      {item.state === 'none' && !failure && <p className="kb-nothing">Nothing to approve</p>}
    </div>
    <div className="kb-source"><p className="kb-col">From the file</p><section className="kb-answer" aria-label="Original text">
      <header><h4>Original{section.page_start ? `, page ${section.page_start}` : ''}</h4>
        {change?.kind === 'changed' && <button type="button" className="kb-link" aria-pressed={comparing} onClick={() => setShowChanges(!showChanges)}>{comparing ? 'Hide changes' : 'Show changes'}</button>}
        {!comparing && (facts?.length > 0 || item.missed.length > 0) && <div className="kb-key">{facts?.length > 0 && <mark className="is-fact">Found</mark>}{item.missed.length > 0 && <mark className="is-missed">Missed</mark>}</div>}</header>
      {comparing ? <p>{difference.map((part, i) => <span key={i}>{part.kind === 'removed' ? <del>{part.text}</del> : part.kind === 'added' ? <ins>{part.text}</ins> : part.text}{' '}</span>)}</p>
        : <p>{parts.map((part, i) => part.kind ? <mark key={i} className={`is-${part.kind}`}>{part.text}</mark> : part.text)}</p>}
    </section>
    </div>
  </article>
}
