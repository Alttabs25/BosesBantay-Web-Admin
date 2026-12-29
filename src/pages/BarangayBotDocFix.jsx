import { useState } from 'react'
import { docName } from './BarangayBotSide'

const TYPES = '.pdf,.txt,.md'

/** A choice that opens the file dialog, so picking a file is the only step. */
export function FileChoice({ accept = TYPES, onFile, children, className, disabled }) {
  return <label className={className}>{children}<input type="file" className="bb-sr" accept={accept} disabled={disabled}
    onChange={event => { const picked = event.target.files[0]; event.target.value = ''; if (picked) onFile(picked) }} /></label>
}

/** Which document to replace, then the new file. The question is tried on it before residents get it. */
export function UpdateDocument({ names, preset, onFile }) {
  const [name, setName] = useState('')
  const chosen = name || (names.includes(preset) ? preset : names[0])
  if (!chosen) return <p>There is no document to update yet. Please add one.</p>
  return <section className="bb-update"><label><span>Document to update</span><select value={chosen} onChange={event => setName(event.target.value)}>{names.map(item => <option key={item} value={item}>{docName(item)}</option>)}</select></label>
    <FileChoice className="bb-btn main" accept={`.${chosen.split('.').pop()}`} onFile={picked => onFile(chosen, picked)}>Choose the new file</FileChoice>
    <small>The old version stays in use until the new one is approved.</small></section>
}
