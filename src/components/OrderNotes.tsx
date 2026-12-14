import { DEFAULT_QUICK_NOTES, noteHas, toggleNote } from '../shared/ordering';

/** Order note box with one-tap notes ("Less sweet", "Parcel" …). Shown to staff in the queue, never on the receipt. */
export function OrderNotes({ value, onChange, quick, lastNote, big }: { value: string; onChange: (v: string) => void; quick?: string[]; lastNote?: string; big?: boolean }) {
  const chips = quick?.length ? quick : DEFAULT_QUICK_NOTES;
  return (
    <div className={'order-notes' + (big ? ' big' : '')}>
      <label className="field">
        <span>{big ? 'Anything special? (optional)' : 'Notes (optional)'}</span>
        <textarea value={value} onChange={(e) => onChange(e.target.value.slice(0, 200))} rows={2} maxLength={200} placeholder="e.g. less sweet, no banana" aria-label="Order notes" />
      </label>
      <div className="note-chips">
        {chips.map((c) => (
          <button key={c} type="button" className={'chip-opt' + (noteHas(value, c) ? ' on' : '')} aria-pressed={noteHas(value, c)} onClick={() => onChange(toggleNote(value, c).slice(0, 200))}>{c}</button>
        ))}
      </div>
      {lastNote && !value && (
        <button type="button" className="last-note" onClick={() => onChange(lastNote)}>Last time: <b>{lastNote}</b> · tap to use again</button>
      )}
    </div>
  );
}
