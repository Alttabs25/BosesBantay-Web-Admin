import { useEffect, useRef, useState } from 'react'
import { ArrowRight, Loader2 } from 'lucide-react'
import { changedFromDocument, checkAnswer, givesTheSame } from '../lib/answerRules'
import { plainAnswer } from '../lib/fixAnswer'
import { Answer, Glide } from './BarangayBotSide'

/**
 * The rules as one answer is being written. similar(question, others) finds the same meaning in other words, when the bot can.
 * off: nothing is checked, as while the window only shows a saved answer.
 */
export function useAnswerRules({ id, question, answer, written = [], sections, approving, similar, off, before }) {
  const [different, setDifferent] = useState(false), [close, setClose] = useState([])
  useEffect(() => { setDifferent(false) }, [question])
  useEffect(() => {
    if (off || !similar || question.trim().length < 8) return
    let here = true
    const later = setTimeout(() => similar(question, written.filter(entry => entry.id !== id).map(entry => entry.question)).then(found => here && setClose(found), () => {}), 600)
    return () => { here = false; clearTimeout(later) }
  }, [question, off])
  if (off) return { same: [], near: [], clash: [], missing: [], unsure: [], blocked: '', setDifferent }
  const read = Array.isArray(sections) ? sections : null
  return { ...checkAnswer({ id, question, answer, written, sections: read, close, different, approving }), changed: changedFromDocument(before, answer, read), setDifferent }
}

/** What the rules found, with the one step that solves each. */
export function Rules({ rules, onOpen, onUpdate, onLater, approving, typed, published }) {
  const [asked, setAsked] = useState(null) // opening another answer would drop what is typed here, so it asks once
  const open = (entry, label = 'Open it') => onOpen && <button type="button" className="bb-btn small" onClick={() => typed && asked !== entry.id ? setAsked(entry.id) : onOpen(entry)}>{asked === entry.id ? 'Open it and drop what I typed' : label}<ArrowRight size={14} aria-hidden="true" /></button>
  return <>
    {rules.same.map(entry => <div key={entry.id} className="bb-rule bad" role="alert"><p><strong>This question already has an answer.</strong>One question has one answer, so please edit that one.</p>{open(entry, 'Edit that one')}</div>)}
    {rules.near.map(entry => <div key={entry.id} className="bb-rule" role="status"><p><strong>This may be the same question.</strong>{entry.question}</p>{open(entry, 'Edit that one')}<button type="button" className="bb-btn small" onClick={() => rules.setDifferent(true)}>It is a different question</button></div>)}
    {rules.clash.map(({ other, mine, theirs }) => <div key={other.id} className="bb-rule bad" role="alert"><p><strong>Two answers give different amounts.</strong></p>
      <dl><div><dt>This answer</dt><dd>₱{mine.toFixed(2)}</dd></div><div><dt>{other.question}</dt><dd>₱{theirs.toFixed(2)}</dd><small>{plainAnswer(other.answer)}</small></div></dl>{open(other, 'Open the other one')}</div>)}
    {rules.unsure?.length > 0 && <div className="bb-rule" role="status"><p><strong>Please check who this fee is for.</strong>You can still approve it once it is right.</p><ul>{rules.unsure.map(line => <li key={line}>{line.replace(/^Please check who /, '').replace(/ is for: /, ': ')}</li>)}</ul></div>}
    {rules.missing.length > 0 && <Stopped rules={rules} onUpdate={onUpdate} onLater={onLater} published={published} />}
  </>
}

/** Why it cannot be approved and what to do, in one place. */
function Stopped({ rules, onUpdate, onLater, published }) {
  const pair = rules.changed, more = rules.missing.filter(line => !pair?.wrote.some(amount => line === `${amount} is not in any document.`))
  return <div className="bb-rule" role="alert">
    <p><strong>{pair ? `Your document says ${pair.was.join(', ')}, but you wrote ${pair.wrote.join(', ')}.` : 'Your documents do not say this yet.'}</strong>
      {published ? 'Residents get this answer, so please correct it or the document.' : 'Update the document first, then this can be approved.'}</p>
    {more.length > 0 && <ul>{more.map(line => <li key={line}>{line}</li>)}</ul>}
    {onUpdate && <button type="button" className="bb-btn small main" onClick={onUpdate}>Update the document<ArrowRight size={14} aria-hidden="true" /></button>}
    {onLater && <><button type="button" className="bb-btn small" onClick={onLater}>Keep my answer for later</button>
      <p><small>It is kept on this computer. Open this question again to finish.</small></p></>}
  </div>
}

/** Rule 5: asks the bot without the written answer. It only suggests; staff remove it or keep it. */
export function StillNeeded({ question, answer, file, ask, onRemove }) {
  const [state, setState] = useState(null) // { busy } | { text, same } | { failed }
  const news = useRef(null)
  async function check() {
    setState({ busy: true })
    try { const { text } = await ask(question, file.name, file.inUse); setState({ text, same: givesTheSame(text, answer) }) }
    catch (failure) { setState({ failed: failure instanceof TypeError ? 'The bot is off, so it cannot be checked now.' : failure.message }) }
  }
  return <section className="bb-botnow" aria-busy={state?.busy}>
    <header><h4>Is this written answer still needed?</h4><button type="button" className="bb-ai" disabled={state?.busy} onClick={check}>{state?.text ? 'Check again' : 'Check'}</button></header>
    <Glide outer={news}>
      {state?.busy ? <div className="bb-offer writing" role="status"><p className="bb-offer-head"><Loader2 size={15} aria-hidden="true" />Asking the bot without this answer.</p><i /><i /></div>
        : state?.text ? <div className="bb-offer ready"><p className="bb-offer-head">{state.same ? 'The bot now gets this right by itself' : 'Keep it. The bot does not give this yet'}</p><Answer text={plainAnswer(state.text)} />
          {state.same && onRemove && <div className="bb-verdict"><button type="button" className="bb-btn small" onClick={onRemove}>Remove the written answer</button></div>}</div>
          : state?.failed ? <p className="bb-source-note warn">{state.failed}</p> : null}
    </Glide>
  </section>
}
