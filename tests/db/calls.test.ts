import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeHandler } from '../../packages/db/supabase/functions/door-photo/handler.ts'
import { account, functionEnv, newElder, newHome, rpc, sql, uid } from '../helpers.ts'

const env = functionEnv()
let home: string, family: SupabaseClient, elder: SupabaseClient, giulia: string
let pushed: Request[]
const handler = makeHandler(env, async (input, init) => {
  if (input instanceof Request) { pushed.push(input); return new Response(null, { status: 201 }) }
  return fetch(input, init)
})
const notify = async (db: SupabaseClient, id: string) => handler(new Request(`http://f/door-photo?alert=${id}`, {
  method: 'POST', headers: { Authorization: `Bearer ${(await db.auth.getSession()).data.session!.access_token}` } }))
const send = async (over: object = {}, db = elder) => {
  const id = crypto.randomUUID()
  await rpc(db, 'send_call_alert', { p_id: id, p_recipient: giulia, p_money: 'yes', p_secrecy: 'no', p_identity: 'unsure', p_hurry: 'no', ...over })
  return id
}
const count = () => sql(`select count(*) from public.call_alerts where household_id = '${home}'`)
const list = (db: SupabaseClient) => rpc<any[]>(db, 'list_call_alerts')
async function join(role: string, name: string) {
  const db = (await account()).db
  await rpc(db, 'redeem_invite', { p_code: await rpc(family, 'create_invite', { p_role: role }), p_display_name: name })
  return db
}

beforeEach(async () => {
  pushed = []
  const h = await newHome()
  home = h.id
  family = h.family.db
  giulia = await uid(family)
  elder = await newElder(family)
})

describe('avvisi sulle telefonate', () => {
  it('li vede solo il familiare scelto; badante, altri familiari e altre case no', async () => {
    const marco = await join('family', 'Marco')
    const ana = await join('caregiver', 'Ana')
    const other = (await newHome()).family.db
    const id = await send()
    expect(await list(family)).toMatchObject([{ id, money: 'yes', secrecy: 'no', identity: 'unsure', hurry: 'no', acknowledged: false }])
    expect(await list(marco)).toEqual([])
    expect(await list(other)).toEqual([])
    await expect(list(ana)).rejects.toThrow('not_allowed')
    for (const db of [marco, ana, other, elder])
      await expect(rpc(db, 'acknowledge_call_alert', { p_id: id })).rejects.toThrow('not_allowed')
    for (const t of ['call_alerts', 'reported_numbers'])
      expect((await family.from(t).select('*')).error?.message).toContain('permission denied')
  })
  it('li manda solo l’anziano, e solo a un familiare della sua casa', async () => {
    const ana = await join('caregiver', 'Ana')
    const stranger = await newHome()
    await expect(send({ p_recipient: await uid(ana) })).rejects.toThrow('not_allowed')
    await expect(send({ p_recipient: await uid(stranger.family.db) })).rejects.toThrow('not_allowed')
    await expect(send({}, family)).rejects.toThrow('not_allowed')
    const id = await send()
    await expect(send({ p_id: id, p_recipient: await uid(stranger.family.db) }, await newElder(stranger.family.db))).rejects.toThrow('not_allowed')
    expect(count()).toBe('1')
  })
  it('ripetere l’invio non crea doppioni; la conferma arriva all’anziano', async () => {
    const id = await send()
    await send({ p_id: id })
    expect(count()).toBe('1')
    await rpc(family, 'acknowledge_call_alert', { p_id: id })
    expect(await list(elder)).toMatchObject([{ recipient_name: 'Giulia', acknowledged: true }])
  })
  it('cancellazione, scadenza e retention eliminano davvero', async () => {
    await send()
    await expect(rpc(family, 'delete_call_alerts')).rejects.toThrow('not_allowed')
    await rpc(elder, 'delete_call_alerts')
    expect(count()).toBe('0')
    const id = await send()
    sql(`update public.call_alerts set created_at = now() - interval '8 days' where id = '${id}'`)
    expect(await list(family)).toHaveLength(1)
    await rpc(elder, 'set_call_alert_days', { p_days: 7 })
    expect(count()).toBe('0')
    await expect(rpc(elder, 'set_call_alert_days', { p_days: 365 })).rejects.toThrow('check')
    const old = await send()
    sql(`update public.call_alerts set expires_at = now() where id = '${old}'`)
    expect(await list(family)).toEqual([])
    sql('select private.purge_expired()')
    expect(count()).toBe('0')
    await send()
    await rpc(elder, 'delete_household')
    expect(count()).toBe('0')
  })
  it('la notifica è vuota, una sola, e va solo al familiare scelto', async () => {
    const mine = 'https://fcm.googleapis.com/fcm/send/' + crypto.randomUUID()
    await rpc(family, 'save_push_subscription', { p_endpoint: mine })
    await rpc(await join('family', 'Marco'), 'save_push_subscription', { p_endpoint: mine + '-marco' })
    const id = await send()
    expect((await notify(family, id)).status).toBe(403)
    expect(await (await notify(elder, id)).json()).toEqual({ notified: true })
    expect((await notify(elder, id)).status).toBe(403)
    expect(pushed.map((r) => r.url)).toEqual([mine])
    expect(await pushed[0].text()).toBe('')
    expect(JSON.stringify([...pushed[0].headers])).not.toContain(id)
    await expect(rpc(elder, 'call_alert_endpoints', { p_id: id })).rejects.toThrow('permission denied')
  })
  it('senza notifiche attive lo dichiara', async () => {
    expect(await (await notify(elder, await send())).json()).toEqual({ notified: false })
  })
})

describe('numeri segnalati', () => {
  const report = (p_number: string, db = family) => rpc(db, 'report_number', { p_number, p_reason: 'scam' })
  const check = (p_number: string, db = elder) => rpc(db, 'check_number', { p_number })

  it('riconosce lo stesso numero scritto in modi diversi', async () => {
    await report('02 1234-5678')
    for (const n of ['0212345678', '+39 02 12345678', '0039 (02) 1234.5678']) expect(await check(n)).toBe('scam')
    expect(await check('0212345679')).toBeNull()
    await report('+390212345678')
    expect(await rpc(elder, 'list_reported_numbers')).toHaveLength(1)
    for (const bad of ['', '12', 'abc', '+39<script>']) await expect(report(bad)).rejects.toThrow('invalid_number')
  })
  it('l’elenco resta nella casa e lo modifica solo la famiglia', async () => {
    const ana = await join('caregiver', 'Ana')
    const other = (await newHome()).family.db
    await report('0212345678')
    const [{ id }] = await rpc(family, 'list_reported_numbers')
    expect(await check('0212345678', other)).toBeNull()
    await rpc(other, 'delete_reported_number', { p_id: id })
    expect(await check('0212345678')).toBe('scam')
    await expect(check('0212345678', ana)).rejects.toThrow('not_allowed')
    await expect(report('0212345678', elder)).rejects.toThrow('not_allowed')
    await expect(rpc(elder, 'delete_reported_number', { p_id: id })).rejects.toThrow('not_allowed')
    await rpc(family, 'delete_reported_number', { p_id: id })
    expect(await check('0212345678')).toBeNull()
  })
})
