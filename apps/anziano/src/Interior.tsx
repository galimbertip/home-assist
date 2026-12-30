import { useState } from 'react'
import { ApiError, type HomeState, type Outcome, call } from '@home-assist/db'
import type { View } from './App.tsx'
import { db, localDevice } from './lib.ts'
import { Big, Page, useSpoken } from './parts.tsx'

type Result = Extract<Outcome, 'movement' | 'no_movement' | 'not_verifiable'>
const TEXT: Record<Result, string> = {
  movement: 'Movimento rilevato.',
  no_movement: 'Movimento non rilevato. Può capitare se riposa o è in un’altra stanza.',
  not_verifiable: 'Non è possibile verificare.',
}
const REASON: Record<string, string> = {
  consent_missing: 'Serve prima il suo consenso.',
  camera_missing: 'La camera interna non è collegata.',
  wrong_device: 'La camera interna è su un altro dispositivo.',
  zone_not_allowed: 'La camera interna si trova in una stanza esclusa.',
  module_disabled: 'La camera interna non è inclusa.',
}

/** M0: esito scelto a mano. Questo file non apre MAI una camera. */
export function Interior({ home, go, back }: { home: HomeState; go: (v: View) => void; back: () => void }) {
  const [result, setResult] = useState<Result>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useSpoken(result && `Prova. ${TEXT[result]}`)

  async function simulate(outcome: Result) {
    setError('')
    setBusy(true)
    try {
      const [event] = await call<{ event_id: string }[]>(db, 'start_check', { p_role: 'interior', p_device: localDevice.get() })
      await call(db, 'finish_check', { p_event: event.event_id, p_outcome: outcome })
      setResult(outcome)
    } catch (e) {
      setError((e instanceof ApiError && REASON[e.message]) || 'Non è possibile verificare. Riprovi più tardi.')
    } finally {
      setBusy(false)
    }
  }

  if (!home.household.interior_module_enabled)
    return (
      <Page title="Camera interna" back={back}>
        <div className="card"><h2>Spenta</h2><p>Questa funzione non è attiva nella sua casa.</p></div>
      </Page>
    )
  return (
    <Page title="Camera interna" back={back}>
      <div className="card"><h2>Spenta</h2><p>Si usa solo quando lo chiede lei. Non registra e non salva immagini.</p></div>
      {!home.consents.interior ? (
        <Big tone="teal" onClick={() => go('settings:interior')}>Decidi se usarla</Big>
      ) : result ? (
        <div className="card amber" role="status"><h2>{TEXT[result]}</h2><p>Risultato di prova: la camera non si è accesa.</p></div>
      ) : (
        <section className="card amber stack">
          <h2>Prova senza camera</h2>
          <p>Scelga il risultato da mostrare.</p>
          <Big tone="plain" disabled={busy} onClick={() => void simulate('movement')}>Movimento</Big>
          <Big tone="plain" disabled={busy} onClick={() => void simulate('no_movement')}>Nessun movimento</Big>
          <Big tone="plain" disabled={busy} onClick={() => void simulate('not_verifiable')}>Non verificabile</Big>
        </section>
      )}
      {error && <p className="error" role="alert">{error}</p>}
    </Page>
  )
}
