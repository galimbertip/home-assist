import { useEffect, useState } from 'react'
import { ApiError, type DueReminder, type HomeState, type ReminderBoard, type ReminderKind, call, daysText, timeText } from '@home-assist/db'
import type { View } from './App.tsx'
import { chime, db, speak } from './lib.ts'
import { Big, Page, useSpoken } from './parts.tsx'

const TEXT: Record<ReminderKind, { title: string; ask: string; yes: string }> = {
  medicine: { title: 'È ora della medicina', ask: 'L’ha presa?', yes: 'Sì, presa' },
  meal: { title: 'È ora di mangiare', ask: 'Ha mangiato?', yes: 'Sì, ho mangiato' },
}
const REPEAT_MS = 5 * 60_000
const LATE = 'Il tempo per rispondere è passato.'
const DOUBT: Record<ReminderKind, string> = {
  medicine: 'Se ha un dubbio sulla medicina, senta la famiglia o il medico.',
  meal: 'Se ha bisogno di qualcosa, senta la famiglia.',
}

export function ReminderPrompt({ item, open, hold, refresh, go, done }: {
  item: DueReminder; open: boolean; hold: (i: DueReminder | undefined) => void
  refresh: () => Promise<void>; go: (v: View) => void; done: () => void
}) {
  const [stored, setStep] = useState<'ask' | 'confirmed' | 'snoozed' | 'late'>('ask')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const text = TEXT[item.kind]
  // Se per il database il tempo è passato (es. tablet sospeso), l'invito sparisce comunque.
  const step = stored === 'ask' && !open && !busy ? 'late' : stored
  const asking = step === 'ask'

  // Resta su questo promemoria anche se l'elenco cambia mentre si risponde.
  useEffect(() => hold(item), [hold, item])
  useEffect(() => {
    if (document.visibilityState === 'visible')
      void call(db, 'mark_reminder_shown', { p_id: item.id }).catch(() => {})
  }, [item.id])
  useEffect(() => {
    if (!asking) return
    const play = () => { chime(); setTimeout(() => speak(`${text.title}. ${item.name}. ${text.ask}`), 1000) }
    play()
    const t = setInterval(play, REPEAT_MS)
    return () => { clearInterval(t); window.speechSynthesis?.cancel() }
  }, [asking, item.name, text])
  const [secondsLeft] = useState(item.seconds_left)
  useEffect(() => {
    if (!asking) return
    const t = setTimeout(() => setStep('late'), secondsLeft * 1000)
    return () => clearTimeout(t)
  }, [asking, secondsLeft])
  // Torna da solo alla home; l'avviso di ritardo resta finché non viene letto.
  useEffect(() => {
    if (step !== 'confirmed' && step !== 'snoozed') return
    const t = setTimeout(done, 60_000)
    return () => clearTimeout(t)
  }, [step, done])
  useSpoken(step === 'late' ? DOUBT[item.kind] : step === 'confirmed' ? 'Va bene, l’ho segnato.' : undefined)

  async function send(fn: string, next: typeof stored) {
    setBusy(true); setError(false)
    try {
      await call(db, fn, { p_id: item.id })
      setStep(next)
    } catch (e) {
      if (e instanceof ApiError && e.message === 'reminder_closed') setStep('late')
      else setError(true)
    } finally { setBusy(false) }
  }

  if (step === 'late')
    return (
      <Page title={item.name}>
        <div className="card amber" role="status"><h2>{LATE}</h2><p>{DOUBT[item.kind]}</p></div>
        <Big tone="plain" onClick={done}>Ho capito</Big>
      </Page>
    )
  if (step === 'confirmed')
    return (
      <Page title="Va bene, l’ho segnato">
        <div className="card mint" role="status"><h2>{item.name}</h2><p>Ha risposto: “{text.yes}”.</p></div>
        {error && <p className="error" role="alert">Non ha funzionato. Riprovi.</p>}
        <Big tone="teal" onClick={done}>Bene</Big>
        <Big tone="plain" disabled={busy} onClick={() => void undo()}>Ho sbagliato, annulla</Big>
      </Page>
    )
  if (step === 'snoozed')
    return (
      <Page title="Va bene, più tardi">
        <div className="card" role="status"><h2>{item.name}</h2><p>Glielo ricordo tra 15 minuti.</p></div>
        <Big tone="teal" onClick={done}>Bene</Big>
      </Page>
    )
  return (
    <Page title={text.title}>
      <div className="card"><h2>{item.name}</h2><p>Previsto alle {timeText(item.due_at)}. {text.ask}</p></div>
      {error && <p className="error" role="alert">Non sono riuscito a segnarlo. Riprovi.</p>}
      <Big tone="teal" disabled={busy} onClick={() => void send('confirm_reminder', 'confirmed')}>{text.yes}</Big>
      {item.can_snooze && <Big tone="plain" disabled={busy} onClick={() => void send('snooze_reminder', 'snoozed')}>No, dopo</Big>}
      <div className="pair">
        <Big tone="blue" onClick={() => go('door')}>Chi è alla porta?</Big>
        <Big tone="amber" onClick={() => go('scam')}>È una truffa?</Big>
        <Big tone="sos" onClick={() => go('sos')} hint="Funzione di prova">SOS</Big>
      </div>
    </Page>
  )

  /** Dopo l'annullamento decide il database se c'è ancora tempo per chiedere. */
  async function undo() {
    setBusy(true); setError(false)
    try {
      await call(db, 'undo_reminder', { p_id: item.id })
      await refresh()
      setStep('ask')
    } catch { setError(true) }
    finally { setBusy(false) }
  }
}

/** Cambiare questa versione quando cambia il testo del consenso. */
const CONSENT_VERSION = 'm1-2026-12-30'

export function Reminders({ home, board, refresh, back }: {
  home: HomeState; board?: ReminderBoard; refresh: () => Promise<void>; back: () => void
}) {
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  if (!board) return <Page title="Promemoria" back={back}><p>Un momento…</p></Page>

  async function run(fn: string, args: object = {}) {
    setError('')
    try { await call(db, fn, args); await refresh() } catch { setError('Non ha funzionato. Riprovi.') }
  }
  const consent = (granted: boolean) => void run('set_reminder_consent', { p_granted: granted, p_text_version: CONSENT_VERSION })
  return (
    <Page title="Promemoria" back={back}>
      <section className={`card stack ${board.consent ? 'mint' : ''}`}>
        <h2>{board.consent ? 'Lei ha dato il consenso' : 'Vuole i promemoria?'}</h2>
        <p>La famiglia può impostare promemoria per medicine e pasti. Questi dati riguardano la sua salute: decide lei chi li vede.</p>
        <p>L’app ricorda soltanto. Tenga il tablet acceso, in carica e con l’app aperta.</p>
        <p>Può cambiare idea quando vuole.</p>
        {board.consent ? <Big tone="plain" onClick={() => consent(false)}>Ritiro il consenso</Big>
          : <Big tone="teal" onClick={() => consent(true)}>Sì, acconsento</Big>}
      </section>
      {error && <p className="error" role="alert">{error}</p>}
      {board.consent && <section className="card stack">
        <h2>Chi può impostarli e vedere le risposte?</h2>
        {home.members.filter((m) => m.role === 'family').map((m) => {
          const on = board.viewers.includes(m.user_id)
          return (
            <label className="check" key={m.user_id}>
              <input type="checkbox" checked={on} onChange={() => void run('set_reminder_access', { p_user: m.user_id, p_can_view: !on })} />
              {m.display_name}
            </label>
          )
        })}
      </section>}
      <section className="card">
        <h2>I suoi promemoria</h2>
        {board.reminders.length ? <ul>{board.reminders.map((r) => (
          <li key={r.id}><strong>{r.name}</strong>: {r.times.join(', ')}, {daysText(r.weekdays)}{!r.active && ' (in pausa)'}</li>
        ))}</ul> : <p>Nessuno.</p>}
      </section>
      <section className="card stack">
        <label>Per quanto tempo tenere le risposte?
          <select value={board.retention_days ?? 30} onChange={(e) => void run('set_reminder_retention', { p_days: Number(e.target.value) })}>
            <option value={1}>1 giorno</option><option value={7}>7 giorni</option><option value={30}>30 giorni</option>
          </select>
        </label>
        {confirm ? <>
          <p>Cancellare promemoria e risposte? Non si può annullare.</p>
          <Big tone="sos" onClick={() => { setConfirm(false); void run('delete_reminder_data') }}>Sì, cancella</Big>
          <Big tone="plain" onClick={() => setConfirm(false)}>No, lascia</Big>
        </> : <Big tone="plain" onClick={() => setConfirm(true)}>Cancella promemoria e risposte</Big>}
      </section>
    </Page>
  )
}
