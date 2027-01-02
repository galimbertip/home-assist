/**
 * Riconoscimento vocale SOLO sul dispositivo. Se il browser non lo garantisce, non si ascolta:
 * senza `processLocally` molti browser manderebbero l'audio a un servizio esterno.
 */
interface Result { isFinal: boolean; 0: { transcript: string } }
interface Recognition extends EventTarget {
  lang: string; continuous: boolean; interimResults: boolean; processLocally: boolean
  onresult: ((e: { resultIndex: number; results: ArrayLike<Result> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  start(): void; abort(): void
}
interface RecognitionClass {
  new (): Recognition
  prototype: Recognition
  available?(o: { langs: string[]; processLocally: boolean }): Promise<'available' | 'downloadable' | 'downloading' | 'unavailable'>
  install?(o: { langs: string[]; processLocally: boolean }): Promise<boolean>
}
const LOCAL = { langs: ['it-IT'], processLocally: true }
const engine = () => {
  const w = window as unknown as { SpeechRecognition?: RecognitionClass; webkitSpeechRecognition?: RecognitionClass }
  const c = w.SpeechRecognition ?? w.webkitSpeechRecognition
  return c?.available && 'processLocally' in c.prototype ? c : undefined
}

export type Readiness = 'ready' | 'install' | 'unsupported'
export async function listenReadiness(): Promise<Readiness> {
  try {
    const state = await engine()?.available!(LOCAL)
    return state === 'available' ? 'ready' : state === 'downloadable' || state === 'downloading' ? 'install' : 'unsupported'
  } catch { return 'unsupported' }
}
export async function installListening(): Promise<boolean> {
  try { return !!(await engine()?.install?.(LOCAL)) } catch { return false }
}

export type StopReason = 'permission' | 'failed'
/** Caratteri tenuti in memoria: bastano per circa tre minuti di conversazione. */
const MEMORY = 3000

/** Consegna a `heard` il testo recente. Restituisce la funzione che spegne il microfono. */
export function listen(heard: (recent: string) => void, stopped: (why: StopReason) => void): () => void {
  const Engine = engine()
  if (!Engine) { stopped('failed'); return () => {} }
  let active = true, recent = '', quickEnds = 0, started = 0
  let current: Recognition | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const stop = () => {
    active = false
    recent = ''
    clearTimeout(timer)
    current?.abort()
  }
  const fail = (why: StopReason) => { if (active) { stop(); stopped(why) } }
  const begin = () => {
    const r = current = new Engine()
    r.lang = 'it-IT'; r.continuous = true; r.interimResults = true; r.processLocally = true
    r.onresult = (e) => {
      if (!active) return
      let interim = ''
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const text = e.results[i]![0].transcript
        if (e.results[i]!.isFinal) recent = `${recent} ${text}`.slice(-MEMORY)
        else interim += ` ${text}`
      }
      heard(recent + interim)
    }
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return
      fail(e.error === 'not-allowed' ? 'permission' : 'failed')
    }
    // Il motore si ferma da solo dopo un silenzio: si riparte, ma non all'infinito se non funziona.
    r.onend = () => {
      if (!active) return
      quickEnds = Date.now() - started < 1000 ? quickEnds + 1 : 0
      if (quickEnds >= 3) return fail('failed')
      timer = setTimeout(begin, 200)
    }
    started = Date.now()
    try { r.start() } catch { fail('failed') }
  }
  begin()
  return stop
}
