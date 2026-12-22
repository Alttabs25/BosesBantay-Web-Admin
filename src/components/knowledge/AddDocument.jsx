import { useState } from 'react'
import Modal from '../Modal'
import { sameTitle, titleFromFile } from '../../lib/knowledgeReview'

/** Confirms the name of a chosen file. `into` fixes the name, so the file becomes a new version of that document. */
export default function AddDocument({ file, into, docs, onAdd, onClose }) {
  const [title, setTitle] = useState(into?.title || titleFromFile(file.name))
  const match = into || sameTitle(docs, title)
  const next = match ? Math.max(0, ...match.versions.map(v => v.version_no)) + 1 : 1
  function submit(event) {
    event.preventDefault()
    if (title.trim()) onAdd(file, match?.title || title.trim())
  }
  return <Modal open onClose={onClose} title={into ? 'Upload new version' : 'Add document'} maxWidth="max-w-md">
    <form className="kb kb-add" onSubmit={submit}>
      <p className="kb-file">{file.name}</p>
      <label>Name<input type="text" value={title} maxLength={180} disabled={Boolean(into)} autoFocus onChange={event => setTitle(event.target.value)} /></label>
      <div className="kb-actions is-end">
        <button type="button" className="kb-button" onClick={onClose}>Cancel</button>
        <button type="submit" className="kb-button is-primary" disabled={!title.trim()}>{match ? `Add as version ${next}` : 'Add document'}</button>
      </div>
    </form>
  </Modal>
}
