import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ApiError, type HomeState, type Outcome, call } from '@home-assist/db'
import type { View } from './App.tsx'
import { takePhoto } from './camera.ts'
import { db, localDevice } from './lib.ts'
import { Big, CameraOn, Page, useSpoken } from './parts.tsx'

type Step =
  | { name: 'checking' } | { name: 'camera' }
  | { name: 'photo'; photo: HTMLCanvasElement; event: string }
  | { name: 'answer'; outcome: 'known_by_elder' | 'unsure' | 'help_requested'; saved: boolean }
  | { name: 'failed'; reason: string }

const PHOTO_VISIBLE_MS = 120_000
const NEEDS_SETUP: Record<string, string> = {
  consent_missing: 'Prima serve il suo consenso per la camera porta.',
  camera_missing: 'La camera porta non è ancora collegata.',
  wrong_device: 'La camera porta è collegata a un altro dispositivo.',
  zone_not_allowed: 'La camera porta si trova in una stanza esclusa.',
}
const PRUDENT = 'Per ora non apra. Senta prima una persona di fiducia.'

export function Door({ home, go, back }: { home: HomeState; go: (v: View) => void; back: () => void }) {
  const [step, setStep] = useState<Step>({ name: 'checking' })
  const started = useRef(false)

  const start = useCallback(async () => {
    setStep({ name: 'checking' })
    let event: { event_id: string; media_device_id: string }
    try {
      // Il database autorizza prima, la camera si accende dopo.
      const rows = await call<typeof event[]>(db, 'start_check', { p_role: 'door', p_device: localDevice.get() })
      event = rows[0]
    } catch (e) {
      return setStep({ name: 'failed', reason: e instanceof ApiError ? e.message : 'offline' })
    }
    flushSync(() => setStep({ name: 'camera' })) // l'indicatore è sullo schermo prima dell'accensione
    try {
      const photo = await takePhoto(event.media_device_id)
      setStep({ name: 'photo', photo, event: event.event_id })
    } catch {
      setStep({ name: 'failed', reason: 'camera' })
      await call(db, 'finish_check', { p_event: event.event_id, p_outcome: 'camera_unavailable' }).catch(() => {})
    }
  }, [])
  useEffect(() => {
    if (started.current) return
    started.current = true
    void start()
  }, [start])

  // La foto non resta sullo schermo all'infinito.
  useEffect(() => {
    if (step.name !== 'photo') return
    const t = setTimeout(back, PHOTO_VISIBLE_MS)
    return () => clearTimeout(t)
  }, [step, back])

  async function answer(event: string, outcome: Extract<Outcome, 'known_by_elder' | 'unsure' | 'help_requested'>) {
    setStep({ name: 'answer', outcome, saved: true })
    await call(db, 'finish_check', { p_event: event, p_outcome: outcome })
      .catch(() => setStep({ name: 'answer', outcome, saved: false }))
  }

  const trusted = home.members.find((m) => m.role === 'family')?.display_name ?? 'la famiglia'
  const advice = step.name === 'answer' && (step.outcome === 'known_by_elder'
    ? 'Ha detto che la conosce. Decida lei se aprire. Se ha un dubbio, non apra.' : PRUDENT)
  useSpoken(step.name === 'photo' ? 'Ecco la foto. Conosce questa persona?'
    : step.name === 'failed' ? PRUDENT : advice || undefined)

  if (step.name === 'checking') return <Page title="Chi è alla porta?"><p>Un momento…</p></Page>
  if (step.name === 'camera')
    return <Page title="Chi è alla porta?"><CameraOn /><p>Scatto una sola foto, poi la camera si spegne.</p></Page>
  if (step.name === 'failed') {
    const setup = NEEDS_SETUP[step.reason]
    return (
      <Page title="Non posso mostrarle la porta" back={back}>
        <div className="card amber" role="status">
          <h2>{PRUDENT}</h2>
          <p>{setup ?? 'La camera o la rete non rispondono.'}</p>
        </div>
        {setup ? <Big tone="teal" onClick={() => go('settings:door')}>Sistema la camera porta</Big>
          : <Big tone="teal" onClick={() => void start()}>Riprova</Big>}
      </Page>
    )
  }
  if (step.name === 'answer')
    return (
      <Page title="Chi è alla porta?" back={back}>
        <div className={`card ${step.outcome === 'known_by_elder' ? 'mint' : 'amber'}`} role="status">
          <h2>{advice}</h2>
          {step.outcome === 'help_requested' &&
            <p>Questa è una prova: <strong>nessuno è stato avvisato.</strong> Chiami {trusted} con il telefono.</p>}
          <p>La foto è stata eliminata.</p>
          {!step.saved && <p>Non sono riuscito a salvare la risposta.</p>}
        </div>
      </Page>
    )
  return (
    <Page title="Conosce questa persona?">
      <Photo canvas={step.photo} />
      <p>La camera è spenta. La foto non viene salvata.</p>
      <Big tone="mint" onClick={() => void answer(step.event, 'known_by_elder')}>La conosco</Big>
      <Big tone="plain" onClick={() => void answer(step.event, 'unsure')}>Non sono sicuro</Big>
      <Big tone="teal" onClick={() => void answer(step.event, 'help_requested')}>Voglio sentire {trusted}</Big>
    </Page>
  )
}

function Photo({ canvas }: { canvas: HTMLCanvasElement }) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    canvas.setAttribute('role', 'img')
    canvas.setAttribute('aria-label', 'Foto appena scattata dalla camera porta')
    box.current!.replaceChildren(canvas)
    return () => { canvas.width = 0 } // svuota i pixel appena la foto non serve più
  }, [canvas])
  return <div className="photo" ref={box} />
}
