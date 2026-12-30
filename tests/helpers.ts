import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export const client = () =>
  createClient(process.env.VITE_SUPABASE_URL!, process.env.VITE_SUPABASE_KEY!, { auth: { persistSession: false } })

/** Esegue SQL come amministratore, solo sul database locale. */
export const sql = (q: string) =>
  execFileSync('docker', ['exec', 'supabase_db_home-assist', 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1', '-Atc', q],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

export async function rpc<T = any>(db: SupabaseClient, fn: string, args: object = {}): Promise<T> {
  const { data, error } = await db.rpc(fn, args)
  if (error) throw new Error(error.message)
  return data as T
}
export const uid = async (db: SupabaseClient) => (await db.auth.getUser()).data.user!.id

export async function account() {
  const db = client()
  const email = `test-${randomUUID()}@example.test`
  const password = 'solo-per-i-test'
  const { error } = await db.auth.signUp({ email, password })
  if (error) throw error
  return { db, email, password }
}
export async function newHome() {
  const family = await account()
  const id = await rpc<string>(family.db, 'create_household', { p_name: 'Casa di prova', p_elder_name: 'Giuseppe', p_display_name: 'Giulia' })
  return { id, family }
}
export async function newElder(family: SupabaseClient) {
  const elder = client()
  await elder.auth.signInAnonymously()
  const code = await rpc<string>(family, 'create_invite', { p_role: 'elder' })
  const result = await rpc<string>(elder, 'redeem_invite', { p_code: code })
  if (result !== 'ok') throw new Error(result)
  return elder
}
export const consent = (db: SupabaseClient, role: string, granted = true) =>
  rpc(db, 'set_consent', { p_role: role, p_granted: granted, p_text_version: 'test' })

export const reminderConsent = (db: SupabaseClient, granted = true) =>
  rpc(db, 'set_reminder_consent', { p_granted: granted, p_text_version: 'test' })
export const saveReminder = (db: SupabaseClient, over: object = {}) =>
  rpc<string>(db, 'save_reminder', {
    p_id: null, p_kind: 'medicine', p_name: 'Pastiglia della pressione', p_times: ['23:59'],
    p_weekdays: [1, 2, 3, 4, 5, 6, 7], p_active: true, ...over,
  })
/** Ora italiana, spostata di alcuni minuti, come "HH:MM". */
export const romeTime = (minutes: number) =>
  new Date(Date.now() + minutes * 60_000).toLocaleTimeString('it-IT', { timeZone: 'Europe/Rome', hour: '2-digit', minute: '2-digit' })
/** Simula il passare del tempo spostando indietro una scadenza. */
export const shiftOccurrence = (id: string, minutes: number) =>
  sql(`update public.reminder_occurrences set due_at = due_at - interval '${minutes} minutes',
    prompt_at = prompt_at - interval '${minutes} minutes', deadline = deadline - interval '${minutes} minutes',
    shown_at = shown_at - interval '${minutes} minutes' where id = '${id}'`)
