import { type FormEvent, useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { type Reminder, type ReminderBoard, type ReminderLog, call, dayLabel, daysText, timeText } from '@home-assist/db'

const ALL_DAYS = [1, 2, 3, 4, 5, 6, 7]
const EMPTY: Reminder = { id: '', kind: 'medicine', name: '', times: ['08:00'], weekdays: ALL_DAYS, active: true }

/** La risposta è una dichiarazione dell'anziano, non una prova: i testi lo dicono. */
function statusText(l: ReminderLog) {
  switch (l.status) {
    case 'confirmed': return `Ha detto di ${l.kind === 'medicine' ? 'averla presa' : 'aver mangiato'}, alle ${timeText(l.confirmed_at!)}`
    case 'postponed': return `Rimandato, si ripropone alle ${timeText(l.prompt_at)}`
    case 'waiting': return 'In attesa di risposta'
    case 'unconfirmed': return 'Mostrato, ma non confermato'
    case 'not_shown': return 'Non mostrato: forse il dispositivo era spento, senza rete o con l’app chiusa'
  }
}
const isWarning = (l: ReminderLog) => l.status === 'unconfirmed' || l.status === 'not_shown'
const RECENT_MS = 24 * 3600_000

export function Reminders({ db, elder, canEdit }: { db: SupabaseClient; elder: string; canEdit: boolean }) {
  const [board, setBoard] = useState<ReminderBoard>()
  const [now, setNow] = useState(0)
  const [editing, setEditing] = useState<Reminder>()
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try {
      setBoard(await call<ReminderBoard>(db, 'reminder_board'))
      setNow(Date.now())
      setError('')
    } catch { setError('Promemoria non aggiornati: collegamento assente.') }
  }, [db])
  useEffect(() => {
    void refresh()
    const t = setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 60_000)
    return () => clearInterval(t)
  }, [refresh])

  async function save(r: Reminder) {
    try {
      await call(db, 'save_reminder', {
        p_id: r.id || null, p_kind: r.kind, p_name: r.name, p_times: r.times, p_weekdays: r.weekdays, p_active: r.active,
      })
      setEditing(undefined)
      await refresh()
    } catch { setError('Promemoria non salvato. Controlli nome, orari e giorni.') }
  }
  async function remove(r: Reminder) {
    if (!confirm(`Eliminare il promemoria "${r.name}"?`)) return
    try { await call(db, 'delete_reminder', { p_id: r.id }); await refresh() } catch { setError('Promemoria non eliminato.') }
  }

  const warnings = board?.log.filter((l) => isWarning(l) && now - Date.parse(l.due_at) < RECENT_MS) ?? []
  return (
    <section className="reminders">
      <div className="head"><h2>Promemoria</h2>
        {board?.allowed && canEdit && !editing && <button className="primary" onClick={() => setEditing(EMPTY)}>Nuovo promemoria</button>}
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!board ? <p>Caricamento…</p> : !board.allowed ? (
        <p>{board.consent ? `Non può vedere i promemoria: lo decide ${elder}.` : `${elder} non ha ancora dato il consenso ai promemoria.`}</p>
      ) : <>
        {warnings.length > 0 && <div className="warn" role="status">
          <h3>Da verificare con una telefonata</h3>
          {warnings.map((l) => <p key={l.id}>{l.name}, {when(l.due_at)}: {statusText(l).toLowerCase()}.</p>)}
          <p>Non significa che ci sia un’emergenza.</p>
        </div>}
        {editing && <Editor key={editing.id} initial={editing} save={save} cancel={() => setEditing(undefined)} />}
        {board.reminders.length ? <ul>{board.reminders.map((r) => (
          <li key={r.id}>
            <span><strong>{r.name}</strong> · {r.times.join(', ')} · {daysText(r.weekdays)}{!r.active && ' · in pausa'}</span>
            {canEdit && <span className="buttons">
              <button onClick={() => setEditing(r)} aria-label={`Modifica ${r.name}`}>Modifica</button>
              <button onClick={() => void save({ ...r, active: !r.active })} aria-label={`${r.active ? 'Metti in pausa' : 'Riattiva'} ${r.name}`}>{r.active ? 'Pausa' : 'Riattiva'}</button>
              <button onClick={() => void remove(r)} aria-label={`Elimina ${r.name}`}>Elimina</button>
            </span>}
          </li>
        ))}</ul> : <p>Nessun promemoria.</p>}
        <h3>Risposte</h3>
        {board.log.length ? <ol>{board.log.map((l) => (
          <li key={l.id}><span><strong>{l.name}</strong> · {when(l.due_at)}</span><span>{statusText(l)}</span></li>
        ))}</ol> : <p>Ancora nessuna.</p>}
        <p className="note">La pagina si aggiorna ogni minuto. Non arrivano avvisi se è chiusa. {elder} vede nel proprio registro che lei legge questi dati.</p>
      </>}
    </section>
  )
}

const when = (iso: string) =>
  `${new Date(iso).toLocaleDateString('it-IT', { day: 'numeric', month: 'short', timeZone: 'Europe/Rome' })} ${timeText(iso)}`

function Editor({ initial, save, cancel }: { initial: Reminder; save: (r: Reminder) => Promise<void>; cancel: () => void }) {
  const [r, setR] = useState(initial)
  const set = (over: Partial<Reminder>) => setR({ ...r, ...over })
  const submit = (e: FormEvent) => { e.preventDefault(); void save(r) }
  return (
    <form onSubmit={submit}>
      <label>Tipo
        <select value={r.kind} onChange={(e) => set({ kind: e.target.value as Reminder['kind'] })}>
          <option value="medicine">Medicina</option><option value="meal">Pasto</option>
        </select>
      </label>
      <label>Nome<input required maxLength={80} value={r.name} onChange={(e) => set({ name: e.target.value })} /></label>
      <fieldset aria-label="Orari">
        {r.times.map((t, i) => (
          <input key={i} type="time" required aria-label={`Orario ${i + 1}`} value={t}
            onChange={(e) => set({ times: r.times.map((x, j) => (j === i ? e.target.value : x)) })} />
        ))}
        {r.times.length < 6 && <button type="button" onClick={() => set({ times: [...r.times, '20:00'] })}>Aggiungi orario</button>}
        {r.times.length > 1 && <button type="button" onClick={() => set({ times: r.times.slice(0, -1) })}>Togli l’ultimo</button>}
      </fieldset>
      <fieldset aria-label="Giorni">
        {ALL_DAYS.map((d) => (
          <label className="check" key={d}>
            <input type="checkbox" checked={r.weekdays.includes(d)}
              onChange={() => set({ weekdays: r.weekdays.includes(d) ? r.weekdays.filter((x) => x !== d) : [...r.weekdays, d].sort() })} />
            {dayLabel(d)}
          </label>
        ))}
      </fieldset>
      <p className="note">Scriva solo ciò che ha indicato il medico. L’app non controlla dosi o interazioni.</p>
      <div className="buttons">
        <button className="primary" disabled={!r.weekdays.length}>Salva</button>
        <button type="button" onClick={cancel}>Annulla</button>
      </div>
    </form>
  )
}
