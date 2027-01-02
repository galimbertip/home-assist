import { type FormEvent, useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ApiError, type FamilyMessage, type MessageBoard, call } from '@home-assist/db'

const when = (iso: string) => new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })
const status = (m: FamilyMessage, elder: string) =>
  m.answer === 'call_me' ? `${elder} le chiede una telefonata` : m.answer === 'read' ? 'Letto' : m.shown ? 'Comparso sullo schermo, non ancora letto' : 'Non ancora comparso'
const ERROR: Record<string, string> = {
  too_many_messages: 'Ci sono già diversi messaggi non letti. Aspetti, o usi il telefono.',
  not_allowed: 'Non può più scrivere: lo decide l’anziano.',
  invalid_message: 'Scriva un messaggio di 300 caratteri al massimo.',
}

export function Messages({ db, elder }: { db: SupabaseClient; elder: string }) {
  const [board, setBoard] = useState<MessageBoard>()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const refresh = useCallback(async () => {
    try { setBoard(await call<MessageBoard>(db, 'message_board')) } catch { setError('Messaggi non aggiornati: collegamento assente.') }
  }, [db])
  useEffect(() => {
    void refresh()
    const now = () => { if (document.visibilityState === 'visible') void refresh() }
    const t = setInterval(now, 10_000)
    document.addEventListener('visibilitychange', now)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', now) }
  }, [refresh])
  async function run(fn: string, args: object) {
    setError(''); setBusy(true)
    let ok = false
    try { await call(db, fn, args); ok = true } catch (e) {
      setError((e instanceof ApiError && ERROR[e.message]) || 'Operazione non riuscita. Riprovi.')
    }
    await refresh()
    setBusy(false)
    return ok
  }
  async function send(e: FormEvent) {
    e.preventDefault()
    if (await run('send_message', { p_body: text })) setText('')
  }
  if (!board) return null
  return (
    <section className="messages">
      <h2>Messaggi</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {board.allowed ? <form onSubmit={(e) => void send(e)}>
        <label>Scriva a {elder}<textarea value={text} onChange={(e) => setText(e.target.value)} required maxLength={300} rows={3} /></label>
        <p className="note">Compare in grande sul suo schermo e viene letto ad alta voce, quindi può sentirlo chi è in casa. Serve che l’app sia aperta. Per le urgenze telefoni.</p>
        <div className="buttons"><button className="primary" disabled={busy || !text.trim()}>Manda</button></div>
      </form> : <p>Può scrivere solo se {elder} la sceglie, da “Messaggi”.</p>}
      {board.messages.length > 0 && <ul>{board.messages.map((m) => (
        <li key={m.id} className={m.answer === 'call_me' ? 'open' : ''}>
          <p>{m.body}<br /><span className="note">{when(m.created_at)} · </span><strong>{status(m, elder)}</strong></p>
          <button disabled={busy} onClick={() => void run('delete_message', { p_id: m.id })} aria-label={`Elimina: ${m.body}`}>Elimina</button>
        </li>
      ))}</ul>}
    </section>
  )
}
