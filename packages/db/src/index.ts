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
export interface AccessRow { id: number; viewer_name: string; camera_role: CameraRole; event_count: number; created_at: string }
export interface HomeState {
  me: Member
  household: { id: string; name: string; elder_name: string; interior_module_enabled: boolean }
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

export const connect = (url: string, key: string) => createClient(url, key)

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
