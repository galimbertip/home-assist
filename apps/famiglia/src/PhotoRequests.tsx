import { useCallback, useEffect, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { type PhotoAnswer, type PhotoRequest, call, timeText } from '@home-assist/db'
import { disablePush, enablePush, pushEnabled, pushSupported } from './push.ts'

const ANSWER: Record<PhotoAnswer, string> = { known: 'La conosco', do_not_open: 'Non aprire', will_call: 'Ti chiamo' }

export function PhotoRequests({ db, elder, load }: { db: SupabaseClient; elder: string; load: (id: string) => Promise<Blob> }) {
  const [data, setData] = useState<{ chosen: boolean; requests: PhotoRequest[] }>()
  const [photo, setPhoto] = useState<{ id: string; url: string }>()
  const [push, setPush] = useState(false)
  const [error, setError] = useState('')

  const refresh = useCallback(async () => {
    try { setData(await call(db, 'my_photo_requests')) } catch { setError('Richieste non aggiornate: collegamento assente.') }
  }, [db])
  useEffect(() => {
    void refresh()
    void pushEnabled(db).then(setPush, () => {})
    const t = setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 5000)
    const now = () => { if (document.visibilityState === 'visible') void refresh() }
    document.addEventListener('visibilitychange', now)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', now) }
  }, [db, refresh])
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo.url) }, [photo])

  async function show(id: string) {
    setError('')
    try { setPhoto({ id, url: URL.createObjectURL(await load(id)) }); await refresh() } catch { setError('La foto non è più disponibile.') }
  }
  async function reply(id: string, answer: PhotoAnswer) {
    setError('')
    try { await call(db, 'answer_photo', { p_id: id, p_answer: answer }) } catch { setError(`Risposta non accettata: il tempo è scaduto. Telefoni a ${elder}.`) }
    await refresh()
  }
  async function togglePush() {
    setError('')
    try {
      if (push) await disablePush(db)
      else await enablePush(db)
      setPush(!push)
    } catch { setError('Notifiche non attivate: controlli il permesso nel browser.') }
  }

  if (!data || (!data.chosen && !data.requests.length)) return null
  const image = (r: PhotoRequest) => r.has_photo && (photo?.id === r.id
    ? <><img src={photo.url} alt="Foto della porta inviata dall’anziano" /><button onClick={() => setPhoto(undefined)}>Nascondi la foto</button></>
    : <button className="primary" onClick={() => void show(r.id)}>Mostra la foto</button>)
  const open = data.requests.filter((r) => !r.answer && r.seconds_left > 0)
  const past = data.requests.filter((r) => !open.includes(r))
  return (
    <section className="photos">
      <h2>Chi è alla porta?</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {open.map((r) => (
        <div className="open" key={r.id} role="status">
          <h3>{elder} chiede chi è alla porta</h3>
          <p>Restano circa {r.seconds_left} secondi per rispondere.</p>
          {image(r)}
          <div className="buttons">
            <button disabled={!r.opened} onClick={() => void reply(r.id, 'known')}>{ANSWER.known}</button>
            <button onClick={() => void reply(r.id, 'do_not_open')}>{ANSWER.do_not_open}</button>
            <button onClick={() => void reply(r.id, 'will_call')}>{ANSWER.will_call}</button>
          </div>
          <p>Se ha anche un piccolo dubbio, risponda “Non aprire” e telefoni.</p>
        </div>
      ))}
      {past.length > 0 && <ul>{past.map((r) => (
        <li key={r.id}>
          <p><strong>{timeText(r.sent_at)}</strong> · {r.answer
            ? `Ha risposto “${ANSWER[r.answer]}”. ${r.answer_seen ? `Il dispositivo di ${elder} ha ricevuto la risposta.` : `Risposta non ancora ricevuta: telefoni a ${elder}.`}`
            : `Nessuna risposta in tempo. Telefoni a ${elder}.`}</p>
          {image(r)}
        </li>
      ))}</ul>}
      {data.chosen && <>
        <p className="note">{elder} ha scelto lei per queste richieste. Le foto si cancellano entro 24 ore e ogni apertura compare nel registro di {elder}. Non le copi e non le inoltri.</p>
        {pushSupported() ? <div className="buttons"><button onClick={() => void togglePush()}>{push ? 'Disattiva le notifiche qui' : 'Attiva le notifiche su questo dispositivo'}</button></div>
          : <p className="note">Qui le notifiche non sono disponibili. Su iPhone aggiunga l’app alla schermata Home e la apra da lì.</p>}
      </>}
    </section>
  )
}
