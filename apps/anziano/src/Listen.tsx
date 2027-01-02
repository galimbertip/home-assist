import { useCallback, useEffect, useRef, useState } from 'react'
import { type Readiness, type StopReason, installListening, listen, listenReadiness } from './listen.ts'
import { SIGN_TEXT, type Sign, findSigns } from './scamWords.ts'
import { Big, Page, useSpoken } from './parts.tsx'

const MAX_MS = 30 * 60_000

/**
 * PROTOTIPO, solo in locale e nella versione di prova: ascolta una telefonata in vivavoce.
 * Niente registrazione, niente testo salvato o mostrato, niente invio.
 */
export function Listen({ trusted, interrupted, active, questions, block, back }: {
  trusted: string; interrupted: boolean; active: (on: boolean) => void; questions: () => void; block: () => void; back: () => void
}) {
  const [ready, setReady] = useState<Readiness | 'installing'>()
  const [on, setOn] = useState(false)
  const [signs, setSigns] = useState<Sign[]>()
  const [ended, setEnded] = useState<StopReason | 'stopped' | 'time' | 'interrupted'>()
  const stop = useRef<() => void>(undefined)
  const end = useCallback((why: StopReason | 'stopped' | 'time' | 'interrupted' | Sign[]) => {
    stop.current?.()
    stop.current = undefined
    setOn(false)
    if (Array.isArray(why)) setSigns(why)
    else setEnded(why)
  }, [])

  useEffect(() => { void listenReadiness().then(setReady) }, [])
  useEffect(() => () => stop.current?.(), [])
  useEffect(() => { active(on); return () => active(false) }, [active, on])
  useEffect(() => {
    if (!on) return
    if (interrupted) return end('interrupted')
    const t = setTimeout(() => end('time'), MAX_MS)
    const hidden = () => { if (document.visibilityState === 'hidden') end('interrupted') }
    document.addEventListener('visibilitychange', hidden)
    return () => { clearTimeout(t); document.removeEventListener('visibilitychange', hidden) }
  }, [on, interrupted, end])
  useEffect(() => { window.scrollTo(0, 0) }, [on, signs, ended])
  // La voce parte solo a microfono spento, altrimenti Talia ascolterebbe sé stessa.
  useSpoken(signs && `Attenzione. Riagganci. Non dia soldi né codici. Chiami ${trusted}.`)

  function start() {
    setSigns(undefined); setEnded(undefined); setOn(true)
    stop.current = listen((text) => {
      const found = findSigns(text)
      if (found.length) end(found)
    }, end)
  }
  async function install() {
    setReady('installing')
    setReady(await installListening() ? await listenReadiness() : 'unsupported')
  }

  if (signs) return (
    <Page title="Riagganci" back={back}>
      <div className="card rose" role="alert">
        <h2>Potrebbe essere una truffa</h2>
        <p>Mi sembra che:</p>
        <ul>{signs.map((s) => <li key={s}>{SIGN_TEXT[s]}</li>)}</ul>
        <p><strong>Non dia soldi né codici.</strong> Chiami {trusted} con il numero che ha già.</p>
      </div>
      <p>Ho smesso di ascoltare. Posso aver capito male.</p>
      <Big tone="plain" onClick={block}>Come bloccare un numero</Big>
    </Page>
  )
  if (on) return (
    <Page title="Sto ascoltando">
      <p className="camera-on" role="status"><span aria-hidden="true" />Microfono attivo</p>
      <div className="card amber">
        <p>Tenga il vivavoce acceso, vicino a questo schermo.</p>
        <p><strong>Se non dico nulla, non vuol dire che sia tutto a posto.</strong> Non dia soldi né codici.</p>
      </div>
      <Big tone="teal" onClick={() => end('stopped')}>Smetti di ascoltare</Big>
    </Page>
  )
  return (
    <Page title="Ascolta con me" back={back}>
      <div className="card amber">
        <h2>Funzione di prova</h2>
        <p>La usi solo con una telefonata recitata, con una persona che lo sa ed è d’accordo.</p>
      </div>
      {ended && <p className={ended === 'permission' || ended === 'failed' ? 'error' : 'card'} role="status">{{
        stopped: 'Ho smesso di ascoltare. Non posso dirle se la telefonata era sicura.',
        time: 'Ho smesso di ascoltare: sono passati 30 minuti.',
        interrupted: 'Ho smesso di ascoltare, perché lo schermo serviva ad altro.',
        permission: 'Il microfono non è permesso. Non ho ascoltato.',
        failed: 'Non riesco ad ascoltare. Se ha un dubbio, riagganci.',
      }[ended]}</p>}
      {ready === 'ready' && <>
        <p>Metta il telefono in vivavoce. Ascolto solo su questo dispositivo: non registro e non mando nulla.</p>
        <Big tone="teal" onClick={start} hint="Accende il microfono">Comincia</Big>
      </>}
      {ready === 'install' && <>
        <p>Prima devo scaricare l’italiano su questo dispositivo. Si fa una volta sola.</p>
        <Big tone="teal" onClick={() => void install()}>Scarica l’italiano</Big>
      </>}
      {ready === 'installing' && <p role="status">Sto scaricando. Può volerci qualche minuto…</p>}
      {ready === 'unsupported' && <p className="card" role="status">
        Questo dispositivo non può ascoltare senza mandare la voce a un servizio esterno. Per questo non ascolto.
      </p>}
      <Big tone="amber" onClick={questions} hint="Funziona sempre">Quattro domande brevi</Big>
    </Page>
  )
}
