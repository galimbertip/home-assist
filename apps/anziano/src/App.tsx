import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { type CameraRole, type DueReminder, type HomeState, type PendingMessage, type ReminderBoard, call, loadHome, timeText } from '@home-assist/db'
import logo from '@home-assist/ui/logo.svg'
import { CallFamily, CallScreen, callCamera, useCallBoard } from './Calling.tsx'
import { Door } from './Door.tsx'
import { Interior } from './Interior.tsx'
import { MessagePrompt, Messages, usePendingMessage } from './Messages.tsx'
import { CameraSettings, Privacy } from './Privacy.tsx'
import { ReminderPrompt, Reminders } from './Reminders.tsx'
import { Scam } from './Scam.tsx'
import { calls, db, soundReady, speak } from './lib.ts'
import { Big, Page, useSpoken } from './parts.tsx'
import { useIdle, useReminders, useWakeLock } from './useReminders.ts'

export type View = 'home' | 'door' | 'interior' | 'sos' | 'call' | 'privacy' | 'reminders' | 'scam' | 'messages' | CameraSettingsView
type CameraSettingsView = `settings:${CameraRole}`

export function App() {
  const [home, setHome] = useState<HomeState | null>()
  const [failed, setFailed] = useState(false)
  const [view, setView] = useState<View>('home')
  const [listening, setListening] = useState(false)

  const reload = useCallback(async () => {
    try {
      setHome(await loadHome(db))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => {
    void reload()
    if (import.meta.env.PROD) void navigator.serviceWorker?.register('/sw.js')
  }, [reload])
  useEffect(() => { window.scrollTo(0, 0) }, [view])

  const isElder = home?.me.role === 'elder'
  const reminders = useReminders(isElder)
  const callView = useSyncExternalStore(calls.subscribe, calls.get)
  const [otherCamera, setOtherCamera] = useState(false)
  const inCall = callView.phase !== 'idle' && !otherCamera
  const callBoard = useCallBoard(isElder && !inCall)
  useWakeLock(listening || isElder && (inCall || !!reminders.board?.consent || !!callBoard.board?.consent))
  useEffect(() => { if (isElder) return calls.watch() }, [isElder])
  const cameras = home?.cameras
  useEffect(() => { calls.camera = () => callCamera(cameras ?? []) }, [cameras])
  useEffect(() => { if (inCall) window.scrollTo(0, 0) }, [inCall])
  const goHome = useCallback(() => { setView('home'); void reload() }, [reload])
  // Una schermata dimenticata aperta non deve nascondere i promemoria.
  // La porta ha un conto proprio, perché può attendere la risposta di un familiare.
  useIdle(view !== 'home' && view !== 'door' && !listening, goHome)
  const [answering, setAnswering] = useState<DueReminder>()
  const current = answering ?? reminders.due[0]
  const inbox = usePendingMessage(isElder)
  const [reading, setReading] = useState<PendingMessage>()
  const message = reading ?? inbox.message
  const { refresh: refreshInbox } = inbox
  const messageDone = useCallback(() => void refreshInbox().finally(() => setReading(undefined)), [refreshInbox])
  // Dopo "Chiamami" la chiamata può arrivare subito: il messaggio già gestito non deve ricomparire.
  useEffect(() => { if (inCall) messageDone() }, [inCall, messageDone])

  // Senza rete la porta resta raggiungibile solo come consiglio prudente.
  // Le domande sulle telefonate funzionano anche senza rete.
  if (view === 'scam' && failed && !home) return <Scam reload={reload} back={goHome} listening={setListening} />
  if (failed && !home) return <Offline retry={reload} scam={() => setView('scam')} />
  if (home === undefined) return <Page title="Un momento…" />
  if (home === null || home.me.role !== 'elder') return <Join done={reload} wrongRole={!!home} />

  // La schermata sotto resta com'era: chi stava guardando la porta la ritrova a fine chiamata.
  return <>
    {inCall && <CallScreen view={callView} />}
    <div hidden={inCall}>{screen(home)}</div>
  </>

  function screen(home: HomeState) {
    const back = goHome
    if (view === 'door') return <Door home={home} go={setView} back={back} camera={setOtherCamera} />
    if (view === 'scam') return <Scam home={home} reload={reload} back={back} inCall={inCall} listening={setListening} />
    if (view === 'interior') return <Interior home={home} go={setView} back={back} />
    if (view === 'sos') return <Demo title="SOS" text="Per chiedere aiuto adesso, chiami il 112 dal telefono." back={back} />
    if (view === 'call') return <CallFamily state={callBoard} back={back} />
    if (view === 'messages') return <Messages refreshPending={refreshInbox} back={back} />
    if (view === 'reminders') return <Reminders home={home} board={reminders.board} refresh={reminders.refresh} back={back} />
    if (view === 'privacy') return <Privacy home={home} go={setView} back={back} />
    if (view.startsWith('settings:'))
      return <CameraSettings key={view} role={view.slice(9) as CameraRole} home={home} reload={reload} camera={setOtherCamera}
        back={() => setView('privacy')} />
    if (current && !inCall)
      return <ReminderPrompt key={current.id} item={current} hold={setAnswering}
        open={reminders.due.some((d) => d.id === current.id)} refresh={reminders.refresh}
        go={(v) => { setAnswering(undefined); setView(v) }}
        done={() => { setAnswering(undefined); reminders.dismiss(current.id) }} />
    // Prima i promemoria, poi i messaggi.
    if (message && !inCall)
      return <MessagePrompt key={message.id} item={message} hold={setReading} go={setView} done={messageDone} />
    return <Home home={home} go={setView} board={reminders.board} offline={reminders.offline} />
  }
}

function Home({ home, go, board, offline }: {
  home: HomeState; go: (v: View) => void; board?: ReminderBoard; offline: boolean
}) {
  const [, redraw] = useState(0)
  const [now, setNow] = useState(new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 10_000)
    return () => clearInterval(t)
  }, [])
  const hour = now.getHours()
  const hello = hour < 13 ? 'Buongiorno' : hour < 18 ? 'Buon pomeriggio' : 'Buonasera'
  return (
    <main className="page home">
      <header>
        <h1>{hello}, {home.household.elder_name}</h1>
        <p className="clock">{now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}</p>
        <p className="date">{now.toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      </header>
      {board?.consent && (offline || !soundReady() || board.next) && <section className="card next">
        {offline ? <p><strong>Manca la rete:</strong> i promemoria non arrivano.</p> : <>
          {board.next && <p>Prossimo promemoria<br /><strong>{board.next.name}, {whenText(board.next.due_at, now)}</strong></p>}
          {!soundReady() && <Big tone="plain" onClick={() => redraw((n) => n + 1)}>Attiva il suono</Big>}
        </>}
      </section>}
      <div className="actions">
        <Big tone="blue" onClick={() => go('door')} hint="Scatta una foto e si spegne">Chi è alla porta?</Big>
        <Big tone="amber" onClick={() => go('scam')} hint="Telefonate e messaggi strani">È una truffa?</Big>
        <Big tone="mint" onClick={() => go('call')} hint="Voce e, se vuole, video">Chiama famiglia</Big>
        <Big tone="sos" onClick={() => go('sos')} hint="Funzione di prova: non avvisa nessuno">SOS</Big>
      </div>
      <div className="quiet">
        <button className="row" onClick={() => go('interior')}>
          <span className="dot" aria-hidden="true" />Camera interna: spenta
        </button>
        <button className="row" onClick={() => go('reminders')}>Promemoria</button>
        <button className="row" onClick={() => go('messages')}>Messaggi</button>
        <button className="row" onClick={() => go('privacy')}>Camere e privacy</button>
      </div>
    </main>
  )
}

function whenText(iso: string, now: Date) {
  const day = (d: Date) => d.toLocaleDateString('it-IT', { timeZone: 'Europe/Rome' })
  const due = new Date(iso)
  const name = day(due) === day(now) ? 'oggi' : due.toLocaleDateString('it-IT', { weekday: 'long', timeZone: 'Europe/Rome' })
  return `${name} alle ${timeText(iso)}`
}

function Demo({ title, text, back }: { title: string; text: string; back: () => void }) {
  useSpoken(`Questa è una prova. Nessuno è stato avvisato. ${text}`)
  return (
    <Page title={title} back={back}>
      <div className="card amber" role="status">
        <h2>Questa è una prova</h2>
        <p><strong>Nessuno è stato avvisato.</strong></p>
        <p>{text}</p>
      </div>
    </Page>
  )
}

function Offline({ retry, scam }: { retry: () => void; scam: () => void }) {
  return (
    <Page title="Non riesco a collegarmi">
      <div className="card amber" role="status">
        <p>Se qualcuno è alla porta, non apra finché non ha sentito una persona di fiducia.</p>
        <p>Per un’emergenza chiami il 112 dal telefono.</p>
      </div>
      <Big tone="teal" onClick={retry}>Riprova</Big>
      <Big tone="amber" onClick={scam} hint="Funziona anche senza rete">È una truffa?</Big>
    </Page>
  )
}

const JOIN_ERROR: Record<string, string> = {
  invalid_code: 'Il codice non è valido o è scaduto. Ne chieda uno nuovo alla famiglia.',
  too_many_attempts: 'Troppi tentativi. Aspetti 15 minuti.',
  already_member: 'Questo dispositivo è già collegato.',
}

function Join({ done, wrongRole }: { done: () => Promise<void>; wrongRole: boolean }) {
  const [code, setCode] = useState('')
  const [error, setError] = useState(wrongRole ? 'Il codice era per un familiare. Ne chieda uno per l’anziano.' : '')
  const [busy, setBusy] = useState(false)

  async function submit() {
    setBusy(true)
    try {
      const { data } = await db.auth.getSession()
      if (wrongRole) await db.auth.signOut({ scope: 'local' })
      if (wrongRole || !data.session) {
        const { error } = await db.auth.signInAnonymously()
        if (error) throw error
      }
      const result = await call<string>(db, 'redeem_invite', { p_code: code })
      if (result === 'ok') {
        speak('Salve, sono Talia.') // senza punti: la voce non deve scandire la sigla
        return await done()
      }
      setError(JOIN_ERROR[result] ?? 'Qualcosa non ha funzionato. Riprovi.')
    } catch {
      setError('Non riesco a collegarmi. Riprovi tra poco.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Page title="Salve, sono Talia" logo={logo}>
      <form onSubmit={(e) => { e.preventDefault(); void submit() }}>
        <label htmlFor="code">Scriva il codice di 8 cifre che le ha dato la famiglia</label>
        <input id="code" inputMode="numeric" autoComplete="one-time-code" maxLength={9} required
          value={code} onChange={(e) => setCode(e.target.value)} />
        {error && <p className="error" role="alert">{error}</p>}
        <button className="big teal" disabled={busy}>Entra</button>
      </form>
    </Page>
  )
}
