import { type FormEvent, useCallback, useEffect, useState } from 'react'
import {
  CAMERA_LABEL, type CameraRole, type HomeEvent, type HomeState, type MemberRole, OUTCOME_LABEL,
  PRIVATE_ROOMS, ROOM_LABEL, call, connect, loadHome, photoFunction,
} from '@home-assist/db'
import { Calls } from '@home-assist/db/calls'
import { disablePush } from './push.ts'
import logo from '@home-assist/ui/logo.svg'
import { CallAlerts } from './CallAlerts.tsx'
import { Calling } from './Calling.tsx'
import { Messages } from './Messages.tsx'
import { Notifications } from './Notifications.tsx'
import { PhotoRequests } from './PhotoRequests.tsx'
import { Reminders } from './Reminders.tsx'

const URL_ = import.meta.env.VITE_SUPABASE_URL
const KEY = import.meta.env.VITE_SUPABASE_KEY
const db = connect(URL_, KEY)
const calls = new Calls(db, async (id) => (await photoFunction(db, URL_, KEY, { call: id })).json())
const Logo = () => <img className="logo" src={logo} alt="Talia" width={864} height={392} />
const field = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault()
  const data = new FormData(e.currentTarget)
  return (name: string) => String(data.get(name) ?? '')
}

export function App() {
  const [state, setState] = useState<'loading' | 'signed-out' | 'no-home' | 'error' | HomeState>('loading')
  const reload = useCallback(async () => {
    try {
      const { data } = await db.auth.getSession()
      setState(data.session ? ((await loadHome(db)) ?? 'no-home') : 'signed-out')
    } catch { setState('error') }
  }, [])
  useEffect(() => { void reload() }, [reload])

  if (state === 'loading') return <main className="narrow"><p>Caricamento…</p></main>
  if (state === 'error')
    return <main className="narrow"><h1>Collegamento non riuscito</h1><button onClick={() => void reload()}>Riprova</button></main>
  if (state === 'signed-out') return <SignIn done={reload} />
  if (state === 'no-home') return <Start done={reload} />
  return <Dashboard home={state} reload={reload} />
}

function SignIn({ done }: { done: () => Promise<void> }) {
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [error, setError] = useState('')
  async function submit(e: FormEvent<HTMLFormElement>) {
    const get = field(e)
    const cred = { email: get('email'), password: get('password') }
    const { error } = mode === 'in' ? await db.auth.signInWithPassword(cred) : await db.auth.signUp(cred)
    if (error) setError(mode === 'in' ? 'Email o password non corretti.' : 'Registrazione non riuscita. Usi una password di almeno 10 caratteri.')
    else await done()
  }
  return (
    <main className="narrow">
      <Logo />
      <h1>{mode === 'in' ? 'Accesso famiglia' : 'Crea un account'}</h1>
      <form onSubmit={(e) => void submit(e)}>
        <label>Email<input name="email" type="email" autoComplete="email" required /></label>
        <label>Password<input name="password" type="password" minLength={10} required autoComplete={mode === 'in' ? 'current-password' : 'new-password'} /></label>
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary">{mode === 'in' ? 'Entra' : 'Registrati'}</button>
      </form>
      {!import.meta.env.VITE_TRIAL && <button className="link" onClick={() => { setMode(mode === 'in' ? 'up' : 'in'); setError('') }}>
        {mode === 'in' ? 'Non ha un account? Lo crei' : 'Ha già un account? Entri'}
      </button>}
    </main>
  )
}

function Start({ done }: { done: () => Promise<void> }) {
  const [error, setError] = useState('')
  async function create(e: FormEvent<HTMLFormElement>) {
    const get = field(e)
    try {
      await call(db, 'create_household', { p_name: get('home'), p_elder_name: get('elder'), p_display_name: get('me') })
      await done()
    } catch { setError('Non è stato possibile creare la casa.') }
  }
  async function join(e: FormEvent<HTMLFormElement>) {
    const get = field(e)
    try {
      const r = await call<string>(db, 'redeem_invite', { p_code: get('code'), p_display_name: get('me') })
      if (r === 'ok') await done()
      else setError(r === 'too_many_attempts' ? 'Troppi tentativi: riprovi tra 15 minuti.' : 'Codice non valido o scaduto.')
    } catch { setError('Collegamento non riuscito.') }
  }
  return (
    <main className="narrow">
      <h1>Configura una casa</h1>
      {error && <p className="error" role="alert">{error}</p>}
      <form onSubmit={(e) => void create(e)}>
        <label>Nome della casa<input name="home" required maxLength={80} placeholder="Casa di Milano" /></label>
        <label>Nome dell’anziano<input name="elder" required maxLength={80} /></label>
        <label>Il suo nome<input name="me" required maxLength={80} /></label>
        <button className="primary">Crea la casa</button>
      </form>
      <h2>Oppure entri con un codice</h2>
      <form onSubmit={(e) => void join(e)}>
        <label>Codice di 8 cifre<input name="code" required inputMode="numeric" /></label>
        <label>Il suo nome<input name="me" required maxLength={80} /></label>
        <button>Entra nella casa</button>
      </form>
    </main>
  )
}

const ROLE_LABEL: Record<MemberRole, string> = { elder: 'Anziano', family: 'Famiglia', caregiver: 'Badante' }

function Dashboard({ home, reload }: { home: HomeState; reload: () => Promise<void> }) {
  const [events, setEvents] = useState<HomeEvent[]>()
  const [invite, setInvite] = useState<{ role: MemberRole; code: string }>()
  const [error, setError] = useState('')
  const isFamily = home.me.role === 'family'

  const run = useCallback(async (work: () => Promise<unknown>) => {
    setError('')
    try { await work() } catch { setError('Operazione non riuscita. Riprovi.') }
  }, [])
  // Ogni lettura finisce nel registro dell'anziano: niente aggiornamento automatico a ripetizione.
  const read = useCallback(() => run(async () => setEvents(await call<HomeEvent[]>(db, 'list_events'))), [run])
  useEffect(() => { void read() }, [read])

  const canSee = (r: CameraRole) => home.consents[r] && home.access.some((a) => a.camera_role === r && a.user_id === home.me.user_id)
  const newInvite = (role: MemberRole) =>
    run(async () => setInvite({ role, code: await call<string>(db, 'create_invite', { p_role: role }) }))

  return (
    <main className="dash">
      <header>
        <Logo />
        <div className="who"><h1>{home.household.name}</h1><p>{home.household.elder_name} · {ROLE_LABEL[home.me.role]}</p></div>
        <button onClick={() => void disablePush(db).then(() => db.auth.signOut()).then(reload)}>Esci</button>
      </header>
      {error && <p className="error" role="alert">{error}</p>}
      {isFamily && <PhotoRequests db={db} elder={home.household.elder_name}
        load={(id) => photoFunction(db, URL_, KEY, { request: id }).then((r) => r.blob())} />}
      {isFamily && <Calling db={db} calls={calls} elder={home.household.elder_name} />}
      {isFamily && <Messages db={db} elder={home.household.elder_name} />}
      {isFamily && <CallAlerts db={db} elder={home.household.elder_name} />}
      <Reminders db={db} elder={home.household.elder_name} canEdit={isFamily} />
      <section className="timeline">
        <div className="head"><h2>Eventi delle camere</h2><button onClick={() => void reload().then(read)}>Aggiorna</button></div>
        <p className="note">Ogni volta che apre o aggiorna gli eventi, {home.household.elder_name} lo vede nel proprio registro.</p>
        {events?.length ? <ol>{events.map((e) => (
          <li key={e.id}>
            <time dateTime={e.created_at}>{new Date(e.created_at).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })}</time>
            <div><strong>{CAMERA_LABEL[e.camera_role]}{e.simulated && ' · simulato'}</strong><p>{OUTCOME_LABEL[e.outcome]}</p></div>
          </li>
        ))}</ol> : <p>{events ? 'Nessun evento visibile.' : 'Caricamento…'}</p>}
      </section>
      <section>
        <h2>Camere</h2>
        {(['door', 'interior'] as const).map((r) => (
          <div className="camera" key={r}>
            <h3>{CAMERA_LABEL[r]}</h3>
            <p>{home.consents[r] ? 'Consenso dato' : 'Consenso non dato'} · {home.cameras.some((c) => c.role === r) ? 'collegata' : 'non collegata'}</p>
            <p>{canSee(r) ? 'Può vedere gli eventi' : 'Non può vedere gli eventi: lo decide l’anziano'}</p>
          </div>
        ))}
        {isFamily && <label className="check">
          <input type="checkbox" checked={home.household.interior_module_enabled}
            onChange={(e) => void run(async () => { await call(db, 'set_interior_module', { p_enabled: e.target.checked }); await reload() })} />
          Modulo camera interna (prova, serve comunque il consenso)
        </label>}
      </section>
      {isFamily && <>
        <Notifications db={db} elder={home.household.elder_name} />
        <section>
          <h2>Inviti</h2>
          <ul>{home.members.map((m) => <li key={m.user_id}>{m.display_name} · {ROLE_LABEL[m.role]}</li>)}</ul>
          <div className="buttons">
            <button className="primary" onClick={() => void newInvite('elder')}>Codice per l’anziano</button>
            <button onClick={() => void newInvite('family')}>Codice per un familiare</button>
            <button onClick={() => void newInvite('caregiver')}>Codice per un badante</button>
          </div>
          {invite && <p role="status">Codice {ROLE_LABEL[invite.role].toLowerCase()}, valido 30 minuti e una sola volta: <output className="code">{invite.code}</output></p>}
          {invite?.role === 'elder' && home.members.some((m) => m.role === 'elder') &&
            <p className="note">Usarlo sostituisce il dispositivo attuale dell’anziano e azzera consensi e camere.</p>}
        </section>
        <section>
          <h2>Stanze escluse</h2>
          <p className="note">Può escludere una stanza. Solo l’anziano può riammetterla.</p>
          {home.zones.map((z) => (
            <label className="check" key={z.room}>
              <input type="checkbox" checked={!z.allowed} disabled={!z.allowed}
                onChange={() => void run(async () => { await call(db, 'set_zone', { p_room: z.room, p_allowed: false }); await reload() })} />
              {ROOM_LABEL[z.room]}{PRIVATE_ROOMS.includes(z.room) && ' (sempre esclusa)'}
            </label>
          ))}
        </section>
      </>}
    </main>
  )
}
