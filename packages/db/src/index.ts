import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export type CameraRole = 'door' | 'interior'
export type MemberRole = 'elder' | 'family' | 'caregiver'
export type Room = 'entrance' | 'living_room' | 'kitchen' | 'hallway' | 'other' | 'bathroom' | 'bedroom'
export type Outcome =
  | 'pending' | 'camera_unavailable' | 'known_by_elder' | 'unsure' | 'help_requested'
  | 'movement' | 'no_movement' | 'not_verifiable'

export interface HomeEvent {
  id: string; camera_role: CameraRole; outcome: Outcome; simulated: boolean; created_at: string; expires_at: string
}
export interface Member { user_id: string; role: MemberRole; display_name: string }
export interface AccessRow { id: number; area: 'camera' | 'reminders' | 'photo'; viewer_name: string; camera_role: CameraRole | null; event_count: number; created_at: string }
export interface HomeState {
  me: Member
  household: { id: string; name: string; elder_name: string; interior_module_enabled: boolean; call_alert_days: number }
  members: Member[]
  cameras: { role: CameraRole; device_id: string; media_device_id: string; room: Room }[]
  zones: { room: Room; allowed: boolean }[]
  consents: Record<CameraRole, boolean>
  retention: Record<CameraRole, number>
  access: { user_id: string; camera_role: CameraRole }[]
}

export const CAMERA_LABEL: Record<CameraRole, string> = { door: 'Camera porta', interior: 'Camera interna' }
export const ROOM_LABEL: Record<Room, string> = {
  entrance: 'Ingresso', living_room: 'Soggiorno', kitchen: 'Cucina', hallway: 'Corridoio',
  other: 'Altra stanza', bathroom: 'Bagno', bedroom: 'Camera da letto',
}
export const PRIVATE_ROOMS: Room[] = ['bathroom', 'bedroom']
export const OUTCOME_LABEL: Record<Outcome, string> = {
  pending: 'Controllo non completato',
  camera_unavailable: 'Camera non disponibile',
  known_by_elder: 'Ha detto di conoscere la persona',
  unsure: 'Non era sicuro di chi fosse',
  help_requested: 'Voleva sentire una persona di fiducia',
  movement: 'Movimento rilevato',
  no_movement: 'Movimento non rilevato: può dormire, essere fuori o non inquadrato',
  not_verifiable: 'Non verificabile',
}

export type ReminderKind = 'medicine' | 'meal'
export type ReminderStatus = 'confirmed' | 'postponed' | 'waiting' | 'unconfirmed' | 'not_shown'
export interface Reminder { id: string; kind: ReminderKind; name: string; times: string[]; weekdays: number[]; active: boolean }
export interface DueReminder { id: string; kind: ReminderKind; name: string; due_at: string; can_snooze: boolean; seconds_left: number }
export interface ReminderLog { id: string; kind: ReminderKind; name: string; due_at: string; confirmed_at: string | null; prompt_at: string; status: ReminderStatus }
export interface ReminderBoard {
  consent: boolean; allowed: boolean; retention_days: number | null; viewers: string[]
  reminders: Reminder[]; log: ReminderLog[]; next: { kind: ReminderKind; name: string; due_at: string } | null
}

export type PhotoAnswer = 'known' | 'do_not_open' | 'will_call'
export interface PhotoSettings { recipient_id: string | null; recipient_name: string | null; retention_hours: number; stored_photos: number }
export interface PhotoRequest {
  id: string; sent_at: string; answer: PhotoAnswer | null; opened: boolean; answer_seen: boolean; seconds_left: number; has_photo: boolean
}

export type CallReply = 'yes' | 'no' | 'unsure'
export type CallSign = 'money' | 'secrecy' | 'identity' | 'hurry'
export type CallReplies = Record<CallSign, CallReply>
export interface CallAlert extends CallReplies { id: string; recipient_name: string; created_at: string; acknowledged: boolean }
/** L'ordine è quello delle domande. */
export const CALL_SIGNS: { key: CallSign; question: string; label: string }[] = [
  { key: 'money', question: 'Le chiedono soldi, codici o dati della carta?', label: 'Chiedono soldi, codici o dati della carta' },
  { key: 'secrecy', question: 'Le chiedono di non dirlo a nessuno?', label: 'Chiedono di non dirlo a nessuno' },
  { key: 'identity', question: 'Dicono di essere la banca, la polizia o un parente?', label: 'Dicono di essere banca, polizia o un parente' },
  { key: 'hurry', question: 'Le mettono fretta?', label: 'Mettono fretta' },
]
export const REPLY_LABEL: Record<CallReply, string> = { yes: 'Sì', no: 'No', unsure: 'Non lo so' }
export type NumberReason = 'scam' | 'nuisance' | 'other'
export const REASON_LABEL: Record<NumberReason, string> = { scam: 'Sospetta truffa', nuisance: 'Chiamate insistenti', other: 'Altro motivo' }
export interface ReportedNumber { id: string; number: string; reason: NumberReason; added_by_name: string | null; created_at: string }

export interface PendingMessage { id: string; name: string; body: string; created_at: string }
export interface FamilyMessage extends PendingMessage { shown: boolean; answer: 'read' | 'call_me' | null }
export interface MessageBoard {
  days: number; allowed: boolean; people: { user_id: string; name: string; allowed: boolean }[]; messages: FamilyMessage[]
}

const DAYS = ['lun', 'mar', 'mer', 'gio', 'ven', 'sab', 'dom']
export const dayLabel = (d: number) => DAYS[d - 1]
export const daysText = (days: number[]) => (days.length === 7 ? 'tutti i giorni' : days.map(dayLabel).join(', '))
export const timeText = (iso: string) =>
  new Date(iso).toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' })

/** Un percorso relativo (es. "/supabase") passa dal server dell'app: serve per l'HTTPS in rete locale. */
export const backendUrl = (url: string) => new URL(url, location.origin).href.replace(/\/$/, '')
export const connect = (url: string, key: string) => createClient(backendUrl(url), key)

/** Chiama la funzione server: foto della porta (`event`, `request`) notifica di un avviso (`alert`) o di “Chiamami” (`message`), avvio di una chiamata (`call`). */
export async function photoFunction(db: SupabaseClient, url: string, key: string, query: Record<string, string>, photo?: Blob) {
  const { data } = await db.auth.getSession()
  const res = await fetch(`${backendUrl(url)}/functions/v1/door-photo?${new URLSearchParams(query)}`, {
    method: photo || !query.request ? 'POST' : 'GET',
    // La funzione rifiuta comunque ogni regione diversa da questa.
    headers: { 'x-region': 'eu-west-1', apikey: key, Authorization: `Bearer ${data.session?.access_token ?? ''}`, ...(photo && { 'Content-Type': 'image/jpeg' }) },
    body: photo,
    signal: AbortSignal.timeout(15_000),
  })
  if (!res.ok) throw new ApiError((await res.json().catch(() => ({}))).error ?? 'failed')
  return res
}

/** Errore con il codice stabile restituito dal database (es. "consent_missing"). */
export class ApiError extends Error {}

export async function call<T = void>(db: SupabaseClient, fn: string, args: object = {}): Promise<T> {
  const { data, error } = await db.rpc(fn, args)
  if (error) throw new ApiError(error.message)
  return data as T
}

async function rows<T>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const { data, error } = await query
  if (error) throw new ApiError(error.message)
  return data as T[]
}

/** Stato del nucleo di chi è collegato, oppure null se non appartiene ancora a un nucleo. */
export async function loadHome(db: SupabaseClient): Promise<HomeState | null> {
  const { data } = await db.auth.getSession()
  const uid = data.session?.user.id
  if (!uid) return null
  const [households, members, cameras, zones, consents, settings, access] = await Promise.all([
    rows<HomeState['household']>(db.from('households').select('*')),
    rows<Member>(db.from('household_members').select('*').order('created_at')),
    rows<HomeState['cameras'][number]>(db.from('cameras').select('*')),
    rows<HomeState['zones'][number]>(db.from('zones').select('*').order('room')),
    rows<{ camera_role: CameraRole; granted: boolean }>(db.from('current_consents').select('*')),
    rows<{ camera_role: CameraRole; retention_days: number }>(db.from('camera_settings').select('*')),
    rows<HomeState['access'][number]>(db.from('camera_access').select('*')),
  ])
  const me = members.find((m) => m.user_id === uid)
  if (!me || !households[0]) return null
  const granted = (r: CameraRole) => consents.find((c) => c.camera_role === r)?.granted ?? false
  const days = (r: CameraRole) => settings.find((s) => s.camera_role === r)?.retention_days ?? 30
  return {
    me, household: households[0], members, cameras, zones, access,
    consents: { door: granted('door'), interior: granted('interior') },
    retention: { door: days('door'), interior: days('interior') },
  }
}
