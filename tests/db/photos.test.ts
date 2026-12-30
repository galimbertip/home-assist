import { webcrypto } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it } from 'vitest'
import { decrypt, encrypt, makeHandler, pushRequest } from '../../packages/db/supabase/functions/door-photo/handler.ts'
import { account, consent, doorEvent, functionEnv, newElder, newHome, photoConsent, rpc, sql, uid } from '../helpers.ts'

const env = functionEnv()
const JPEG = Uint8Array.from([0xff, 0xd8, ...new TextEncoder().encode('volto-riconoscibile'.repeat(50))])
const FCM = 'https://fcm.googleapis.com/fcm/send/'
let home: string, family: SupabaseClient, elder: SupabaseClient, event: string
let pushed: Request[], pushStatus: number
// Database e permessi veri; si intercetta solo la chiamata ai servizi push esterni.
const handler = makeHandler(env, async (input, init) => {
  if (input instanceof Request) { pushed.push(input); return new Response(null, { status: pushStatus }) }
  return fetch(input, init)
})
const token = async (db: SupabaseClient) => `Bearer ${(await db.auth.getSession()).data.session!.access_token}`
const post = async (db: SupabaseClient, body: Uint8Array<ArrayBuffer> = JPEG, ev = event) =>
  handler(new Request(`http://f/door-photo?event=${ev}`, { method: 'POST', headers: { Authorization: await token(db) }, body }))
const get = async (db: SupabaseClient, id: string) =>
  handler(new Request(`http://f/door-photo?request=${id}`, { headers: { Authorization: await token(db) } }))
const sendPhoto = async () => (await (await post(elder)).json()).id as string
const stored = () => sql(`select count(*) from public.photo_requests where household_id = '${home}' and ciphertext is not null`)
async function join(role: string, name: string) {
  const db = (await account()).db
  await rpc(db, 'redeem_invite', { p_code: await rpc(family, 'create_invite', { p_role: role }), p_display_name: name })
  return db
}

beforeEach(async () => {
  pushed = []
  pushStatus = 201
  const h = await newHome()
  home = h.id
  family = h.family.db
  elder = await newElder(family)
  await consent(elder, 'door')
  await photoConsent(elder, await uid(family))
  event = await doorEvent(elder)
})

describe('consenso e destinatario', () => {
  it('senza consenso all’invio, o con la porta revocata, la foto è rifiutata', async () => {
    await photoConsent(elder, null)
    const res = await post(elder)
    expect([res.status, await res.json()]).toEqual([403, { error: 'photo_consent_missing' }])
    await photoConsent(elder, await uid(family))
    await consent(elder, 'door', false)
    expect((await post(elder)).status).toBe(403)
    expect(sql(`select count(*) from public.photo_requests where household_id = '${home}'`)).toBe('0')
  })
  it('la vede solo il familiare scelto, e ogni apertura è registrata', async () => {
    const other = await join('family', 'Marco')
    const caregiver = await join('caregiver', 'Ana')
    const stranger = await newHome()
    const id = await sendPhoto()
    for (const db of [other, caregiver, stranger.family.db, elder]) {
      expect((await get(db, id)).status).toBe(403)
      expect((await rpc(db, 'my_photo_requests')).requests).toEqual([])
      await expect(rpc(db, 'answer_photo', { p_id: id, p_answer: 'will_call' })).rejects.toThrow(/not_allowed|answer_not_accepted/)
    }
    const res = await get(family, id)
    expect(res.headers.get('Cache-Control')).toBe('no-store')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(JPEG)
    await get(family, id)
    const { data } = await elder.from('access_log').select('viewer_name, area')
    expect(data).toEqual([{ viewer_name: 'Giulia', area: 'photo' }, { viewer_name: 'Giulia', area: 'photo' }])
  })
  it('un badante non può essere scelto; la famiglia non può scegliersi né inviare', async () => {
    const caregiver = await join('caregiver', 'Ana')
    await expect(photoConsent(elder, await uid(caregiver))).rejects.toThrow('not_allowed')
    await expect(photoConsent(family, await uid(family))).rejects.toThrow('not_allowed')
    expect((await post(family)).status).toBe(403)
  })
  it('tabelle e funzioni interne non sono raggiungibili dalle app', async () => {
    const id = await sendPhoto()
    for (const t of ['photo_requests', 'photo_consents', 'push_subscriptions'])
      expect((await family.from(t).select('*')).error?.message).toContain('permission denied')
    for (const db of [family, elder]) {
      await expect(rpc(db, 'attach_photo', { p_id: id, p_ciphertext: '' })).rejects.toThrow('permission denied')
      await expect(rpc(db, 'forget_push_endpoint', { p_endpoint: 'x' })).rejects.toThrow('permission denied')
    }
    expect((await handler(new Request('http://f/door-photo?request=x'))).status).toBe(401)
    expect((await handler(new Request('http://f/door-photo?request=x', { headers: { Authorization: 'Bearer falso' } }))).status).toBe(403)
  })
})

describe('cifratura ed eliminazione', () => {
  it('nel database la foto è illeggibile senza la chiave e legata alla sua richiesta', async () => {
    const id = await sendPhoto()
    const hex = sql(`select encode(ciphertext, 'hex') from public.photo_requests where id = '${id}'`)
    expect(hex).not.toContain(Buffer.from('volto').toString('hex'))
    const cipher = Buffer.from(hex, 'hex').toString('base64')
    const wrong = { ...env, photoKey: Buffer.alloc(32, 7).toString('base64') }
    await expect(decrypt(wrong, id, cipher)).rejects.toThrow()
    await expect(decrypt(env, crypto.randomUUID(), cipher)).rejects.toThrow()
    expect(await encrypt(env, id, JPEG)).not.toBe(await encrypt(env, id, JPEG))
  })
  it.each([
    ['revoca dell’invio', () => photoConsent(elder, null)],
    ['revoca della porta', () => consent(elder, 'door', false)],
    ['cancellazione delle foto', () => rpc(elder, 'delete_photos')],
    ['cancellazione degli eventi', () => rpc(elder, 'delete_events', { p_role: 'door' })],
    ['cancellazione della casa', () => rpc(elder, 'delete_household')],
    ['cambio di familiare', async () => photoConsent(elder, await uid(await join('family', 'Marco')))],
  ])('%s: la foto è eliminata subito', async (_name, act) => {
    const id = await sendPhoto()
    expect(stored()).toBe('1')
    await act()
    expect(stored()).toBe('0')
    expect((await get(family, id)).status).toBe(403)
  })
  it('la scadenza blocca subito e poi elimina; accorciarla vale per il passato', async () => {
    const id = await sendPhoto()
    sql(`update public.photo_requests set created_at = now() - interval '2 hours' where id = '${id}'`)
    expect((await get(family, id)).status).toBe(200)
    await rpc(elder, 'set_photo_retention', { p_hours: 1 })
    expect(stored()).toBe('0')
    await expect(rpc(elder, 'set_photo_retention', { p_hours: 48 })).rejects.toThrow('check')
    event = await doorEvent(elder)
    const second = await sendPhoto()
    sql(`update public.photo_requests set photo_expires_at = now() where id = '${second}'`)
    expect((await get(family, second)).status).toBe(403)
    sql('select private.expire_photos()')
    expect(stored()).toBe('0')
    expect(sql(`select count(*) from cron.job where jobname = 'expire-photos' and active`)).toBe('1')
  })
  it('un nuovo dispositivo dell’anziano non eredita il consenso', async () => {
    const id = await sendPhoto()
    await newElder(family)
    expect((await get(family, id)).status).toBe(403)
    sql('select private.expire_photos()')
    expect(stored()).toBe('0')
  })
  it('fuori dalla regione UE scelta la funzione rifiuta la foto', async () => {
    const at = (region: string) => makeHandler({ ...env, region })
    const req = async () => new Request(`http://f/door-photo?event=${event}`, { method: 'POST', headers: { Authorization: await token(elder) }, body: JPEG })
    expect((await at('us-east-1')(await req())).status).toBe(503)
    expect(stored()).toBe('0')
    expect((await at('eu-west-1')(await req())).status).toBe(200)
  })
  it('file non validi, troppo grandi o eventi altrui sono rifiutati', async () => {
    expect((await post(elder, new TextEncoder().encode('<svg/>'))).status).toBe(400)
    const big = new Uint8Array(1_000_001)
    big.set([0xff, 0xd8])
    expect((await post(elder, big)).status).toBeGreaterThanOrEqual(400)
    const other = await newHome()
    const otherElder = await newElder(other.family.db)
    await consent(otherElder, 'door')
    await photoConsent(otherElder, await uid(other.family.db))
    expect((await post(otherElder)).status).toBe(403)
    expect(stored()).toBe('0')
    expect((await post(elder)).status).toBe(200) // dopo un invio fallito si può riprovare
    expect((await post(elder)).status).toBe(403) // ma una sola foto per evento
  })
})

describe('risposte', () => {
  const answer = (id: string, a: string) => rpc(family, 'answer_photo', { p_id: id, p_answer: a })
  const status = async (id: string) => (await rpc(elder, 'photo_review_status', { p_id: id }))[0]

  it('vale solo la prima, e "la conosco" richiede di aver visto la foto', async () => {
    const id = await sendPhoto()
    expect(await status(id)).toMatchObject({ answer: null })
    await expect(answer(id, 'known')).rejects.toThrow('answer_not_accepted')
    await get(family, id)
    await answer(id, 'known')
    await expect(answer(id, 'do_not_open')).rejects.toThrow('answer_not_accepted')
    expect((await rpc(family, 'my_photo_requests')).requests[0].answer_seen).toBe(false)
    expect((await status(id)).answer).toBe('known')
    expect((await rpc(family, 'my_photo_requests')).requests[0].answer_seen).toBe(true)
  })
  it('dopo 2 minuti la risposta non è più accettata', async () => {
    const id = await sendPhoto()
    sql(`update public.photo_requests set sent_at = now() - interval '121 seconds' where id = '${id}'`)
    expect(await status(id)).toEqual({ answer: null, seconds_left: 0 })
    await expect(answer(id, 'do_not_open')).rejects.toThrow('answer_not_accepted')
  })
})

describe('notifiche', () => {
  const subscribe = (endpoint: string, db = family) => rpc(db, 'save_push_subscription', { p_endpoint: endpoint })

  it('è vuota: nessuna foto, nome o identificativo; arriva solo al familiare scelto', async () => {
    const mine = FCM + crypto.randomUUID()
    await subscribe(mine)
    await subscribe(FCM + crypto.randomUUID(), await join('family', 'Marco'))
    const body = await (await post(elder)).json()
    expect(body.notified).toBe(true)
    expect(pushed.map((r) => r.url)).toEqual([mine])
    expect(await pushed[0].text()).toBe('')
    const visible = JSON.stringify([...pushed[0].headers])
    for (const secret of [body.id, home, event, 'Giulia', 'Giuseppe']) expect(visible).not.toContain(secret)
  })
  it('la firma VAPID è valida per il servizio push', async () => {
    const auth = (await pushRequest(env, FCM + 'x')).headers.get('Authorization')!
    const [, h, p, s, k] = auth.match(/^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/)!
    expect(JSON.parse(Buffer.from(p, 'base64url').toString()).aud).toBe('https://fcm.googleapis.com')
    const key = await webcrypto.subtle.importKey('raw', Buffer.from(k, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
    expect(await webcrypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(s, 'base64url'), Buffer.from(`${h}.${p}`))).toBe(true)
  })
  it('senza iscrizioni lo dichiara; un indirizzo scaduto viene dimenticato', async () => {
    expect((await (await post(elder)).json()).notified).toBe(false)
    const gone = FCM + crypto.randomUUID()
    await subscribe(gone)
    pushStatus = 410
    event = await doorEvent(elder)
    const res = await post(elder)
    expect([res.status, (await res.json()).notified]).toEqual([200, false])
    expect(sql(`select count(*) from public.push_subscriptions where endpoint = '${gone}'`)).toBe('0')
  })
  it('accetta solo servizi push noti', async () => {
    for (const bad of ['http://127.0.0.1:54321/', 'https://example.com/', 'https://fcm.googleapis.com.example.com/', 'https://fcm.googleapis.com@example.com/'])
      await expect(subscribe(bad)).rejects.toThrow('check')
    await expect(subscribe(FCM + 'x', elder)).rejects.toThrow('not_allowed')
  })
})
