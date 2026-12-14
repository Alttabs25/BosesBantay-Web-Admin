import { AlertCircle, Ban, CheckCircle2, FileCheck2, Undo2 } from 'lucide-react'
import { classifyOutcome } from '../lib/blotterProgress'

const OUTCOME_DISPLAY = {
  'CFA recorded': { tone: 'bg-violet-50 text-violet-800', heading: 'Naitalang sertipikasyon', Icon: FileCheck2 },
  Settled: { tone: 'bg-emerald-50 text-emerald-800', heading: 'Naitalang pag-aayos', Icon: CheckCircle2 },
  Unsettled: { tone: 'bg-amber-50 text-amber-800', heading: 'Naitalang detalye', Icon: AlertCircle },
  Dismissed: { tone: 'bg-rose-50 text-rose-800', heading: 'Dahilan ng pagbasura', Icon: Ban },
  Withdrawn: { tone: 'bg-slate-100 text-slate-700', heading: 'Detalye ng pagbawi', Icon: Undo2 },
  'Not recorded': { tone: 'bg-slate-50 text-slate-700', heading: 'Naitalang detalye', Icon: CheckCircle2 },
}

export default function BlotterFinalOutcome({ outcome }) {
  const raw = String(outcome || '').trim()
  const title = classifyOutcome(raw)
  const { tone, heading, Icon } = OUTCOME_DISPLAY[title] || OUTCOME_DISPLAY['Not recorded']
  const details = raw.replace(/^(?:Settlement\s*[—–-]\s*Nagkaareglo|Certificate to File Action\s*\(CFA\)\s*[—–-]\s*naisyung sertipikasyon|Unsettled\s*[—–-]\s*Hindi naayos|Dismissed?\s*[—–-]\s*Ibinasura|Withdrawn\s*[—–-]\s*Binawi(?:\s+ng\s+nagrereklamo)?)\s*/i, '').trim()
  return <div className="mt-3">
    <div className="absolute right-4 top-3.5"><span className={`inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ${tone}`}><Icon size={14} className="shrink-0" aria-hidden="true" />{title === 'Not recorded' ? 'Outcome not recorded' : title}</span></div>
    <div className="mt-4 border-t border-slate-100 pt-3"><h4 className="text-xs font-medium text-slate-500">{heading}</h4><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-800">{details || 'Walang karagdagang detalyeng naitala.'}</p></div>
  </div>
}
