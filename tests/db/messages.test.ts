import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeHandler } from '../../packages/db/supabase/functions/door-photo/handler.ts'
import { account, functionEnv, newElder, newHome, rpc, sql, uid } from '../helpers.ts'

let home: string, family: SupabaseClient, elder: SupabaseClient, giulia: string
const allow = (user = giulia, allowed = true, db = elder) => rpc(db, 'set_message_access', { p_user: user, p_allowed: allowed, p_text_version: 'test' })
const send = (body = 'Passo domani alle 10', db = family) => rpc<string>(db, 'send_message', { p_body: body })
const pending = async (db = elder) => (await rpc<any[]>(db, 'pending_message'))[0]
const answer = (id: string, a: string, db = elder) => rpc(db, 'answer_message', { p_id: id, p_answer: a })
const count = () => sql(`select count(*) from public.messages where household_id = '${home}'`)
async function join(role: string, name: string) {
  const db = (await account()).db
  await rpc(db, 'redeem_invite', { p_code: await rpc(family, 'create_invite', { p_role: role }), p_display_name: name })
  return db
}
beforeEach(async () => {
  const h = await newHome()
  home = h.id
  family = h.family.db
  giulia = await uid(family)
  elder = await newElder(family)
})

describe('messaggi', () => {
  it('scrive solo chi è scelto dall’anziano; gli altri non scrivono e non leggono', async () => {
    await expect(send()).rejects.toThrow('not_allowed')
    const ana = await join('caregiver', 'Ana'), marco = await join('family', 'Marco')
    const other = (await newHome()).family.db
    await expect(allow(await uid(ana))).rejects.toThrow('not_allowed')
    await expect(allow(await uid(other))).rejects.toThrow('not_allowed')
    await expect(allow(giulia, true, family)).rejects.toThrow('not_allowed')
    await allow()
    const id = await send('  Passo \n domani  ')
    expect(await pending()).toMatchObject({ id, name: 'Giulia', body: 'Passo domani' })
    for (const db of [ana, marco, other, elder]) await expect(send('x', db)).rejects.toThrow('not_allowed')
    for (const db of [marco, other]) {
      expect((await rpc(db, 'message_board')).messages).toEqual([])
      await rpc(db, 'delete_message', { p_id: id })
    }
    for (const db of [ana, marco, family]) await expect(answer(id, 'read', db)).rejects.toThrow('not_allowed')
    await expect(rpc(ana, 'message_board')).rejects.toThrow('not_allowed')
    for (const t of ['messages', 'message_access']) expect((await family.from(t).select('*')).error?.message).toContain('permission denied')
    expect(count()).toBe('1')
  })
  it('dal più vecchio; comparso, letto e prima risposta valida', async () => {
    await allow()
    const first = await send('uno'), second = await send('due')
    const mine = async () => (await rpc(family, 'message_board')).messages.find((m: any) => m.id === first)
    expect(await mine()).toMatchObject({ shown: false, answer: null })
    await rpc(elder, 'mark_message_shown', { p_id: first })
    expect(await mine()).toMatchObject({ shown: true, answer: null })
    expect((await pending()).id).toBe(first)
    await answer(first, 'read')
    await answer(first, 'read')
    await expect(answer(first, 'call_me')).rejects.toThrow('message_gone')
    expect(await mine()).toMatchObject({ answer: 'read' })
    expect((await pending()).id).toBe(second)
  })
  it('testo valido e numero limitato', async () => {
    await allow()
    for (const bad of ['', '   ', 'x'.repeat(301)]) await expect(send(bad)).rejects.toThrow('invalid_message')
    for (let i = 0; i < 5; i++) await send(`n. ${i}`)
    await expect(send('uno di troppo')).rejects.toThrow('too_many_messages')
  })
  it('revoca, cancellazione, scadenza e nuovo dispositivo eliminano davvero', async () => {
    await allow()
    await answer(await send('letto'), 'read')
    await send('non letto')
    await allow(giulia, false)
    expect(count()).toBe('1')
    await expect(send()).rejects.toThrow('not_allowed')
    await allow()
    await rpc(family, 'delete_message', { p_id: await send('ritirato') })
    expect(await pending()).toBeUndefined()
    await expect(rpc(family, 'delete_messages')).rejects.toThrow('not_allowed')
    await rpc(elder, 'delete_messages')
    expect(count()).toBe('0')
    const old = await send()
    sql(`update public.messages set created_at = now() - interval '8 days' where id = '${old}'`)
    await rpc(elder, 'set_message_days', { p_days: 7 })
    expect(count()).toBe('0')
    const gone = await send()
    sql(`update public.messages set expires_at = now() where id = '${gone}'`)
    expect(await pending()).toBeUndefined()
    sql('select private.purge_expired()')
    expect(count()).toBe('0')
    await send()
    const next = await newElder(family)
    expect(count()).toBe('0')
    expect(await pending(next)).toBeUndefined()
    await expect(send()).rejects.toThrow('not_allowed')
  })
  it('"Chiamami" avvisa una volta sola chi ha scritto, con notifica vuota; "Ho letto" non avvisa', async () => {
    const pushed: Request[] = []
    const handler = makeHandler(functionEnv(), async (input, init) => {
      if (input instanceof Request) { pushed.push(input); return new Response(null, { status: 201 }) }
      return fetch(input, init)
    })
    const push = async (id: string, db = elder) => handler(new Request(`http://f/door-photo?message=${id}`, {
      method: 'POST', headers: { Authorization: `Bearer ${(await db.auth.getSession()).data.session!.access_token}` } }))
    await rpc(family, 'save_push_subscription', { p_endpoint: 'https://fcm.googleapis.com/fcm/send/' + crypto.randomUUID() })
    await allow()
    const read = await send(), callMe = await send()
    await answer(read, 'read')
    expect((await push(read)).status).toBe(403)
    expect((await push(callMe)).status).toBe(403)
    await answer(callMe, 'call_me')
    expect((await push(callMe, family)).status).toBe(403)
    expect(await (await push(callMe)).json()).toEqual({ notified: true })
    expect((await push(callMe)).status).toBe(403)
    expect(pushed).toHaveLength(1)
    expect(await pushed[0].text()).toBe('')
    await expect(rpc(elder, 'message_endpoints', { p_id: callMe })).rejects.toThrow('permission denied')
  })
})
