import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it } from 'vitest'
import { account, client, consent, newElder, newHome, rpc, sql, uid } from '../helpers.ts'

let home: string, family: SupabaseClient, elder: SupabaseClient, device: string
const assign = (role: string, media: string, room = 'entrance') =>
  rpc(elder, 'assign_camera', { p_role: role, p_device: device, p_media_device_id: media, p_room: room })
const start = (role: string, dev = device) => rpc<{ event_id: string }[]>(elder, 'start_check', { p_role: role, p_device: dev })
const eventCount = () => Number(sql(`select count(*) from public.events where household_id = '${home}'`))
async function doorEvent(outcome = 'unsure') {
  const [e] = await start('door')
  await rpc(elder, 'finish_check', { p_event: e.event_id, p_outcome: outcome })
  return e.event_id
}

beforeEach(async () => {
  const h = await newHome()
  home = h.id
  family = h.family.db
  elder = await newElder(family)
  device = await rpc(elder, 'register_device', { p_name: 'Tablet' })
})

describe('consenso e separazione delle camere', () => {
  it('senza consenso la camera non si collega e non parte', async () => {
    await expect(assign('door', 'cam-a')).rejects.toThrow('consent_missing')
    await expect(start('door')).rejects.toThrow('consent_missing')
    expect(eventCount()).toBe(0)
  })
  it('il consenso di una camera non abilita l’altra, in entrambi i versi', async () => {
    await rpc(family, 'set_interior_module', { p_enabled: true })
    await consent(elder, 'door')
    await expect(start('interior')).rejects.toThrow('consent_missing')
    await consent(elder, 'door', false)
    await consent(elder, 'interior')
    await expect(start('door')).rejects.toThrow('consent_missing')
  })
  it('la revoca ha effetto immediato', async () => {
    await consent(elder, 'door')
    await assign('door', 'cam-a')
    await start('door')
    await consent(elder, 'door', false)
    await expect(start('door')).rejects.toThrow('consent_missing')
  })
  it('solo l’anziano può dare il consenso', async () => {
    await expect(consent(family, 'door')).rejects.toThrow('not_allowed')
  })
  it('una camera mancante non viene sostituita dall’altra', async () => {
    await rpc(family, 'set_interior_module', { p_enabled: true })
    await consent(elder, 'door')
    await consent(elder, 'interior')
    await assign('interior', 'cam-b', 'living_room')
    await expect(start('door')).rejects.toThrow('camera_missing')
  })
  it('la stessa webcam non può avere due ruoli', async () => {
    await consent(elder, 'door')
    await consent(elder, 'interior')
    await assign('door', 'cam-a')
    await expect(assign('interior', 'cam-a', 'living_room')).rejects.toThrow('camera_already_used')
  })
  it('una camera di un altro dispositivo non parte', async () => {
    await consent(elder, 'door')
    await assign('door', 'cam-a')
    const other = await rpc<string>(elder, 'register_device', { p_name: 'PC' })
    await expect(start('door', other)).rejects.toThrow('wrong_device')
  })
  it('la camera interna resta spenta finché il modulo non è attivo', async () => {
    await consent(elder, 'interior')
    await assign('interior', 'cam-b', 'living_room')
    await expect(start('interior')).rejects.toThrow('module_disabled')
  })
})

describe('zone', () => {
  it.each(['bathroom', 'bedroom'])('%s è rifiutato anche scrivendo direttamente nel database', async (room) => {
    await consent(elder, 'door')
    await expect(assign('door', 'cam-a', room)).rejects.toThrow('zone_not_allowed')
    await expect(rpc(elder, 'set_zone', { p_room: room, p_allowed: true })).rejects.toThrow('private_rooms_never_allowed')
    expect(() => sql(`insert into public.cameras (household_id, role, device_id, media_device_id, room)
      values ('${home}', 'door', '${device}', 'x', '${room}')`)).toThrow('no_camera_in_private_rooms')
  })
  it('escludere una stanza blocca la camera; solo l’anziano può riammetterla', async () => {
    await consent(elder, 'door')
    await assign('door', 'cam-a')
    await rpc(family, 'set_zone', { p_room: 'entrance', p_allowed: false })
    await expect(start('door')).rejects.toThrow('zone_not_allowed')
    await expect(rpc(family, 'set_zone', { p_room: 'entrance', p_allowed: true })).rejects.toThrow('not_allowed')
    await rpc(elder, 'set_zone', { p_room: 'entrance', p_allowed: true })
    await expect(start('door')).resolves.toHaveLength(1)
  })
})

describe('eventi, permessi e registro', () => {
  beforeEach(async () => {
    await consent(elder, 'door')
    await assign('door', 'cam-a')
  })
  it('gli esiti di una camera non valgono per l’altra e un evento si chiude una volta sola', async () => {
    const [e] = await start('door')
    await expect(rpc(elder, 'finish_check', { p_event: e.event_id, p_outcome: 'movement' })).rejects.toThrow('outcome_matches_camera')
    await rpc(elder, 'finish_check', { p_event: e.event_id, p_outcome: 'unsure' })
    await expect(rpc(elder, 'finish_check', { p_event: e.event_id, p_outcome: 'known_by_elder' })).rejects.toThrow('event_not_open')
  })
  it('la famiglia vede solo la camera autorizzata e la lettura è registrata', async () => {
    await doorEvent()
    expect(await rpc(family, 'list_events')).toEqual([])
    const user = await uid(family)
    await rpc(elder, 'set_camera_access', { p_user: user, p_role: 'interior', p_can_view: true })
    expect(await rpc(family, 'list_events')).toEqual([])
    await rpc(elder, 'set_camera_access', { p_user: user, p_role: 'door', p_can_view: true })
    expect(await rpc(family, 'list_events')).toHaveLength(1)
    const { data } = await elder.from('access_log').select('viewer_name, camera_role, event_count')
    expect(data).toEqual([{ viewer_name: 'Giulia', camera_role: 'door', event_count: 1 }])
    expect((await family.from('access_log').select('*')).data).toEqual([])
    await consent(elder, 'door', false)
    expect(await rpc(family, 'list_events')).toEqual([])
  })
  it('la famiglia non può darsi accesso, avviare controlli o leggere la tabella eventi', async () => {
    await doorEvent()
    const user = await uid(family)
    await expect(rpc(family, 'set_camera_access', { p_user: user, p_role: 'door', p_can_view: true })).rejects.toThrow('not_allowed')
    await expect(rpc(family, 'start_check', { p_role: 'door', p_device: device })).rejects.toThrow('not_allowed')
    expect((await family.from('events').select('*')).error?.message).toContain('permission denied')
    expect((await family.from('camera_access').insert({ household_id: home, user_id: user, camera_role: 'door' })).error?.message).toContain('permission denied')
  })
  it('il badante non vede eventi camera e non può essere autorizzato', async () => {
    await doorEvent()
    const caregiver = (await account()).db
    const code = await rpc(family, 'create_invite', { p_role: 'caregiver' })
    expect(await rpc(caregiver, 'redeem_invite', { p_code: code, p_display_name: 'Ana' })).toBe('ok')
    expect(await rpc(caregiver, 'list_events')).toEqual([])
    await expect(rpc(elder, 'set_camera_access', { p_user: await uid(caregiver), p_role: 'door', p_can_view: true })).rejects.toThrow('not_allowed')
    await expect(rpc(caregiver, 'create_invite', { p_role: 'elder' })).rejects.toThrow('not_allowed')
  })
  it('un altro nucleo non vede e non tocca nulla', async () => {
    const event = (await start('door'))[0].event_id
    const other = await newHome()
    const otherElder = await newElder(other.family.db)
    for (const table of ['households', 'household_members', 'devices', 'cameras', 'zones', 'consents', 'camera_access'])
      for (const who of [other.family.db, otherElder]) {
        const { data } = await who.from(table).select('*').eq(table === 'households' ? 'id' : 'household_id', home)
        expect(data, table).toEqual([])
      }
    await expect(rpc(otherElder, 'finish_check', { p_event: event, p_outcome: 'unsure' })).rejects.toThrow('event_not_open')
    await consent(otherElder, 'door')
    await expect(rpc(otherElder, 'assign_camera', { p_role: 'door', p_device: device, p_media_device_id: 'z', p_room: 'entrance' })).rejects.toThrow('foreign key')
  })
  it('chi non è autenticato non accede', async () => {
    expect((await client().from('households').select('*')).error).not.toBeNull()
    await expect(rpc(client(), 'list_events')).rejects.toThrow('permission denied')
  })
})

describe('retention e cancellazione', () => {
  beforeEach(async () => {
    await consent(elder, 'door')
    await assign('door', 'cam-a')
  })
  it('un evento scaduto sparisce subito dalla lista e viene poi eliminato', async () => {
    const id = await doorEvent()
    sql(`update public.events set expires_at = now() - interval '1 minute' where id = '${id}'`)
    expect(await rpc(elder, 'list_events')).toEqual([])
    sql('select private.purge_expired()')
    expect(eventCount()).toBe(0)
    expect(sql(`select count(*) from cron.job where jobname = 'purge-expired' and active`)).toBe('1')
  })
  it('accorciare la retention vale per quella camera e per il passato', async () => {
    await doorEvent()
    await rpc(elder, 'set_retention', { p_role: 'door', p_days: 1 })
    const [e] = await rpc(elder, 'list_events')
    expect(Date.parse(e.expires_at) - Date.parse(e.created_at)).toBe(86_400_000)
    expect(sql(`select retention_days from public.camera_settings where household_id = '${home}' and camera_role = 'interior'`)).toBe('30')
    await expect(rpc(elder, 'set_retention', { p_role: 'door', p_days: 90 })).rejects.toThrow('check')
    await expect(rpc(family, 'set_retention', { p_role: 'door', p_days: 30 })).rejects.toThrow('not_allowed')
  })
  it('l’anziano cancella gli eventi o tutto il nucleo', async () => {
    await doorEvent()
    expect(await rpc(elder, 'delete_events', { p_role: 'door' })).toBe(1)
    await doorEvent()
    const elderId = await uid(elder)
    await expect(rpc(family, 'delete_household')).rejects.toThrow('not_allowed')
    await rpc(elder, 'delete_household')
    for (const t of ['household_members', 'devices', 'cameras', 'consents', 'events', 'access_log', 'camera_access', 'zones'])
      expect(sql(`select count(*) from public.${t} where household_id = '${home}'`), t).toBe('0')
    expect(sql(`select count(*) from auth.users where id = '${elderId}'`)).toBe('0')
  })
})

describe('inviti', () => {
  it('il codice vale una volta, scade e i tentativi sono limitati', async () => {
    const code = await rpc<string>(family, 'create_invite', { p_role: 'family' })
    expect(code).toMatch(/^\d{8}$/)
    const a = (await account()).db
    expect(await rpc(a, 'redeem_invite', { p_code: code, p_display_name: 'Marco' })).toBe('ok')
    const b = (await account()).db
    expect(await rpc(b, 'redeem_invite', { p_code: code })).toBe('invalid_code')
    const second = await rpc<string>(family, 'create_invite', { p_role: 'family' })
    sql(`update private.invites set expires_at = now() - interval '1 second' where household_id = '${home}'`)
    for (let i = 0; i < 4; i++) expect(await rpc(b, 'redeem_invite', { p_code: second })).toBe('invalid_code')
    expect(await rpc(b, 'redeem_invite', { p_code: second })).toBe('too_many_attempts')
  })
  it('ricollegare l’anziano azzera consensi, permessi e camere', async () => {
    await consent(elder, 'door')
    await assign('door', 'cam-a')
    await rpc(elder, 'set_camera_access', { p_user: await uid(family), p_role: 'door', p_can_view: true })
    const next = await newElder(family)
    expect((await next.from('current_consents').select('granted')).data).toEqual([{ granted: false }, { granted: false }])
    expect((await next.from('cameras').select('*')).data).toEqual([])
    expect((await next.from('camera_access').select('*')).data).toEqual([])
    await expect(consent(elder, 'door')).rejects.toThrow('not_allowed')
  })
  it('un accesso anonimo non può creare una casa', async () => {
    const anon = client()
    await anon.auth.signInAnonymously()
    await expect(rpc(anon, 'create_household', { p_name: 'x', p_elder_name: 'x', p_display_name: 'x' })).rejects.toThrow('not_allowed')
  })
})

describe('registrazioni', () => {
  it('se chiuse, crea una casa solo un account approvato', async () => {
    const id = await uid((await account()).db)
    const attempt = (approve: string) => sql(`begin; update private.registration set open = false; ${approve}
      select set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true); set local role authenticated;
      select public.create_household('Casa', 'Giuseppe', 'Giulia'); rollback;`)
    expect(() => attempt('')).toThrow('registration_closed')
    expect(attempt(`insert into private.approved_accounts values ('${id}');`)).toMatch(/[0-9a-f-]{36}/)
  })
})
