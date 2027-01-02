import { useCallback, useEffect, useRef, useState } from 'react'
import { type MessageBoard, type PendingMessage, call } from '@home-assist/db'
import type { View } from './App.tsx'
import { canSpeak, chime, db, sendCallMe, speak } from './lib.ts'
import { Big, Page, useSpoken } from './parts.tsx'

/** Cambiare questa versione quando cambia il testo del consenso. */
const CONSENT_VERSION = 'm4b-2027-01-02'
const POLL_MS = 20_000
/** Di notte il messaggio compare senza suono né voce. */
const night = () => { const h = new Date().getHours(); return h >= 22 || h < 7 }
const when = (iso: string) => new Date(iso).toLocaleString('it-IT', { weekday: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' })

export function usePendingMessage(enabled: boolean) {
  const [message, setMessage] = useState<PendingMessage>()
  const latest = useRef(0)
  const refresh = useCallback(async () => {
    const mine = ++latest.current
    try {
      const [m] = await call<PendingMessage[]>(db, 'pending_message')
      if (mine === latest.current) setMessage((old) => (old?.id === m?.id ? old : m))
    } catch { /* si riprova al giro dopo */ }
  }, [])
  useEffect(() => {
    if (!enabled) return
    void refresh()
    const t = setInterval(() => void refresh(), POLL_MS)
    const visible = () => { if (document.visibilityState === 'visible') void refresh() }
    document.addEventListener('visibilitychange', visible)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', visible) }
  }, [enabled, refresh])
  return { message, refresh }
}

export function MessagePrompt({ item, hold, go, done }: {
  item: PendingMessage; hold: (m: PendingMessage | undefined) => void; go: (v: View) => void; done: () => void
}) {
  const [asked, setAsked] = useState<{ notified: boolean }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const read = useCallback(() => speak(`Messaggio da ${item.name}. ${item.body}`), [item])
  useEffect(() => {
    if (document.visibilityState === 'visible') void call(db, 'mark_message_shown', { p_id: item.id }).catch(() => {})
    if (night()) return
    chime()
    const t = setTimeout(read, 1000)
    return () => { clearTimeout(t); window.speechSynthesis?.cancel() }
  }, [item.id, read])
  const over = !!asked
  useEffect(() => {
    if (!over) return
    const t = setTimeout(done, 60_000)
    return () => clearTimeout(t)
  }, [over, done])
  const outcome = asked && (asked.notified
    ? `Ho chiesto a ${item.name} di chiamarla. Non so quando lo leggerà.`
    : `La richiesta è salvata, ma ${item.name} non riceve notifiche. Se ha fretta, usi il telefono.`)
  useSpoken(outcome)

  async function answer(callMe: boolean) {
    setBusy(true); setError(false)
    hold(item) // resta qui anche se nel frattempo l'elenco cambia
    try {
      await call(db, 'answer_message', { p_id: item.id, p_answer: callMe ? 'call_me' : 'read' })
      if (!callMe) return done()
      setAsked({ notified: await sendCallMe(item.id) })
    } catch { setError(true); hold(undefined) }
    setBusy(false)
  }
  if (outcome) return (
    <Page title={`Messaggio a ${item.name}`}>
      <p className="card" role="status">{outcome}</p>
      <Big tone="teal" onClick={done}>Va bene</Big>
    </Page>
  )
  return (
    <Page title={`Messaggio da ${item.name}`}>
      <p className="card message">{item.body}</p>
      <p>Arrivato {when(item.created_at)}</p>
      {error && <p className="error" role="alert">Non sono riuscito a rispondere. Riprovi.</p>}
      <Big tone="teal" disabled={busy} onClick={() => void answer(false)}>Ho letto</Big>
      <Big tone="mint" disabled={busy} onClick={() => void answer(true)} hint={`Lo chiede a ${item.name}`}>Chiamami</Big>
      {canSpeak() && <Big tone="plain" onClick={read}>Leggi ad alta voce</Big>}
      <div className="actions">
        <Big tone="blue" onClick={() => go('door')}>Chi è alla porta?</Big>
        <Big tone="amber" onClick={() => go('scam')}>È una truffa?</Big>
        <Big tone="sos" onClick={() => go('sos')} hint="Funzione di prova">SOS</Big>
      </div>
    </Page>
  )
}

export function Messages({ refreshPending, back }: { refreshPending: () => Promise<void>; back: () => void }) {
  const [board, setBoard] = useState<MessageBoard>()
  const [error, setError] = useState('')
  const refresh = useCallback(async () => {
    try { setBoard(await call<MessageBoard>(db, 'message_board')) } catch { setError('Non riesco a leggere i messaggi.') }
  }, [])
  useEffect(() => { void refresh() }, [refresh])
  async function run(fn: string, args: object = {}) {
    setError('')
    try { await call(db, fn, args); await Promise.all([refresh(), refreshPending()]) } catch { setError('Non ha funzionato. Riprovi.') }
  }
  return (
    <Page title="Messaggi" back={back}>
      {error && <p className="error" role="alert">{error}</p>}
      {!board ? !error && <p>Un momento…</p> : <>
        <section className="card stack">
          <h2>Chi può scriverle?</h2>
          <p>I messaggi compaiono su questo schermo e vengono letti ad alta voce, tranne di notte. Chi è in casa può sentirli.</p>
          <p>Chi scrive vede se lei ha letto. Può cambiare idea quando vuole.</p>
          {board.people.map((p) => (
            <label className="check" key={p.user_id}>
              <input type="checkbox" checked={p.allowed}
                onChange={() => void run('set_message_access', { p_user: p.user_id, p_allowed: !p.allowed, p_text_version: CONSENT_VERSION })} />
              {p.name}
            </label>
          ))}
          {!board.people.length && <p>Nessun familiare è ancora collegato.</p>}
        </section>
        <section className="card">
          <h2>Ultimi messaggi</h2>
          {board.messages.length ? <ul>{board.messages.map((m) => (
            <li key={m.id}><strong>{m.name}</strong>, {when(m.created_at)}: {m.body}</li>
          ))}</ul> : <p>Nessuno.</p>}
        </section>
        <section className="card stack">
          <label>Per quanto tempo tenerli?
            <select value={board.days} onChange={(e) => void run('set_message_days', { p_days: Number(e.target.value) })}>
              <option value={7}>7 giorni</option><option value={30}>30 giorni</option>
            </select>
          </label>
          {board.messages.length > 0 && <Big tone="plain" onClick={() => void run('delete_messages')}>Cancella i messaggi</Big>}
        </section>
      </>}
    </Page>
  )
}
