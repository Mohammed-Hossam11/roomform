import { useState } from 'react'
import { Modal } from '../ui'
import type { Text } from './model'

export default function TextEditor({ initial, onSave, onClose }: { initial: Text; onSave: (t: Text) => void; onClose: () => void }) {
  const [text, setText] = useState(initial)
  const set = (patch: Partial<Text>) => setText(t => ({ ...t, ...patch }))
  return <Modal title={initial.text ? 'Edit annotation' : 'Add annotation'} className="rf-text-modal" onClose={onClose}>
    <form className="modal-body" onSubmit={e => { e.preventDefault(); if (text.text.trim() && text.size >= 4 && text.size <= 300) onSave(text) }}>
      <label className="modal-text-field"><span>Annotation</span><textarea dir="auto" rows={3} maxLength={2000} value={text.text} onChange={e => set({ text: e.target.value })} /></label>
      <div className="modal-fields">
        <label className="number-field"><span>Text size</span><div><input type="number" inputMode="decimal" min={4} max={300} value={text.size} onChange={e => set({ size: +e.target.value })} /><small>cm</small></div></label>
        <label className="number-field"><span>Rotation</span><div><input type="number" inputMode="decimal" step="any" value={text.rotation ?? 0} onChange={e => set({ rotation: +e.target.value })} /><small>°</small></div></label>
        <label className="modal-text-field"><span>Alignment</span><select value={text.align ?? 'start'} onChange={e => set({ align: e.target.value as Text['align'] })}><option value="start">Start</option><option value="middle">Center</option><option value="end">End</option></select></label>
        <label className="modal-text-field"><span>Text color</span><input type="color" value={text.color ?? '#edf6ff'} onChange={e => set({ color: e.target.value })} /></label>
      </div>
      <label className="check-row"><input type="checkbox" checked={!!text.bold} onChange={e => set({ bold: e.target.checked })} />Bold</label>
      <div className="modal-actions"><button type="button" className="ghost-button" onClick={onClose}>Cancel</button><button type="submit" className="primary-button" disabled={!text.text.trim()}>Save annotation</button></div>
    </form>
  </Modal>
}
