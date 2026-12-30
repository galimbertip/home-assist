import { useCallback, useEffect, useState } from 'react'
import { type HomeState, type PhotoSettings, call } from '@home-assist/db'
import { db } from './lib.ts'
import { Big } from './parts.tsx'

/** Cambiare questa versione quando cambia il testo del consenso. */
const CONSENT_VERSION = 'm2a-2026-12-30'

/** Consenso separato: scattare una foto non autorizza a mandarla. */
export function PhotoSharing({ home }: { home: HomeState }) {
  const [settings, setSettings] = useState<PhotoSettings>()
  const [error, setError] = useState('')
  const refresh = useCallback(async () => {
    try { setSettings((await call<PhotoSettings[]>(db, 'photo_settings'))[0]) } catch { setError('Non riesco a leggere le impostazioni.') }
  }, [])
  useEffect(() => { void refresh() }, [refresh])

  async function run(fn: string, args: object = {}) {
    setError('')
    try { await call(db, fn, args); await refresh() } catch { setError('Non ha funzionato. Riprovi.') }
  }
  const choose = (id: string | null) => void run('set_photo_consent', { p_recipient: id, p_text_version: CONSENT_VERSION })
  if (!settings) return error ? <p className="error" role="alert">{error}</p> : null
  return (
    <section className={`card stack ${settings.recipient_id ? 'mint' : ''}`}>
      <h2>{settings.recipient_id ? `Può mandare la foto a ${settings.recipient_name}` : 'Vuole poter mandare la foto a un familiare?'}</h2>
      <p>La foto parte solo se lei preme “Chiedi a…”. La vede solo la persona che sceglie, poi si cancella da sola.</p>
      <p>Chi la riceve potrebbe farne una copia.</p>
      {settings.recipient_id
        ? <Big tone="plain" onClick={() => choose(null)}>Non mandare più foto</Big>
        : home.members.filter((m) => m.role === 'family').map((m) => (
          <Big key={m.user_id} tone="teal" onClick={() => choose(m.user_id)}>Sì, a {m.display_name}</Big>
        ))}
      {settings.recipient_id && <label>Dopo quanto si cancella la foto?
        <select value={settings.retention_hours} onChange={(e) => void run('set_photo_retention', { p_hours: Number(e.target.value) })}>
          <option value={1}>1 ora</option><option value={24}>24 ore</option>
        </select>
      </label>}
      {settings.stored_photos > 0 && <Big tone="plain" onClick={() => void run('delete_photos')}>Cancella subito le foto inviate</Big>}
      {error && <p className="error" role="alert">{error}</p>}
    </section>
  )
}
