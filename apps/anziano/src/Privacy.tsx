import { useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { type AccessRow, ApiError, CAMERA_LABEL, type CameraRole, type HomeState, ROOM_LABEL, type Room, call } from '@home-assist/db'
import type { View } from './App.tsx'
import { findCameras } from './camera.ts'
import { db, localDevice } from './lib.ts'
import { PhotoSharing } from './PhotoSharing.tsx'
import { Big, CameraOn, Page } from './parts.tsx'

/** Cambiare questa versione quando cambia il testo del consenso. */
const CONSENT_VERSION = 'm2a-2026-12-30'
const CONSENT_TEXT: Record<CameraRole, string> = {
  door: 'La camera porta scatta una sola foto quando lei preme “Chi è alla porta?”. Poi si spegne. La foto non viene salvata, a meno che lei non scelga di mandarla a un familiare.',
  interior: 'La camera interna serve a vedere se c’è movimento, solo quando lo chiede lei. In questa versione è una prova e non si accende. Resta solo il risultato.',
}

export function Privacy({ home, go, back }: { home: HomeState; go: (v: View) => void; back: () => void }) {
  const [log, setLog] = useState<AccessRow[]>()
  const [confirm, setConfirm] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    void db.from('access_log').select('*').order('id', { ascending: false }).limit(10)
      .then(({ data, error }) => (error ? setError('Non riesco a leggere il registro.') : setLog(data as AccessRow[])))
  }, [])

  async function deleteAll() {
    try {
      await call(db, 'delete_household')
      await db.auth.signOut({ scope: 'local' })
      localStorage.clear()
      location.reload()
    } catch { setError('Non sono riuscito a cancellare. Riprovi.') }
  }
  return (
    <Page title="Camere e privacy" back={back}>
      <Big tone="blue" onClick={() => go('settings:door')} hint={home.consents.door ? 'Consenso dato' : 'Consenso non dato'}>Camera porta</Big>
      <Big tone="blue" onClick={() => go('settings:interior')} hint={home.consents.interior ? 'Consenso dato' : 'Consenso non dato'}>Camera interna</Big>
      <section className="card">
        <h2>Chi ha guardato</h2>
        {log?.length ? <ul>{log.map((r) => (
          <li key={r.id}>{r.viewer_name}: {r.area === 'photo' ? 'foto della porta' : r.camera_role ? CAMERA_LABEL[r.camera_role].toLowerCase() : 'promemoria'}, {new Date(r.created_at).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })}</li>
        ))}</ul> : <p>{log ? 'Nessuno.' : 'Un momento…'}</p>}
      </section>
      {error && <p className="error" role="alert">{error}</p>}
      {confirm ? (
        <section className="card rose stack">
          <h2>Cancellare tutto?</h2>
          <p>Si cancellano casa, consensi, camere, eventi, foto, promemoria, chiamate, messaggi e avvisi sulle telefonate, anche per la famiglia. Non si può annullare.</p>
          <Big tone="sos" onClick={() => void deleteAll()}>Sì, cancella tutto</Big>
          <Big tone="plain" onClick={() => setConfirm(false)}>No, lascia tutto</Big>
        </section>
      ) : <Big tone="plain" onClick={() => setConfirm(true)}>Cancella tutti i dati</Big>}
    </Page>
  )
}

const ERROR: Record<string, string> = {
  camera_already_used: 'Questa camera ha già l’altro ruolo. Ne scelga una diversa.',
  zone_not_allowed: 'Questa stanza è esclusa.',
  consent_missing: 'Serve prima il suo consenso.',
}

export function CameraSettings({ role, home, reload, back, camera: covers }: {
  role: CameraRole; home: HomeState; reload: () => Promise<void>; back: () => void; camera: (on: boolean) => void
}) {
  const [found, setFound] = useState<MediaDeviceInfo[]>()
  const [cameraOn, setCameraOn] = useState(false)
  useEffect(() => { covers(cameraOn); return () => covers(false) }, [covers, cameraOn])
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const consent = home.consents[role]
  const camera = home.cameras.find((c) => c.role === role)
  const rooms = home.zones.filter((z) => z.allowed).map((z) => z.room)
  const [room, setRoom] = useState<Room>(camera?.room ?? (role === 'door' ? 'entrance' : 'living_room'))
  const [chosen, setChosen] = useState('')

  async function run(work: () => Promise<unknown>, ok = '') {
    setError(''); setMessage('')
    try {
      await work()
      await reload()
      setMessage(ok)
    } catch (e) {
      setError((e instanceof ApiError && ERROR[e.message]) || 'Non ha funzionato. Riprovi.')
    }
  }
  async function search() {
    flushSync(() => { setError(''); setCameraOn(true) }) // l'indicatore precede l'accensione
    try {
      const list = await findCameras()
      setFound(list)
      setChosen(list[0]?.deviceId ?? '')
    } catch { setError('Non trovo nessuna camera, o il browser non ha il permesso di usarla.') }
    finally { setCameraOn(false) }
  }
  const assign = () => run(async () => {
    let device = localDevice.get()
    const known = device && (await db.from('devices').select('id').eq('id', device)).data?.length
    if (!known) {
      device = await call<string>(db, 'register_device', { p_name: 'Dispositivo di casa' })
      localDevice.set(device)
    }
    await call(db, 'assign_camera', { p_role: role, p_device: device, p_media_device_id: chosen, p_room: room })
    setFound(undefined)
  }, 'Camera collegata.')

  return (
    <Page title={CAMERA_LABEL[role]} back={back}>
      <section className={`card stack ${consent ? 'mint' : ''}`}>
        <h2>{consent ? 'Lei ha dato il consenso' : 'Vuole usare questa camera?'}</h2>
        <p>{CONSENT_TEXT[role]}</p>
        <p>Può cambiare idea quando vuole.</p>
        {consent
          ? <Big tone="plain" onClick={() => void run(() => call(db, 'set_consent', { p_role: role, p_granted: false, p_text_version: CONSENT_VERSION }))}>Ritiro il consenso</Big>
          : <Big tone="teal" onClick={() => void run(() => call(db, 'set_consent', { p_role: role, p_granted: true, p_text_version: CONSENT_VERSION }))}>Sì, acconsento</Big>}
      </section>
      {cameraOn && <CameraOn />}
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {consent && <>
        <section className="card stack">
          <h2>{camera ? `Collegata: ${ROOM_LABEL[camera.room]}` : 'Non ancora collegata'}</h2>
          {!found ? <>
            <p>Per trovare le camere, una si accende per un istante. Non scatta foto.</p>
            <Big tone="plain" disabled={cameraOn} onClick={() => void search()}>Cerca le camere</Big>
          </> : <>
            <label>Quale camera?
              <select value={chosen} onChange={(e) => setChosen(e.target.value)}>
                {found.map((d, i) => <option key={d.deviceId} value={d.deviceId}>{d.label || `Camera ${i + 1}`}</option>)}
              </select>
            </label>
            <label>In quale stanza?
              <select value={room} onChange={(e) => setRoom(e.target.value as Room)}>
                {rooms.map((r) => <option key={r} value={r}>{ROOM_LABEL[r]}</option>)}
              </select>
            </label>
            <p>Bagno e camera da letto sono sempre esclusi.</p>
            <Big tone="teal" disabled={!chosen} onClick={() => void assign()}>Collega</Big>
          </>}
        </section>
        <section className="card stack">
          <h2>Chi può vedere i risultati?</h2>
          {home.members.filter((m) => m.role === 'family').map((m) => {
            const on = home.access.some((a) => a.user_id === m.user_id && a.camera_role === role)
            return (
              <label className="check" key={m.user_id}>
                <input type="checkbox" checked={on}
                  onChange={() => void run(() => call(db, 'set_camera_access', { p_user: m.user_id, p_role: role, p_can_view: !on }))} />
                {m.display_name}
              </label>
            )
          })}
        </section>
        {role === 'door' && <PhotoSharing home={home} />}
      </>}
      <section className="card stack">
        <label>Per quanto tempo tenere i risultati?
          <select value={home.retention[role]} onChange={(e) => void run(() => call(db, 'set_retention', { p_role: role, p_days: Number(e.target.value) }))}>
            <option value={1}>1 giorno</option><option value={7}>7 giorni</option><option value={30}>30 giorni</option>
          </select>
        </label>
        <Big tone="plain" onClick={() => void run(() => call(db, 'delete_events', { p_role: role }), 'Risultati cancellati.')}>Cancella i risultati</Big>
      </section>
    </Page>
  )
}
