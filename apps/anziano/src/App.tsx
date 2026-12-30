import { useCallback, useEffect, useState } from 'react'
import { type CameraRole, type HomeState, call, loadHome } from '@home-assist/db'
import { Door } from './Door.tsx'
import { Interior } from './Interior.tsx'
import { CameraSettings, Privacy } from './Privacy.tsx'
import { db } from './lib.ts'
import { Big, Page, useSpoken } from './parts.tsx'

export type View = 'home' | 'door' | 'interior' | 'sos' | 'call' | 'privacy' | CameraSettingsView
type CameraSettingsView = `settings:${CameraRole}`

export function App() {
  const [home, setHome] = useState<HomeState | null>()
  const [failed, setFailed] = useState(false)
  const [view, setView] = useState<View>('home')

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

  // Senza rete la porta resta raggiungibile solo come consiglio prudente.
  if (failed && !home) return <Offline retry={reload} />
  if (home === undefined) return <Page title="Un momento…" />
  if (home === null || home.me.role !== 'elder') return <Join done={reload} wrongRole={!!home} />

  const back = () => { setView('home'); void reload() }
  if (view === 'door') return <Door home={home} go={setView} back={back} />
  if (view === 'interior') return <Interior home={home} go={setView} back={back} />
  if (view === 'sos') return <Demo title="SOS" text="Per chiedere aiuto adesso, chiami il 112 dal telefono." back={back} />
  if (view === 'call') return <Demo title="Chiama famiglia" text="Per parlare con la famiglia, usi il telefono." back={back} />
  if (view === 'privacy') return <Privacy home={home} go={setView} back={back} />
  if (view.startsWith('settings:'))
    return <CameraSettings key={view} role={view.slice(9) as CameraRole} home={home} reload={reload} back={() => setView('privacy')} />
  return <Home home={home} go={setView} />
}

function Home({ home, go }: { home: HomeState; go: (v: View) => void }) {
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
      <div className="actions">
        <Big tone="blue" onClick={() => go('door')} hint="Scatta una foto e si spegne">Chi è alla porta?</Big>
        <Big tone="mint" onClick={() => go('call')} hint="Funzione di prova">Chiama famiglia</Big>
        <Big tone="sos" onClick={() => go('sos')} hint="Funzione di prova: non avvisa nessuno">SOS</Big>
      </div>
      <div className="quiet">
        <button className="row" onClick={() => go('interior')}>
          <span className="dot" aria-hidden="true" />Camera interna: spenta
        </button>
        <button className="row" onClick={() => go('privacy')}>Camere e privacy</button>
      </div>
    </main>
  )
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

function Offline({ retry }: { retry: () => void }) {
  return (
    <Page title="Non riesco a collegarmi">
      <div className="card amber" role="status">
        <p>Se qualcuno è alla porta, non apra finché non ha sentito una persona di fiducia.</p>
        <p>Per un’emergenza chiami il 112 dal telefono.</p>
      </div>
      <Big tone="teal" onClick={retry}>Riprova</Big>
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
      if (result === 'ok') return await done()
      setError(JOIN_ERROR[result] ?? 'Qualcosa non ha funzionato. Riprovi.')
    } catch {
      setError('Non riesco a collegarmi. Riprovi tra poco.')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Page title="Benvenuto a casa">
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
