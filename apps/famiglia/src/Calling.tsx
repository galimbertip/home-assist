import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import { call } from '@home-assist/db'
import type { CallBoard, CallView, Calls } from '@home-assist/db/calls'
import { chime } from '@home-assist/db/chime'

export function Calling({ db, calls, elder }: { db: SupabaseClient; calls: Calls; elder: string }) {
  const view = useSyncExternalStore(calls.subscribe, calls.get)
  const [board, setBoard] = useState<CallBoard>()
  const [error, setError] = useState('')
  const refresh = useCallback(async () => {
    try { setBoard(await call<CallBoard>(db, 'call_board')); setError('') } catch { setError('Chiamate non aggiornate: collegamento assente.') }
  }, [db])
  useEffect(() => calls.watch(), [calls])
  const live = view.phase !== 'idle' && view.phase !== 'ended'
  useEffect(() => { if (!live) void refresh() }, [live, refresh])
  useEffect(() => {
    const now = () => { if (document.visibilityState === 'visible') void refresh() }
    const t = setInterval(now, 60_000)
    document.addEventListener('visibilitychange', now)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', now) }
  }, [refresh])

  const person = board?.people[0]
  return (
    <section className="calling">
      <h2>Chiamate</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {person?.allowed ? <>
        <p className="note">{elder} sente la chiamata solo se l’app è aperta sul suo dispositivo, e decide se rispondere. Per le urgenze usi il telefono.</p>
        <div className="buttons"><button className="primary" onClick={() => void calls.start(person.user_id, person.name)}>Chiama {elder}</button></div>
      </> : board && <p>Può chiamare solo se {elder} dà il consenso e la sceglie, da “Chiama famiglia”.</p>}
      {!!board?.calls.length && <ul>{board.calls.map((c) => (
        <li key={c.id}>{new Date(c.created_at).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })} · {c.outgoing ? 'fatta' : 'ricevuta'} · {
          c.seconds === null ? 'senza risposta' : c.seconds < 60 ? 'meno di un minuto' : `${Math.round(c.seconds / 60)} min`}</li>
      ))}</ul>}
      {view.phase !== 'idle' && <CallDialog view={view} calls={calls} />}
    </section>
  )
}

function ended(v: CallView) {
  switch (v.reason) {
    case 'hangup': return 'Chiamata chiusa.'
    case 'cancelled': return v.incoming ? `${v.name} ha chiamato. Può richiamare.` : 'Chiamata annullata.'
    case 'missed': return v.incoming ? `${v.name} ha chiamato. Può richiamare.` : `${v.name} non risponde. Provi con il telefono.`
    case 'declined': return `${v.name} non può rispondere adesso.`
    case 'lost': return `La chiamata si è interrotta. Provi con il telefono.`
    case 'time_limit': return 'La chiamata si è chiusa: dura al massimo 30 minuti.'
    case 'revoked': return `${v.name} ha ritirato il consenso alle chiamate.`
    case 'microphone': return 'Il browser non ha il permesso di usare il microfono.'
    case 'busy': return `${v.name} è già in chiamata. Riprovi tra poco.`
    case 'too_many_calls': return 'Troppe chiamate nell’ultima ora. Usi il telefono.'
    case 'not_allowed': return `${v.name} non ha dato il consenso alle chiamate.`
    default: return 'Chiamata non riuscita. Provi con il telefono.'
  }
}

function CallDialog({ view: v, calls }: { view: CallView; calls: Calls }) {
  const box = useRef<HTMLDialogElement>(null)
  const audio = useRef<HTMLAudioElement>(null)
  useEffect(() => { box.current!.showModal() }, [])
  useEffect(() => { audio.current!.srcObject = v.remote ?? null }, [v.remote])
  const ringing = v.phase === 'incoming'
  useEffect(() => {
    if (!ringing) return
    chime()
    const t = setInterval(chime, 4000)
    return () => clearInterval(t)
  }, [ringing])
  const title = { idle: '', dialing: `Chiamo ${v.name}…`, incoming: `${v.name} la sta chiamando`, connecting: 'Collegamento…', talking: `In chiamata con ${v.name}`, ended: 'Chiamata' }[v.phase]
  return (
    <dialog ref={box} className="call" aria-labelledby="call-title" onCancel={(e) => e.preventDefault()}>
      <h2 id="call-title">{title}</h2>
      <audio ref={audio} autoPlay />
      <div className="videos">
        {v.remoteVideo && <Video stream={v.remote} label={`Video di ${v.name}`} />}
        {v.mine && <Video stream={v.mine} label="Il suo video" small />}
      </div>
      {v.phase === 'ended' && <p role="status">{ended(v)}</p>}
      {v.phase === 'talking' && <p role="status">{v.camera === 'on' ? <strong>Camera attiva. Microfono acceso.</strong> : 'Microfono acceso, camera spenta.'}
        {!v.remoteVideo && ` ${v.name} decide se mostrarsi.`}</p>}
      {v.camera === 'unavailable' && <p role="alert">Camera non disponibile.</p>}
      {v.ending && <p role="status">La chiamata si chiuderà tra meno di due minuti.</p>}
      <div className="buttons">
        {v.phase === 'incoming' && <button className="primary" onClick={() => void calls.answer()}>Rispondi</button>}
        {v.phase === 'talking' && <button onClick={() => void calls.setCamera(v.camera !== 'on')}>{v.camera === 'on' ? 'Spegni la camera' : 'Accendi la camera'}</button>}
        {v.phase === 'ended' ? <button className="primary" onClick={calls.dismiss}>Va bene</button>
          : <button className="stop" onClick={calls.hangup}>{v.phase === 'incoming' ? 'Non ora' : 'Chiudi'}</button>}
      </div>
    </dialog>
  )
}
function Video({ stream, label, small }: { stream?: MediaStream; label: string; small?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => { ref.current!.srcObject = stream ?? null }, [stream])
  return <video ref={ref} className={small ? 'small' : ''} aria-label={label} autoPlay playsInline muted />
}
