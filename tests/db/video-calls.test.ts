import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it } from 'vitest'
import { makeHandler } from '../../packages/db/supabase/functions/door-photo/handler.ts'
import { account, functionEnv, newElder, newHome, rpc, sql, uid } from '../helpers.ts'

let home: string, family: SupabaseClient, elder: SupabaseClient, giulia: string, giuseppe: string
const consent = (granted = true, db = elder) => rpc(db, 'set_call_consent', { p_granted: granted, p_text_version: 'test' })
const allow = (user = giulia, allowed = true, db = elder) => rpc(db, 'set_call_access', { p_user: user, p_allowed: allowed })
const start = (db = family, callee = giuseppe) => rpc<string>(db, 'start_call', { p_callee: callee })
const status = async (db: SupabaseClient, id?: string) => (await rpc<any[]>(db, 'my_call', id ? { p_id: id } : {}))[0]
const reason = (id: string) => sql(`select ended_reason from public.calls where id = '${id}'`)
const age = (id: string, column: string, seconds: number) =>
  sql(`update public.calls set ${column} = ${column} - interval '${seconds} seconds' where id = '${id}'`)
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
  giuseppe = await uid(elder)
})

describe('chi può chiamare', () => {
  it('servono il consenso e la scelta della persona, in entrambe le direzioni', async () => {
    const both = async (ok: boolean) => {
      for (const [db, to] of [[family, giuseppe], [elder, giulia]] as const) {
        if (!ok) { await expect(start(db, to)).rejects.toThrow('not_allowed'); continue }
        await rpc(db, 'end_call', { p_id: await start(db, to) })
      }
    }
    await both(false)
    await allow()
    await both(false)
    await consent()
    await both(true)
    await allow(giulia, false)
    await both(false)
  })
  it('badante, familiare non scelto e altre case restano fuori', async () => {
    await consent(); await allow()
    const ana = await join('caregiver', 'Ana')
    const marco = await join('family', 'Marco')
    const other = await newHome()
    for (const db of [ana, marco, other.family.db]) await expect(start(db)).rejects.toThrow('not_allowed')
    await expect(start(family, await uid(marco))).rejects.toThrow('not_allowed')
    await expect(start(elder, await uid(ana))).rejects.toThrow('not_allowed')
    await expect(allow(await uid(ana))).rejects.toThrow('not_allowed')
    for (const db of [family, ana]) await expect(consent(true, db)).rejects.toThrow('not_allowed')
    const id = await start()
    for (const db of [marco, other.family.db]) {
      expect(await status(db, id)).toBeUndefined()
      await expect(rpc(db, 'answer_call', { p_id: id })).rejects.toThrow('call_ended')
      await rpc(db, 'end_call', { p_id: id })
    }
    expect((await status(family, id)).state).toBe('ringing')
    expect((await rpc(marco, 'call_board')).calls).toEqual([])
    for (const t of ['calls', 'call_access', 'call_consents'])
      expect((await family.from(t).select('*')).error?.message).toContain('permission denied')
  })
  it('un nuovo dispositivo dell’anziano riparte senza consenso', async () => {
    await consent(); await allow()
    const next = await newElder(family)
    await expect(start(family, await uid(next))).rejects.toThrow('not_allowed')
    await consent(true, next)
    await expect(start(family, await uid(next))).rejects.toThrow('not_allowed')
  })
})

describe('durata della chiamata', () => {
  beforeEach(async () => { await consent(); await allow() })

  it('la revoca chiude subito, anche mentre si parla', async () => {
    const id = await start()
    await rpc(elder, 'answer_call', { p_id: id })
    await consent(false)
    expect(await status(family, id)).toMatchObject({ state: 'ended', reason: 'revoked' })
    await consent()
    const second = await start()
    await allow(giulia, false)
    expect(reason(second)).toBe('revoked')
  })
  it('risponde solo chi è chiamato, entro 45 secondi', async () => {
    const id = await start()
    expect(await status(elder)).toMatchObject({ id, name: 'Giulia', incoming: true, state: 'ringing' })
    expect(await status(family)).toBeUndefined()
    await expect(rpc(family, 'answer_call', { p_id: id })).rejects.toThrow('call_ended')
    age(id, 'created_at', 46)
    expect(await status(elder)).toBeUndefined()
    await expect(rpc(elder, 'answer_call', { p_id: id })).rejects.toThrow('call_ended')
    expect(await status(family, id)).toMatchObject({ state: 'ended', reason: 'missed' })
  })
  it('esiti distinti: rifiutata, annullata, chiusa, interrotta, tempo finito', async () => {
    const run = async (answer: boolean, end: (id: string) => Promise<unknown>) => {
      const id = await start()
      if (answer) await rpc(elder, 'answer_call', { p_id: id })
      await end(id)
      return reason(id)
    }
    expect(await run(false, (id) => rpc(elder, 'end_call', { p_id: id }))).toBe('declined')
    expect(await run(false, (id) => rpc(family, 'end_call', { p_id: id }))).toBe('cancelled')
    expect(await run(true, (id) => rpc(elder, 'end_call', { p_id: id }))).toBe('hangup')
    expect(await run(true, (id) => rpc(elder, 'end_call', { p_id: id, p_lost: true }))).toBe('lost')
    expect(await run(true, async (id) => { age(id, 'answered_at', 1801); await status(elder, id) })).toBe('time_limit')
    expect(await run(true, async (id) => { age(id, 'seen_at', 91); sql('select private.close_stale_calls()') })).toBe('lost')
  })
  it('una chiamata alla volta; ricaricare la pagina non blocca la successiva', async () => {
    const marco = await join('family', 'Marco')
    await allow(await uid(marco))
    const id = await start()
    await expect(start(marco)).rejects.toThrow('busy')
    await expect(start(elder, giulia)).rejects.toThrow('busy')
    const again = await start()
    expect(reason(id)).toBe('cancelled')
    await rpc(elder, 'end_call', { p_id: again })
    await start(marco)
  })
  it('elenco, cancellazione e scadenza', async () => {
    const id = await start()
    await rpc(elder, 'end_call', { p_id: id })
    expect((await rpc(elder, 'call_board')).calls).toMatchObject([{ id, name: 'Giulia', outgoing: false, seconds: null }])
    await expect(rpc(family, 'delete_calls')).rejects.toThrow('not_allowed')
    age(id, 'created_at', 8 * 86400)
    await rpc(elder, 'set_call_days', { p_days: 7 })
    const count = () => sql(`select count(*) from public.calls where household_id = '${home}'`)
    expect(count()).toBe('0')
    const old = await start()
    await rpc(elder, 'end_call', { p_id: old })
    sql(`update public.calls set expires_at = now() where id = '${old}'; select private.purge_expired()`)
    expect(count()).toBe('0')
    await rpc(elder, 'end_call', { p_id: await start() })
    await rpc(elder, 'delete_calls')
    expect(count()).toBe('0')
  })
})

describe('canali e funzione server', () => {
  beforeEach(async () => { await consent(); await allow() })
  const open = (db: SupabaseClient, topic: string, got: string[] = [], self = false) => new Promise<{ status: string; ch: any }>((ok) => {
    const ch = db.channel(topic, { config: { private: true, broadcast: { self } } })
    ch.on('broadcast', { event: '*' }, (m) => { got.push(m.event) })
      .subscribe((s) => { if (s !== 'CLOSED') ok({ status: s, ch }) })
  })

  it('nel canale della chiamata entrano solo i due partecipanti; gli avvisi sono personali', async () => {
    const marco = await join('family', 'Marco')
    const stranger = (await newHome()).family.db
    const nudges: string[] = [], heard: string[] = []
    expect((await open(elder, `user:${giuseppe}`, nudges)).status).toBe('SUBSCRIBED')
    const id = await start()
    await expect.poll(() => nudges, { timeout: 5000 }).toContain('call')
    expect((await open(elder, `call:${id}`, heard)).status).toBe('SUBSCRIBED')
    const live = [marco, stranger].map((db) => open(db, `call:${id}`)) // mentre la chiamata è viva
    const mine = await open(family, `call:${id}`)
    expect(mine.status).toBe('SUBSCRIBED')
    await mine.ch.send({ type: 'broadcast', event: 'offer', payload: {} })
    await expect.poll(() => heard, { timeout: 5000 }).toEqual(['offer'])
    await rpc(elder, 'end_call', { p_id: id })
    await family.removeAllChannels()
    // Realtime impiega circa 5 secondi per rifiutare: i rifiuti si controllano insieme.
    const late = open(family, `call:${id}`)
    const refused = await Promise.all([late, open(marco, `user:${giuseppe}`), ...live])
    expect(refused.map((r) => r.status)).toEqual(Array(4).fill('CHANNEL_ERROR'))
    expect(sql(`select count(*) from realtime.messages where topic = 'call:${id}'`)).toBe('0')
    await Promise.all([elder, family, marco, stranger].map((d) => d.removeAllChannels()))
  }, 40_000)

  it('credenziali solo ai partecipanti di una chiamata viva; notifica vuota, una sola, al familiare', async () => {
    const pushed: Request[] = [], turn: any[] = []
    const handler = makeHandler({ ...functionEnv(), turnId: 'chiave', turnToken: 'segreto' }, async (input, init) => {
      if (input instanceof Request) { pushed.push(input); return new Response(null, { status: 201 }) }
      if (String(input).startsWith('https://rtc.live.cloudflare.com/')) { turn.push(init); return Response.json({ iceServers: [{ urls: ['turn:x'] }] }) }
      return fetch(input, init)
    })
    const ask = async (db: SupabaseClient, id: string) => handler(new Request(`http://f/door-photo?call=${id}`, {
      method: 'POST', headers: { Authorization: `Bearer ${(await db.auth.getSession()).data.session!.access_token}` } }))
    await rpc(family, 'save_push_subscription', { p_endpoint: 'https://fcm.googleapis.com/fcm/send/' + crypto.randomUUID() })
    const marco = await join('family', 'Marco')
    const id = await start(elder, giulia)
    expect((await ask(marco, id)).status).toBe(403)
    expect(turn).toHaveLength(0)
    const answer = await (await ask(elder, id)).json()
    expect(answer).toEqual({ notified: true, iceServers: [{ urls: ['turn:x'] }] })
    expect(JSON.stringify(answer)).not.toContain('segreto')
    await ask(elder, id)
    await ask(family, id)
    expect(pushed).toHaveLength(1)
    expect(await pushed[0].text()).toBe('')
    expect(turn[0].body).toBe('{"ttl":2400}')
    await rpc(elder, 'end_call', { p_id: id })
    expect((await ask(elder, id)).status).toBe(403)
    await expect(rpc(elder, 'call_endpoints', { p_id: id })).rejects.toThrow('permission denied')
  })
})
