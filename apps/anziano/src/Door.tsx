import { useCallback, useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { ApiError, type HomeState, type Outcome, type PhotoAnswer, type PhotoSettings, call } from '@home-assist/db'
import type { View } from './App.tsx'
import { takePhoto, toJpeg } from './camera.ts'
import { db, localDevice, sendPhoto } from './lib.ts'
import { Big, CameraOn, Page, useSpoken } from './parts.tsx'
import { useIdle } from './useReminders.ts'

type Step =
  | { name: 'checking' } | { name: 'camera' }
  | { name: 'photo'; photo: HTMLCanvasElement; event: string }
  | { name: 'answer'; outcome: 'known_by_elder' | 'unsure' | 'help_requested'; saved: boolean }
  | { name: 'sending' } | { name: 'waiting'; id: string; notified: boolean }
  | { name: 'reply'; answer: PhotoAnswer | 'none' | 'not_sent' }
  | { name: 'failed'; reason: string }

const PHOTO_VISIBLE_MS = 120_000
const NEEDS_SETUP: Record<string, string> = {
  consent_missing: 'Prima serve il suo consenso per la camera porta.',
  camera_missing: 'La camera porta non è ancora collegata.',
  wrong_device: 'La camera porta è collegata a un altro dispositivo.',
  zone_not_allowed: 'La camera porta si trova in una stanza esclusa.',
}
const PRUDENT = 'Per ora non apra. Senta prima una persona di fiducia.'

export function Door({ home, go, back, camera }: { home: HomeState; go: (v: View) => void; back: () => void; camera: (on: boolean) => void }) {
  const [step, setStep] = useState<Step>({ name: 'checking' })
  const started = useRef(false)
  const [recipient, setRecipient] = useState<string | null>(null)
  useEffect(() => {
    call<PhotoSettings[]>(db, 'photo_settings').then(([s]) => setRecipient(s?.recipient_name ?? null), () => {})
  }, [])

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

  // Finché la camera porta è accesa niente deve coprire l'indicatore, nemmeno una chiamata.
  const on = step.name === 'camera'
  useEffect(() => { camera(on); return () => camera(false) }, [camera, on])

  // La foto non resta sullo schermo all'infinito.
  useEffect(() => {
    if (step.name !== 'photo') return
    const t = setTimeout(back, PHOTO_VISIBLE_MS)
    return () => clearTimeout(t)
  }, [step, back])

  // Mentre si aspetta la risposta non si torna alla home da soli.
  useIdle(['answer', 'reply', 'failed'].includes(step.name), back, step.name)

  // Chiede al database ogni 2 secondi; i 2 minuti li conta lui. Senza rete per 20 secondi, si arrende.
  const waitingId = step.name === 'waiting' ? step.id : undefined
  useEffect(() => {
    if (!waitingId) return
    let ended = false
    let lastOk = performance.now()
    const finish = (answer: PhotoAnswer | 'none') => { ended = true; setStep({ name: 'reply', answer }) }
    const poll = async () => {
      try {
        const [s] = await call<{ answer: PhotoAnswer | null; seconds_left: number }[]>(db, 'photo_review_status', { p_id: waitingId })
        if (ended) return
        lastOk = performance.now()
        if (s?.answer) finish(s.answer)
        else if (!s || s.seconds_left <= 0) finish('none')
      } catch { /* si riprova al giro dopo */ }
      if (!ended && performance.now() - lastOk > 20_000) finish('none')
    }
    const t = setInterval(() => { if (!ended) void poll() }, 2000)
    return () => { ended = true; clearInterval(t) }
  }, [waitingId])

  async function ask(event: string, photo: HTMLCanvasElement) {
    try {
      const jpeg = await toJpeg(photo)
      setStep({ name: 'sending' })
      const sent = await sendPhoto(event, jpeg)
      setStep({ name: 'waiting', ...sent })
    } catch {
      setStep({ name: 'reply', answer: 'not_sent' })
    }
  }

  async function answer(event: string, outcome: Extract<Outcome, 'known_by_elder' | 'unsure' | 'help_requested'>) {
    setStep({ name: 'answer', outcome, saved: true })
    await call(db, 'finish_check', { p_event: event, p_outcome: outcome })
      .catch(() => setStep({ name: 'answer', outcome, saved: false }))
  }

  const trusted = home.members.find((m) => m.role === 'family')?.display_name ?? 'la famiglia'
  const asked = recipient ?? trusted
  const reply = step.name === 'reply' ? {
    known: `${asked} dice che la conosce. Decida lei se aprire. Se ha un dubbio, non apra.`,
    do_not_open: `${asked} dice di non aprire.`,
    will_call: `${asked} sta per chiamarla. Intanto non apra.`,
    none: `Nessuna risposta. Per ora non apra. Chiami ${asked} con il telefono.`,
    not_sent: `Non sono riuscito a mandare la foto. Per ora non apra. Chiami ${asked} con il telefono.`,
  }[step.answer] : undefined
  const advice = step.name === 'answer' && (step.outcome === 'known_by_elder'
    ? 'Ha detto che la conosce. Decida lei se aprire. Se ha un dubbio, non apra.' : PRUDENT)
  useSpoken(step.name === 'photo' ? 'Ecco la foto. Conosce questa persona?'
    : step.name === 'failed' ? PRUDENT : step.name === 'waiting' ? `Ho mandato la foto a ${asked}. Intanto non apra.` : reply ?? (advice || undefined))

  if (step.name === 'checking') return <Page title="Chi è alla porta?"><p>Un momento…</p></Page>
  if (step.name === 'camera')
    return <Page title="Chi è alla porta?"><CameraOn /><p>Scatto una sola foto, poi la camera si spegne.</p></Page>
  if (step.name === 'sending')
    return <Page title="Un momento…"><p>Mando la foto a {asked}. Intanto non apra.</p></Page>
  if (step.name === 'waiting')
    return (
      <Page title={`Ho chiesto a ${asked}`} back={back}>
        <div className="card amber" role="status">
          <h2>Intanto non apra</h2>
          <p>{step.notified ? 'Aspetto la risposta per due minuti al massimo.'
            : `${asked} non riceve notifiche e potrebbe non accorgersene. Se può, telefoni.`}</p>
        </div>
      </Page>
    )
  if (step.name === 'reply')
    return (
      <Page title="Chi è alla porta?" back={back}>
        <div className={`card ${step.answer === 'known' ? 'mint' : step.answer === 'do_not_open' ? 'rose' : 'amber'}`} role="status">
          <h2>{reply}</h2>
        </div>
      </Page>
    )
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
            <p><strong>Nessuno è stato avvisato.</strong> Chiami {trusted} con il telefono.</p>}
          <p>La foto è stata eliminata.</p>
          {!step.saved && <p>Non sono riuscito a salvare la risposta.</p>}
        </div>
      </Page>
    )
  return (
    <Page title="Conosce questa persona?">
      <Photo canvas={step.photo} />
      <p>La camera è spenta. {recipient ? `La foto viene inviata solo se preme “Chiedi a ${recipient}”.` : 'La foto non viene salvata.'}</p>
      <Big tone="mint" onClick={() => void answer(step.event, 'known_by_elder')}>La conosco</Big>
      <Big tone="plain" onClick={() => void answer(step.event, 'unsure')}>Non sono sicuro</Big>
      {recipient
        ? <Big tone="teal" onClick={() => void ask(step.event, step.photo)} hint="Manda questa foto">Chiedi a {recipient}</Big>
        : <Big tone="teal" onClick={() => void answer(step.event, 'help_requested')}>Voglio sentire {trusted}</Big>}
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
