import { useCallback, useEffect, useRef, useState } from 'react'
import { type HomeState, call } from '@home-assist/db'
import type { CallBoard, CallView } from '@home-assist/db/calls'
import { calls, chime, db, localDevice, speak } from './lib.ts'
import { Big, CameraOn, Page, useSpoken } from './parts.tsx'

/** Cambiare questa versione quando cambia il testo del consenso. */
const CONSENT_VERSION = 'm4a-2026-12-30'

export function useCallBoard(enabled: boolean) {
  const [board, setBoard] = useState<CallBoard>()
  const [failed, setFailed] = useState(false)
  const refresh = useCallback(async () => {
    try { setBoard(await call<CallBoard>(db, 'call_board')); setFailed(false) } catch { setFailed(true) }
  }, [])
  useEffect(() => { if (enabled) void refresh() }, [enabled, refresh])
  return { board, failed, refresh }
}

/** La camera della chiamata non è mai quella della porta né quella interna. Nel dubbio, solo audio. */
export async function callCamera(cameras: HomeState['cameras']) {
  if (!cameras.length) return { video: { facingMode: 'user' }, allowed: () => true }
  const reserved = cameras.map((c) => c.media_device_id)
  const found = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
  const here = cameras.filter((c) => c.device_id === localDevice.get())
  const recognised = found.every((d) => d.deviceId) && here.every((c) => found.some((d) => d.deviceId === c.media_device_id))
  const free = found.filter((d) => !reserved.includes(d.deviceId))
  if (!recognised || !free.length) return null
  const id = (free.find((d) => /front|anterior|user|facetime|integrat/i.test(d.label)) ?? free[0]!).deviceId
  return { video: { deviceId: { exact: id } }, allowed: (used?: string) => used === id }
}

export function CallFamily({ state, back }: { state: ReturnType<typeof useCallBoard>; back: () => void }) {
  const { board, failed, refresh } = state
  const [settings, setSettings] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => { window.scrollTo(0, 0) }, [settings])
  async function run(fn: string, args: object = {}) {
    setError('')
    try { await call(db, fn, args); await refresh() } catch { setError('Non ha funzionato. Riprovi.') }
  }
  if (!board) return (
    <Page title="Chiama famiglia" back={back}>
      <p role="status">{failed ? 'Non riesco a collegarmi. Per parlare con la famiglia usi il telefono.' : 'Un momento…'}</p>
    </Page>
  )
  const ready = board.people.filter((p) => p.allowed)
  if (board.consent && ready.length > 0 && !settings) return (
    <Page title="Chi vuole chiamare?" back={back}>
      {ready.map((p) => <Big key={p.user_id} tone="mint" onClick={() => void calls.start(p.user_id, p.name)}>Chiama {p.name}</Big>)}
      <p>Si accende il microfono. La camera resta spenta finché non lo chiede lei.</p>
      <Big tone="plain" onClick={() => setSettings(true)}>Chi può chiamarmi</Big>
    </Page>
  )
  return (
    <Page title="Chiamate con la famiglia" back={settings ? () => setSettings(false) : back}>
      <section className={`card stack ${board.consent ? 'mint' : ''}`}>
        <h2>{board.consent ? 'Lei ha dato il consenso' : 'Vuole parlare con la famiglia da qui?'}</h2>
        <p>Le persone che sceglie possono chiamarla. Nessuna chiamata parte se lei non preme “Rispondi”.</p>
        <p>La camera si accende solo se preme “Mostrami”. Le chiamate non vengono registrate.</p>
        <p>Può cambiare idea quando vuole.</p>
        {board.consent
          ? <Big tone="plain" onClick={() => void run('set_call_consent', { p_granted: false, p_text_version: CONSENT_VERSION })}>Ritiro il consenso</Big>
          : <Big tone="teal" onClick={() => void run('set_call_consent', { p_granted: true, p_text_version: CONSENT_VERSION })}>Sì, acconsento</Big>}
      </section>
      {error && <p className="error" role="alert">{error}</p>}
      {board.consent && <section className="card stack">
        <h2>Con chi vuole parlare?</h2>
        {board.people.map((p) => (
          <label className="check" key={p.user_id}>
            <input type="checkbox" checked={p.chosen} onChange={() => { setSettings(true); void run('set_call_access', { p_user: p.user_id, p_allowed: !p.chosen }) }} />
            {p.name}
          </label>
        ))}
        {!board.people.length && <p>Nessun familiare è ancora collegato.</p>}
        {ready.length > 0 && <Big tone="teal" onClick={() => setSettings(false)}>Va bene così</Big>}
      </section>}
      <section className="card stack">
        <h2>Ultime chiamate</h2>
        {board.calls.length ? <ul>{board.calls.map((c) => (
          <li key={c.id}>{c.name}, {new Date(c.created_at).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })}: {
            c.seconds === null ? 'senza risposta' : c.seconds < 60 ? 'meno di un minuto' : `${Math.round(c.seconds / 60)} min`}</li>
        ))}</ul> : <p>Nessuna.</p>}
        <label>Per quanto tempo tenere questo elenco?
          <select value={board.days} onChange={(e) => void run('set_call_days', { p_days: Number(e.target.value) })}>
            <option value={7}>7 giorni</option><option value={30}>30 giorni</option>
          </select>
        </label>
        {board.calls.length > 0 && <Big tone="plain" onClick={() => void run('delete_calls')}>Cancella l’elenco</Big>}
      </section>
    </Page>
  )
}

function ended(v: CallView) {
  const phone = `Se vuole parlare con ${v.name}, usi il telefono.`
  switch (v.reason) {
    case 'hangup': return ['Chiamata chiusa', 'Microfono e camera sono spenti.']
    case 'cancelled': return v.incoming ? [`${v.name} ha chiamato`, 'La chiamata è finita prima della risposta.'] : ['Chiamata annullata', 'Il microfono è spento.']
    case 'missed': return v.incoming ? [`${v.name} ha chiamato`, 'Può richiamare da “Chiama famiglia” o con il telefono.']
      : [`${v.name} non risponde`, `Chiami ${v.name} con il telefono.`]
    case 'declined': return [`${v.name} non può rispondere`, phone]
    case 'lost': return ['La chiamata si è interrotta', `Microfono e camera sono spenti. ${phone}`]
    case 'time_limit': return ['La chiamata si è chiusa', 'Dura al massimo 30 minuti. Microfono e camera sono spenti.']
    case 'revoked': return ['Chiamata chiusa', 'Il consenso è stato ritirato. Microfono e camera sono spenti.']
    case 'microphone': return ['Il microfono non funziona', `Il browser non ha il permesso di usarlo. ${phone}`]
    case 'busy': return ['C’è già una chiamata', 'Aspetti un momento e riprovi.']
    case 'call_ended': return ['La chiamata è già finita', phone]
    default: return ['Non riesco a chiamare', phone]
  }
}

/** Copre le altre schermate finché la chiamata non è chiusa. */
export function CallScreen({ view: v }: { view: CallView }) {
  const [title, detail] = v.phase === 'ended' ? ended(v) : ['', '']
  useSpoken(v.phase === 'ended' ? `${title}. ${detail}` : v.ending ? 'La chiamata si chiuderà tra meno di due minuti.' : undefined)
  const ringing = v.phase === 'incoming'
  useEffect(() => {
    if (!ringing) return
    chime()
    const voice = setTimeout(() => speak(`${v.name} la sta chiamando.`), 1200)
    const t = setInterval(chime, 4000)
    return () => { clearTimeout(voice); clearInterval(t); window.speechSynthesis?.cancel() }
  }, [ringing, v.name])
  const over = v.phase === 'ended'
  useEffect(() => {
    if (!over) return
    const t = setTimeout(calls.dismiss, 60_000)
    return () => clearTimeout(t)
  }, [over])

  if (v.phase === 'ended') return (
    <Page title={title!}>
      <p className="card" role="status">{detail}</p>
      <Big tone="teal" onClick={calls.dismiss}>Va bene</Big>
    </Page>
  )
  if (v.phase === 'incoming') return (
    <Page title={`${v.name} la sta chiamando`}>
      <Big tone="teal" onClick={() => void calls.answer()} hint="Si accende il microfono, non la camera">Rispondi</Big>
      <Big tone="plain" onClick={calls.hangup}>Non ora</Big>
    </Page>
  )
  if (v.phase !== 'talking') return (
    <Page title={v.phase === 'dialing' ? `Chiamo ${v.name}…` : 'Un momento…'}>
      <p className="card" role="status">{v.phase === 'dialing' && v.notified === false
        ? `${v.name} non riceve notifiche e potrebbe non accorgersene. Se ha fretta, usi il telefono.` : 'Il microfono è acceso. La camera è spenta.'}</p>
      <Big tone="sos" onClick={calls.hangup}>Chiudi</Big>
    </Page>
  )
  return (
    <Page title={`Parla con ${v.name}`}>
      <Media view={v} />
      {v.camera === 'on' ? <CameraOn /> : <p role="status">Microfono acceso, camera spenta.</p>}
      {v.camera === 'unavailable' && <p className="card amber" role="alert">Non c’è una camera adatta alla chiamata. Può continuare a parlare.</p>}
      {v.ending && <p className="card amber" role="status">La chiamata si chiuderà tra meno di due minuti.</p>}
      {v.camera === 'on'
        ? <Big tone="plain" onClick={() => void calls.setCamera(false)}>Spegni la camera</Big>
        : <Big tone="blue" onClick={() => void calls.setCamera(true)} hint={`${v.name} potrà vederla`}>Mostrami</Big>}
      <Big tone="sos" onClick={calls.hangup}>Chiudi la chiamata</Big>
    </Page>
  )
}

function Media({ view }: { view: CallView }) {
  const audio = useRef<HTMLAudioElement>(null)
  useEffect(() => { audio.current!.srcObject = view.remote ?? null }, [view.remote])
  return <div className="call">
    <audio ref={audio} autoPlay />
    {view.remoteVideo && <Video stream={view.remote} label={`Video di ${view.name}`} />}
    {view.mine && <Video stream={view.mine} label="Come la vedono" small />}
  </div>
}
function Video({ stream, label, small }: { stream?: MediaStream; label: string; small?: boolean }) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => { ref.current!.srcObject = stream ?? null }, [stream])
  return <video ref={ref} className={small ? 'small' : ''} aria-label={label} autoPlay playsInline muted />
}
