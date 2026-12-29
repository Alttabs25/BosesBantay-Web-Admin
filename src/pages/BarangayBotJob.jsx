import { useEffect, useState } from 'react'
import { Check, LoaderCircle, TriangleAlert, X } from 'lucide-react'

// Shows what is happening to a document: adding, approving or removing it.
// A job is { kind, name, state: 'busy' | 'done' | 'failed', title, text, step, count: [now, all], from: start time, file }.
// Only steps the page really knows are shown. The service does not say how far it is with reading, so there is no percentage.
const STEPS = ['Send the file', 'Read it and prepare it for the bot', 'Ready for approval']

/** Time passed, so staff can see that it is still working. */
function Passed({ from }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer) }, [])
  const total = Math.max(0, Math.floor((now - from) / 1000))
  return <time className="bb-passed" aria-label="Time passed">{Math.floor(total / 60)}:{String(total % 60).padStart(2, '0')}</time>
}
const Sign = ({ state }) => <i className="bb-job-sign" aria-hidden="true">{state === 'busy' ? <LoaderCircle size={20} className="spin" /> : state === 'done' ? <Check size={20} /> : <TriangleAlert size={20} />}</i>
const Bar = ({ count }) => <div className={`bb-job-bar${count ? '' : ' moving'}`} aria-hidden="true"><i style={count && { width: `${100 * count[0] / count[1]}%` }} /></div>

/** The full card. It takes the place of the box for adding a document. */
export function JobCard({ job, children, onClose }) {
  const busy = job.state === 'busy'
  return <section className={`bb-job ${job.state}`} aria-label="Document progress" aria-busy={busy}>
    <header><Sign state={job.state} /><div role="status"><h3>{job.title}</h3><strong>{job.name}</strong>{job.text && <p>{job.text}</p>}</div>
      {busy ? <Passed from={job.from} /> : <button type="button" className="bb-round" onClick={onClose} aria-label="Close" title="Close"><X size={16} /></button>}</header>
    {busy && <Bar count={job.count} />}
    {busy && job.kind === 'add' && <ol>{STEPS.map((label, index) => <li key={label} className={index < job.step ? 'did' : index === job.step ? 'now' : ''} aria-current={index === job.step ? 'step' : undefined}><i aria-hidden="true">{index < job.step && <Check size={12} />}</i>{label}</li>)}</ol>}
    {busy ? <p className="bb-job-hint">Please keep this page open. You can use the other tabs while you wait.</p> : children && <footer>{children}</footer>}
  </section>
}

/** The same news in one line, for the other tabs. */
export function JobLine({ job, onOpen, onClose }) {
  return <div className={`bb-job-line bb-theme ${job.state}`}>
    <Sign state={job.state} /><div role="status"><strong>{job.title}</strong><span>{job.name}</span></div>
    {job.state === 'busy' && <Passed from={job.from} />}
    {onOpen && <button type="button" className="bb-btn small" onClick={onOpen}>View</button>}
    {job.state !== 'busy' && <button type="button" className="bb-round" onClick={onClose} aria-label="Close" title="Close"><X size={16} /></button>}
    {job.state === 'busy' && <Bar count={job.count} />}
  </div>
}
