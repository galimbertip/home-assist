// Motore delle chiamate, comune alle due app. Audio e video vanno da un dispositivo all'altro, cifrati dal browser.
// Il database decide chi può chiamare chi; Realtime trasporta gli avvisi e i dati tecnici per collegarsi.
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import { ApiError, call } from './index.ts'

export type CallEnd = 'hangup' | 'declined' | 'missed' | 'cancelled' | 'lost' | 'time_limit' | 'revoked'
export type CallProblem = 'microphone' | 'busy' | 'too_many_calls' | 'not_allowed' | 'call_ended' | 'offline'
export interface CallBoard {
  consent: boolean; days: number
  people: { user_id: string; name: string; allowed: boolean; chosen: boolean }[]
  calls: { id: string; name: string; outgoing: boolean; created_at: string; reason: CallEnd; seconds: number | null }[]
}
export interface CallView {
  phase: 'idle' | 'dialing' | 'incoming' | 'connecting' | 'talking' | 'ended'
  name: string
  incoming: boolean
  /** false: chi riceve non ha notifiche attive. */
  notified?: boolean
  reason?: CallEnd | CallProblem
  camera: 'off' | 'on' | 'unavailable'
  mine?: MediaStream
  remote?: MediaStream
  remoteVideo: boolean
  /** Mancano meno di due minuti al limite. */
  ending: boolean
}
/** Quale camera usare; `allowed` ricontrolla quella davvero aperta. */
export type PickCamera = () => Promise<{ video: MediaTrackConstraints; allowed: (deviceId?: string) => boolean } | null>
interface Row { id: string; name: string; incoming: boolean; state: 'ringing' | 'active' | 'ended'; reason: CallEnd | null; seconds: number }
interface Session {
  id?: string; incoming: boolean; ice: RTCIceServer[]
  mic?: MediaStream; cam?: MediaStream; pc?: RTCPeerConnection; link?: RTCDataChannel; signal?: RealtimeChannel
  cameraTry: number // ogni tocco sulla camera annulla quello precedente ancora in corso
  timers: Set<ReturnType<typeof setTimeout>>; lost?: ReturnType<typeof setTimeout>
}
const IDLE: CallView = { phase: 'idle', name: '', incoming: false, camera: 'off', remoteVideo: false, ending: false }
const MAX_MS = 30 * 60_000
const stop = (s?: MediaStream) => s?.getTracks().forEach((t) => { t.onended = null; t.stop() })
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

export class Calls {
  camera: PickCamera = async () => ({ video: { facingMode: 'user' }, allowed: () => true })
  #view = IDLE
  #listeners = new Set<() => void>()
  #s?: Session
  #queue: Promise<unknown> = Promise.resolve()
  #db: SupabaseClient
  #server: (id: string) => Promise<{ notified?: boolean; iceServers: RTCIceServer[] }>
  constructor(db: SupabaseClient, server: (id: string) => Promise<{ notified?: boolean; iceServers: RTCIceServer[] }>) {
    this.#db = db
    this.#server = server
  }

  get = () => this.#view
  subscribe = (f: () => void) => { this.#listeners.add(f); return () => { this.#listeners.delete(f) } }
  #set(change: Partial<CallView>) {
    this.#view = { ...this.#view, ...change }
    this.#listeners.forEach((f) => f())
  }

  /** Resta in ascolto. L'avviso immediato arriva da Realtime; il controllo periodico copre quelli persi. */
  watch = () => {
    let on = true
    let channel: RealtimeChannel | undefined
    // In coda: lo stesso canale non può essere aperto mentre si sta ancora chiudendo.
    this.#queue = this.#queue.then(async () => {
      const uid = (await this.#db.auth.getSession()).data.session?.user.id
      if (!on || !uid) return
      channel = this.#db.channel(`user:${uid}`, { config: { private: true } })
        .on('broadcast', { event: 'call' }, () => void this.#check())
        .subscribe((status) => { if (status === 'SUBSCRIBED') void this.#check() })
    }).catch(() => {})
    let ticks = 0
    const t = setInterval(() => { if (this.#s?.id || ++ticks % 3 === 0) void this.#check() }, 5000)
    const visible = () => { if (document.visibilityState === 'visible') void this.#check() }
    document.addEventListener('visibilitychange', visible)
    return () => {
      on = false
      clearInterval(t)
      document.removeEventListener('visibilitychange', visible)
      this.#queue = this.#queue.then(async () => { if (channel) await this.#db.removeChannel(channel) }).catch(() => {})
    }
  }

  async #check() {
    const s = this.#s
    try {
      if (!s) {
        const [r] = await call<Row[]>(this.#db, 'my_call')
        if (r && !this.#s) {
          this.#s = { id: r.id, incoming: true, ice: [], cameraTry: 0, timers: new Set() }
          this.#set({ ...IDLE, phase: 'incoming', name: r.name, incoming: true })
        }
        return
      }
      if (!s.id) return
      const [r] = await call<Row[]>(this.#db, 'my_call', { p_id: s.id })
      if (this.#s !== s) return
      if (!r || r.state === 'ended') return this.#finish(s, r?.reason ?? 'revoked')
      if (r.state !== 'active') return
      if (this.#view.phase === 'incoming') return this.#finish(s) // risposto da un altro dispositivo
      if (this.#view.phase === 'dialing') void this.#connect(s)
      if (r.seconds > 28 * 60 && !this.#view.ending) this.#set({ ending: true })
    } catch { /* senza rete la chiamata già collegata può proseguire; si riprova al giro dopo */ }
  }

  start = async (user: string, name: string) => {
    if (this.#s) return
    const s: Session = this.#s = { incoming: false, ice: [], cameraTry: 0, timers: new Set() }
    this.#set({ ...IDLE, phase: 'dialing', name })
    if (!await this.#microphone(s)) return
    try {
      const id = await call<string>(this.#db, 'start_call', { p_callee: user })
      if (this.#s !== s) return void this.#end(id)
      s.id = id
    } catch (e) { return this.#finish(s, e instanceof ApiError ? problem(e.message) : 'offline') }
    await this.#prepare(s)
    void this.#check()
  }

  answer = async () => {
    const s = this.#s
    if (!s?.id || this.#view.phase !== 'incoming') return
    this.#set({ phase: 'connecting' })
    if (!await this.#microphone(s)) return void this.#end(s.id)
    try { await call(this.#db, 'answer_call', { p_id: s.id }) } catch (e) {
      return this.#finish(s, e instanceof ApiError ? problem(e.message) : 'offline')
    }
    await this.#prepare(s)
    if (this.#s === s) void this.#connect(s)
  }

  hangup = () => {
    const s = this.#s
    if (!s) return
    const refused = this.#view.phase === 'incoming'
    if (s.link?.readyState === 'open') s.link.send('bye')
    this.#finish(s, refused ? undefined : this.#view.phase === 'dialing' ? 'cancelled' : 'hangup')
    if (s.id) void this.#end(s.id)
  }
  dismiss = () => { if (!this.#s) this.#set(IDLE) }

  /** Chi chiama questa funzione mostra l'indicatore appena `camera` è "on", prima che la camera si accenda. */
  setCamera = async (on: boolean) => {
    const s = this.#s
    if (!s?.pc || this.#view.phase !== 'talking') return
    const mine = ++s.cameraTry
    const current = () => this.#s === s && s.cameraTry === mine
    if (!on) {
      stop(s.cam)
      s.cam = undefined
      this.#set({ camera: 'off', mine: undefined })
      this.#tell(s, 'video-off')
      await this.#videoSender(s)?.replaceTrack(null)
      return
    }
    if (this.#view.camera === 'on') return
    this.#set({ camera: 'on' })
    await wait(150)
    let cam: MediaStream | undefined
    try {
      const choice = await this.camera()
      if (!choice) throw new Error('no_camera')
      if (!current()) return
      cam = await navigator.mediaDevices.getUserMedia({ video: { ...choice.video, width: { ideal: 640 }, height: { ideal: 480 } } })
      const track = cam.getVideoTracks()[0]!
      if (!choice.allowed(track.getSettings().deviceId)) throw new Error('wrong_camera')
      if (!current()) return stop(cam)
      s.cam = cam
      track.onended = () => void this.setCamera(false)
      await this.#videoSender(s)!.replaceTrack(track)
      this.#set({ mine: cam })
      this.#tell(s, 'video-on')
    } catch {
      stop(cam)
      if (current()) { s.cam = undefined; this.#set({ camera: 'unavailable', mine: undefined }) }
    }
  }

  #videoSender = (s: Session) => s.pc?.getTransceivers()[1]?.sender
  #tell(s: Session, text: string) { if (s.link?.readyState === 'open') s.link.send(text) }
  #end = (id: string, lost = false) => call(this.#db, 'end_call', { p_id: id, p_lost: lost }).catch(() => {})

  async #microphone(s: Session) {
    try {
      const mic = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (this.#s !== s) { stop(mic); return false }
      s.mic = mic
      return true
    } catch {
      this.#finish(s, 'microphone')
      return false
    }
  }

  async #prepare(s: Session) {
    try {
      const { notified, iceServers } = await this.#server(s.id!)
      s.ice = iceServers
      if (this.#s === s) this.#set({ notified })
    } catch { if (this.#s === s) this.#set({ notified: false }) } // in casa ci si può collegare anche senza
  }

  /** Chi ha risposto dice "pronto" finché non è collegato; chi ha chiamato manda sempre la stessa proposta. */
  async #connect(s: Session) {
    if (s.pc) return
    const pc = s.pc = new RTCPeerConnection({ iceServers: s.ice })
    this.#set({ phase: 'connecting' })
    const later = (f: () => void, ms: number) => { const t = setTimeout(() => { if (this.#s === s) f() }, ms); s.timers.add(t); return t }
    const lose = () => { void this.#end(s.id!, true); this.#finish(s, 'lost') }
    const giveUp = later(lose, 25_000)

    const remote = new MediaStream()
    pc.ontrack = (e) => { remote.addTrack(e.track) }
    pc.onconnectionstatechange = () => {
      if (this.#s !== s) return
      clearTimeout(s.lost)
      if (pc.connectionState === 'connected') {
        clearTimeout(giveUp)
        if (this.#view.phase !== 'talking') {
          this.#set({ phase: 'talking', remote })
          later(() => { void this.#end(s.id!); this.#finish(s, 'time_limit') }, MAX_MS + 10_000)
        }
      } else if (pc.connectionState === 'failed') lose()
      else if (pc.connectionState === 'disconnected') s.lost = later(lose, 10_000)
    }
    const link = s.link = pc.createDataChannel('stato', { negotiated: true, id: 0 })
    link.onmessage = ({ data }) => {
      if (this.#s !== s) return
      if (data === 'bye') this.#finish(s, 'hangup')
      else if (data === 'video-on' || data === 'video-off') this.#set({ remoteVideo: data === 'video-on' })
    }

    const mic = s.mic!.getAudioTracks()[0]!
    let mineSent: Promise<string> | undefined
    const describe = async (d: Promise<RTCSessionDescriptionInit>) => {
      await pc.setLocalDescription(await d)
      // I dati tecnici partono tutti insieme; 3 secondi bastano anche per il server di passaggio.
      if (pc.iceGatheringState !== 'complete') await Promise.race([wait(3000),
        new Promise<void>((ok) => { pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') ok() }) })])
      return pc.localDescription!.sdp
    }
    const signal = s.signal = this.#db.channel(`call:${s.id}`, { config: { private: true, broadcast: { self: false } } })
    const send = (event: string, sdp = '') => { if (this.#s === s) void signal.send({ type: 'broadcast', event, payload: { sdp } }) }
    const safely = (work: () => Promise<void>) => () => { work().catch(() => { if (this.#s === s) lose() }) }
    let answered = false
    if (s.incoming) {
      signal.on('broadcast', { event: 'offer' }, ({ payload }) => safely(async () => {
        mineSent ??= (async () => {
          await pc.setRemoteDescription({ type: 'offer', sdp: payload.sdp })
          const [audio, video] = pc.getTransceivers()
          audio!.direction = video!.direction = 'sendrecv'
          await audio!.sender.replaceTrack(mic)
          return describe(pc.createAnswer())
        })()
        send('answer', await mineSent)
      })())
    } else {
      pc.addTransceiver(mic, { direction: 'sendrecv' })
      pc.addTransceiver('video', { direction: 'sendrecv' })
      signal.on('broadcast', { event: 'ready' }, safely(async () => {
        mineSent ??= describe(pc.createOffer())
        send('offer', await mineSent)
      })).on('broadcast', { event: 'answer' }, ({ payload }) => safely(async () => {
        if (answered) return
        answered = true
        await pc.setRemoteDescription({ type: 'answer', sdp: payload.sdp })
      })())
    }
    signal.subscribe((status) => {
      if (status !== 'SUBSCRIBED' || !s.incoming) return
      const ready = () => {
        if (this.#s !== s || this.#view.phase === 'talking') return
        send('ready')
        later(ready, 1500)
      }
      ready()
    })
  }

  /** Spegne tutto prima di ogni altra cosa. Senza motivo torna subito alla schermata di prima. */
  #finish(s: Session, reason?: CallView['reason']) {
    stop(s.mic)
    stop(s.cam)
    s.timers.forEach(clearTimeout)
    if (s.pc) { s.pc.onconnectionstatechange = null; setTimeout(() => s.pc!.close(), 200) } // il tempo di mandare "bye"
    if (s.signal) void this.#db.removeChannel(s.signal)
    if (this.#s !== s) return
    this.#s = undefined
    this.#set(reason ? { ...IDLE, phase: 'ended', name: this.#view.name, incoming: s.incoming, reason } : IDLE)
  }
}

const PROBLEMS: CallProblem[] = ['busy', 'too_many_calls', 'not_allowed', 'call_ended']
const problem = (code: string): CallProblem => PROBLEMS.find((p) => p === code) ?? 'offline'
