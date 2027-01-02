import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, CALL_SIGNS, type CallAlert, type CallReplies, type CallReply, type HomeState, type NumberReason, REPLY_LABEL, call } from '@home-assist/db'
import { Listen } from './Listen.tsx'
import { db, sendCallAlert } from './lib.ts'
import { Big, Page, useSpoken } from './parts.tsx'

type Screen = 'menu' | 'call' | 'message' | 'number' | 'block' | 'sent' | 'listen'
/** Prototipo: online c'è solo nella versione di prova; in una versione pubblica il codice non entra proprio. */
const CAN_LISTEN = import.meta.env.MODE !== 'online' || import.meta.env.VITE_TRIAL === '1'

/** Le domande non usano la rete: le risposte escono dal dispositivo solo con "Avvisa…". */
export function Scam({ home, reload, back, inCall = false, listening }: {
  home?: HomeState; reload: () => Promise<void>; back: () => void; inCall?: boolean; listening: (on: boolean) => void
}) {
  const [screen, setScreen] = useState<Screen>('menu')
  const menu = useCallback(() => setScreen('menu'), [])
  useEffect(() => { window.scrollTo(0, 0) }, [screen])
  const family = home?.members.filter((m) => m.role === 'family') ?? []
  const trusted = family[0]?.display_name ?? 'una persona di fiducia'

  if (CAN_LISTEN && screen === 'listen') return <Listen trusted={trusted} interrupted={inCall} active={listening}
    questions={() => setScreen('call')} block={() => setScreen('block')} back={menu} />
  if (screen === 'call') return <Call family={family} trusted={trusted} block={() => setScreen('block')} back={menu} />
  if (screen === 'message') return <Message trusted={trusted} back={menu} />
  if (screen === 'number') return <CheckNumber trusted={trusted} back={menu} />
  if (screen === 'block') return <Block trusted={trusted} back={menu} />
  if (screen === 'sent' && home) return <Sent home={home} reload={reload} back={menu} />
  return (
    <Page title="È una truffa?" back={back}>
      <Big tone="amber" onClick={() => setScreen('call')} hint="Quattro domande brevi">Una telefonata</Big>
      {CAN_LISTEN && <Big tone="plain" onClick={() => setScreen('listen')} hint="Funzione di prova, in vivavoce">Ascolta con me</Big>}
      <Big tone="amber" onClick={() => setScreen('message')} hint="SMS, WhatsApp o email">Un messaggio</Big>
      <Big tone="plain" onClick={() => setScreen('block')}>Come bloccare un numero</Big>
      {home && <>
        <Big tone="plain" onClick={() => setScreen('number')}>Controlla un numero</Big>
        <Big tone="plain" onClick={() => setScreen('sent')}>Avvisi mandati</Big>
      </>}
    </Page>
  )
}

function Call({ family, trusted, block, back }: { family: HomeState['members']; trusted: string; block: () => void; back: () => void }) {
  const [replies, setReplies] = useState<Partial<CallReplies>>({})
  const [sending, setSending] = useState('')
  const [sent, setSent] = useState<{ name: string; notified: boolean }>()
  const [failed, setFailed] = useState('')
  const ids = useRef<Record<string, string>>({}) // lo stesso avviso, se ripetuto, non si duplica
  const index = CALL_SIGNS.findIndex((s) => !replies[s.key])
  const sign = CALL_SIGNS[index]
  // Basta un "Sì" o un "Non lo so" per il consiglio prudente.
  const doubt = CALL_SIGNS.some((s) => replies[s.key] !== 'no')
  const advice = doubt
    ? `Potrebbe essere una truffa. Riagganci. Non dia soldi né codici. Chiami ${trusted} con il numero che ha già.`
    : 'Non ho trovato segnali di truffa, ma non posso esserne certo. Se ha un dubbio, riagganci.'
  const outcome = sent && (sent.notified
    ? `Ho mandato l’avviso a ${sent.name}. Non so quando lo leggerà. Se ha un dubbio, riagganci e chiami.`
    : `L’avviso è salvato, ma ${sent.name} non riceve notifiche e potrebbe non accorgersene. Chiami con il telefono.`)
  const failure = failed && `Avviso non inviato. ${failed} non lo sa ancora: chiami con il telefono.`
  useSpoken(sign ? sign.question : failure || outcome || advice)
  useEffect(() => { window.scrollTo(0, 0) }, [index])

  async function alert(m: HomeState['members'][number]) {
    setSending(m.user_id); setFailed(''); setSent(undefined)
    ids.current[m.user_id] ??= crypto.randomUUID()
    try {
      setSent({ name: m.display_name, notified: await sendCallAlert(ids.current[m.user_id]!, m.user_id, replies as CallReplies) })
    } catch { setFailed(m.display_name) }
    setSending('')
  }

  if (sign) {
    const reply = (r: CallReply) => setReplies({ ...replies, [sign.key]: r })
    return (
      <Page title={sign.question} back={back}>
        <p>Domanda {index + 1} di {CALL_SIGNS.length}. <strong>Intanto non dia soldi né codici.</strong></p>
        <Big tone="amber" onClick={() => reply('yes')}>{REPLY_LABEL.yes}</Big>
        <Big tone="blue" onClick={() => reply('no')}>{REPLY_LABEL.no}</Big>
        <Big tone="plain" onClick={() => reply('unsure')}>{REPLY_LABEL.unsure}</Big>
      </Page>
    )
  }
  return (
    <Page title={doubt ? 'Potrebbe essere una truffa' : 'Non ho trovato segnali di truffa'} back={back}>
      <div className={`card ${doubt ? 'rose' : 'amber'}`} role="status">
        {doubt ? <>
          <h2>Riagganci</h2>
          <p>Non dia soldi né codici.</p>
          <p>Chiami {trusted} con il numero che ha già, non con quello che le hanno dato.</p>
        </> : <p>Non posso esserne certo. Se ha un dubbio, riagganci e chiami {trusted}.</p>}
      </div>
      {outcome && <p className="card" role="status">{outcome}</p>}
      {failure && <p className="error" role="alert">{failure}</p>}
      {family.length > 0 && !sent && <>
        <p>Se vuole, un familiare può vedere le sue quattro risposte.</p>
        {family.map((m) => (
          <Big key={m.user_id} tone="teal" disabled={!!sending} onClick={() => void alert(m)}>
            {sending === m.user_id ? 'Un momento…' : `Avvisa ${m.display_name}`}
          </Big>
        ))}
      </>}
      <Big tone="plain" onClick={block}>Come bloccare un numero</Big>
    </Page>
  )
}

function Message({ trusted, back }: { trusted: string; back: () => void }) {
  useSpoken(`Se un messaggio le sembra strano: non tocchi il collegamento, non paghi, non dia codici. Chiami ${trusted}.`)
  return (
    <Page title="Un messaggio strano" back={back}>
      <div className="card rose">
        <ul>
          <li>Non tocchi il collegamento</li>
          <li>Non paghi</li>
          <li>Non dia codici o password</li>
          <li>Non risponda</li>
        </ul>
      </div>
      <p>Chiami {trusted} con il numero che ha già, anche se il messaggio dice di aver cambiato numero.</p>
    </Page>
  )
}

function Block({ trusted, back }: { trusted: string; back: () => void }) {
  return (
    <Page title="Bloccare un numero" back={back}>
      <div className="card">
        <p>Questa app non può bloccare le chiamate. Si fa dal telefono:</p>
        <ol>
          <li>Apra l’elenco delle chiamate recenti</li>
          <li>Tocchi il numero e apra i dettagli</li>
          <li>Cerchi la voce “Blocca”</li>
        </ol>
        <p>Le voci cambiano da un telefono all’altro. Si faccia aiutare da {trusted}.</p>
      </div>
      <p>Un truffatore può richiamare da un altro numero.</p>
    </Page>
  )
}

function CheckNumber({ trusted, back }: { trusted: string; back: () => void }) {
  const [number, setNumber] = useState('')
  const [result, setResult] = useState<NumberReason | 'absent'>()
  const [error, setError] = useState('')
  const text = result && (result === 'absent'
    ? 'Questo numero non è nell’elenco della famiglia. Non vuol dire che sia affidabile: i truffatori possono far comparire un numero vero.'
    : `La famiglia ha segnalato questo numero. Non risponda e non richiami. Ne parli con ${trusted}.`)
  useSpoken(text || undefined)
  async function check() {
    setError(''); setResult(undefined)
    try { setResult((await call<NumberReason | null>(db, 'check_number', { p_number: number })) ?? 'absent') } catch (e) {
      setError(e instanceof ApiError && e.message === 'invalid_number' ? 'Scriva il numero per intero.' : `Non riesco a controllare. Se ha un dubbio, non risponda e chiami ${trusted}.`)
    }
  }
  return (
    <Page title="Controlla un numero" back={back}>
      <form onSubmit={(e) => { e.preventDefault(); void check() }}>
        <label>Numero di telefono
          <input type="tel" required maxLength={30} autoComplete="off" value={number} onChange={(e) => { setNumber(e.target.value); setResult(undefined) }} />
        </label>
        <button className="big teal">Controlla</button>
      </form>
      {text && <p className={`card ${result === 'absent' ? 'amber' : 'rose'}`} role="status">{text}</p>}
      {error && <p className="error" role="alert">{error}</p>}
    </Page>
  )
}

function Sent({ home, reload, back }: { home: HomeState; reload: () => Promise<void>; back: () => void }) {
  const [alerts, setAlerts] = useState<CallAlert[]>()
  const [error, setError] = useState('')
  const refresh = useCallback(async () => {
    try { setAlerts(await call<CallAlert[]>(db, 'list_call_alerts')) } catch { setError('Non riesco a leggere gli avvisi.') }
  }, [])
  useEffect(() => { void refresh() }, [refresh])
  async function run(fn: string, args: object = {}) {
    setError('')
    try { await call(db, fn, args); await Promise.all([refresh(), reload()]) } catch { setError('Non ha funzionato. Riprovi.') }
  }
  return (
    <Page title="Avvisi mandati" back={back}>
      <section className="card">
        {alerts?.length ? <ul>{alerts.map((a) => (
          <li key={a.id}>{new Date(a.created_at).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })}, a {a.recipient_name}: {a.acknowledged ? 'ha detto di averle parlato' : 'non ha ancora risposto'}</li>
        ))}</ul> : <p>{alerts ? 'Nessun avviso.' : 'Un momento…'}</p>}
      </section>
      {error && <p className="error" role="alert">{error}</p>}
      <section className="card stack">
        <label>Per quanto tempo tenerli?
          <select value={home.household.call_alert_days} onChange={(e) => void run('set_call_alert_days', { p_days: Number(e.target.value) })}>
            <option value={7}>7 giorni</option><option value={30}>30 giorni</option>
          </select>
        </label>
        {!!alerts?.length && <Big tone="plain" onClick={() => void run('delete_call_alerts')}>Cancella gli avvisi</Big>}
      </section>
    </Page>
  )
}
