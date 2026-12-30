import { type FormEvent, useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { ApiError, CALL_SIGNS, type CallAlert, type NumberReason, REASON_LABEL, REPLY_LABEL, type ReportedNumber, call } from '@home-assist/db'

const when = (iso: string) => new Date(iso).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })
const Replies = ({ a }: { a: CallAlert }) => (
  <dl>{CALL_SIGNS.map((s) => <div key={s.key}><dt>{s.label}</dt><dd>{REPLY_LABEL[a[s.key]]}</dd></div>)}</dl>
)

export function CallAlerts({ db, elder }: { db: SupabaseClient; elder: string }) {
  const [alerts, setAlerts] = useState<CallAlert[]>([])
  const [numbers, setNumbers] = useState<ReportedNumber[]>([])
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try {
      const [a, n] = await Promise.all([call<CallAlert[]>(db, 'list_call_alerts'), call<ReportedNumber[]>(db, 'list_reported_numbers')])
      setAlerts(a)
      setNumbers(n)
    } catch { setError('Telefonate non aggiornate: collegamento assente.') }
  }, [db])
  useEffect(() => {
    void refresh()
    const now = () => { if (document.visibilityState === 'visible') void refresh() }
    const t = setInterval(now, 10_000)
    document.addEventListener('visibilitychange', now)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', now) }
  }, [refresh])

  async function run(fn: string, args: object) {
    setError('')
    try { await call(db, fn, args); await refresh(); return true } catch (e) {
      setError(e instanceof ApiError && e.message === 'invalid_number' ? 'Numero non valido: lo scriva per intero, con il prefisso.' : 'Operazione non riuscita. Riprovi.')
      return false
    }
  }
  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = e.currentTarget
    const data = new FormData(form)
    if (await run('report_number', { p_number: String(data.get('number')), p_reason: String(data.get('reason')) as NumberReason })) form.reset()
  }

  const open = alerts.filter((a) => !a.acknowledged)
  const past = alerts.filter((a) => a.acknowledged)
  return (
    <section className="calls">
      <h2>Telefonate sospette</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {open.map((a) => (
        <div className="open" key={a.id} role="status">
          <h3>{elder} chiede aiuto per una telefonata</h3>
          <p>{when(a.created_at)}. Telefoni a {elder} adesso.</p>
          <Replies a={a} />
          <p className="note">Sono le risposte di {elder}: aiutano a capire, non provano che sia o non sia una truffa.</p>
          <div className="buttons"><button onClick={() => void run('acknowledge_call_alert', { p_id: a.id })}>L’ho sentito</button></div>
        </div>
      ))}
      {past.length > 0 && <ul>{past.map((a) => (
        <li key={a.id}><details><summary>{when(a.created_at)} · Lei ha sentito {elder}</summary><Replies a={a} /></details></li>
      ))}</ul>}
      {!alerts.length && <p>Nessun avviso. Li riceve solo se {elder} sceglie di mandarli a lei.</p>}

      <h3>Numeri segnalati dalla famiglia</h3>
      <p className="note">{elder} può controllare se un numero è in questo elenco. L’app non blocca le chiamate: per bloccarle si usa il telefono. Un truffatore può far comparire un numero vero, quindi non segnali quello della banca o di un ente.</p>
      {numbers.length > 0 && <ul>{numbers.map((n) => (
        <li className="number" key={n.id}>
          <p><strong>{n.number}</strong> · {REASON_LABEL[n.reason]}<br /><span className="note">Aggiunto {n.added_by_name ? `da ${n.added_by_name} ` : ''}il {new Date(n.created_at).toLocaleDateString('it-IT')}</span></p>
          <button onClick={() => void run('delete_reported_number', { p_id: n.id })} aria-label={`Togli ${n.number}`}>Togli</button>
        </li>
      ))}</ul>}
      <form onSubmit={(e) => void add(e)}>
        <label>Numero di telefono<input name="number" type="tel" required maxLength={30} autoComplete="off" /></label>
        <label>Motivo<select name="reason">{Object.entries(REASON_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <button>Aggiungi il numero</button>
      </form>
    </section>
  )
}
