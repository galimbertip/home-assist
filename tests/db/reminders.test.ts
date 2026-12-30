import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it } from 'vitest'
import { account, newElder, newHome, reminderConsent, romeTime, rpc, saveReminder, shiftOccurrence, sql, uid } from '../helpers.ts'

let home: string, family: SupabaseClient, elder: SupabaseClient
const board = (db: SupabaseClient) => rpc(db, 'reminder_board')
const due = () => rpc<any[]>(elder, 'due_reminders')
const status = async () => (await board(family)).log[0]?.status
/** Crea un promemoria e una scadenza arrivata da `minutes` minuti. */
async function dueSince(minutes: number, kind = 'medicine') {
  await saveReminder(family, { p_kind: kind })
  const id = sql(`insert into public.reminder_occurrences (household_id, reminder_id, kind, name, due_at, prompt_at, deadline, expires_at)
    select household_id, id, kind, name, t, t, t + interval '30 minutes', t + interval '30 days'
    from public.reminders, (select now() - interval '${minutes} minutes' as t) x where household_id = '${home}' returning id`).split('\n')[0]
  return id
}

beforeEach(async () => {
  const h = await newHome()
  home = h.id
  family = h.family.db
  elder = await newElder(family)
  await reminderConsent(elder)
  await rpc(elder, 'set_reminder_access', { p_user: await uid(family), p_can_view: true })
})

describe('consenso e permessi', () => {
  it('senza consenso, o dopo la revoca, niente promemoria e niente dati alla famiglia', async () => {
    await dueSince(5)
    expect(await due()).toHaveLength(1)
    await reminderConsent(elder, false)
    expect(await due()).toEqual([])
    expect(await board(family)).toMatchObject({ consent: false, allowed: false, reminders: [], log: [], next: null })
    await expect(saveReminder(family)).rejects.toThrow('not_allowed')
    sql(`update public.reminders set updated_at = now() - interval '2 days' where household_id = '${home}'`)
    sql('select private.generate_occurrences()')
    expect(sql(`select count(*) from public.reminder_occurrences where household_id = '${home}'`)).toBe('0')
  })
  it('il consenso ai promemoria non vale per le camere, e viceversa', async () => {
    await expect(rpc(elder, 'start_check', { p_role: 'door', p_device: null })).rejects.toThrow('consent_missing')
    await reminderConsent(elder, false)
    await rpc(elder, 'set_consent', { p_role: 'door', p_granted: true, p_text_version: 't' })
    expect((await board(elder)).consent).toBe(false)
  })
  it('solo l’anziano dà consenso e accesso; un familiare non autorizzato non vede nulla', async () => {
    await expect(reminderConsent(family)).rejects.toThrow('not_allowed')
    const other = (await account()).db
    const code = await rpc(family, 'create_invite', { p_role: 'family' })
    await rpc(other, 'redeem_invite', { p_code: code, p_display_name: 'Marco' })
    await dueSince(5)
    expect(await board(other)).toMatchObject({ allowed: false, reminders: [], log: [] })
    await expect(rpc(other, 'set_reminder_access', { p_user: await uid(other), p_can_view: true })).rejects.toThrow('not_allowed')
  })
  it('badante e altra famiglia non vedono e non toccano nulla', async () => {
    const id = await dueSince(5)
    const caregiver = (await account()).db
    const code = await rpc(family, 'create_invite', { p_role: 'caregiver' })
    await rpc(caregiver, 'redeem_invite', { p_code: code, p_display_name: 'Ana' })
    expect(await board(caregiver)).toMatchObject({ allowed: false, reminders: [], log: [] })
    await expect(rpc(elder, 'set_reminder_access', { p_user: await uid(caregiver), p_can_view: true })).rejects.toThrow('not_allowed')
    const other = await newHome()
    const otherElder = await newElder(other.family.db)
    await reminderConsent(otherElder)
    expect((await board(otherElder)).log).toEqual([])
    await expect(rpc(otherElder, 'confirm_reminder', { p_id: id })).rejects.toThrow('reminder_closed')
    await rpc(otherElder, 'set_reminder_access', { p_user: await uid(other.family.db), p_can_view: true })
    const reminder = sql(`select id from public.reminders where household_id = '${home}'`)
    await expect(saveReminder(other.family.db, { p_id: reminder })).rejects.toThrow('not_found')
    await expect(rpc(other.family.db, 'delete_reminder', { p_id: reminder })).rejects.toThrow('not_found')
    for (const t of ['reminders', 'reminder_occurrences', 'reminder_consents', 'reminder_access'])
      expect((await family.from(t).select('*')).error?.message).toContain('permission denied')
  })
  it('un nuovo dispositivo dell’anziano non eredita consenso e accessi', async () => {
    await dueSince(5)
    const next = await newElder(family)
    expect((await board(next)).consent).toBe(false)
    expect((await board(family)).allowed).toBe(false)
    await reminderConsent(next)
    expect((await board(family)).allowed).toBe(false)
  })
  it('la famiglia non risponde al posto dell’anziano', async () => {
    const id = await dueSince(5)
    for (const fn of ['confirm_reminder', 'undo_reminder', 'snooze_reminder', 'mark_reminder_shown'])
      await expect(rpc(family, fn, { p_id: id })).rejects.toThrow('not_allowed')
  })
  it('la lettura della famiglia è registrata, senza ripetizioni a ogni aggiornamento', async () => {
    await board(family)
    await board(family)
    const { data } = await elder.from('access_log').select('viewer_name, area, camera_role')
    expect(data).toEqual([{ viewer_name: 'Giulia', area: 'reminders', camera_role: null }])
  })
})

describe('scadenze', () => {
  const schedule = (from: string, to: string) =>
    sql(`select to_char(due_at at time zone 'UTC', 'MM-DD HH24:MI') from private.schedule('${home}', '${from}', '${to}') order by due_at`).split('\n')

  it('una scadenza è generata una volta sola, anche con richieste ripetute', async () => {
    await saveReminder(family, { p_times: [romeTime(-3)] })
    expect(await due()).toEqual([]) // creata dopo l'orario: non vale per il passato
    sql(`update public.reminders set updated_at = now() - interval '2 hours' where household_id = '${home}'`)
    sql(`update public.reminder_consents set created_at = now() - interval '2 hours' where household_id = '${home}'`)
    await Promise.all([due(), due(), board(family), board(elder)])
    sql('select private.generate_occurrences()')
    expect(sql(`select count(*) from public.reminder_occurrences where household_id = '${home}'`)).toBe('1')
    expect(await due()).toHaveLength(1)
    expect(sql(`select count(*) from cron.job where jobname = 'generate-occurrences' and active`)).toBe('1')
  })
  it('l’ora locale è rispettata nei due cambi dell’ora', async () => {
    await saveReminder(family, { p_times: ['08:00', '02:30'] })
    // 28 marzo 2027: le 02:30 non esistono, il promemoria arriva alle 03:30 (01:30 UTC)
    expect(schedule('2027-03-27 12:00+00', '2027-03-28 12:00+00')).toEqual(['03-28 01:30', '03-28 06:00'])
    expect(schedule('2027-03-26 12:00+00', '2027-03-27 12:00+00')).toEqual(['03-27 01:30', '03-27 07:00'])
    // 31 ottobre 2027: le 02:30 capitano due volte, il promemoria una sola
    expect(schedule('2027-10-30 12:00+00', '2027-10-31 12:00+00')).toEqual(['10-31 01:30', '10-31 07:00'])
  })
  it('i giorni della settimana sono rispettati', async () => {
    await saveReminder(family, { p_times: ['12:00'], p_weekdays: [1, 7] })
    expect(schedule('2027-01-03 00:00+00', '2027-01-09 23:00+00')).toEqual(['01-03 11:00', '01-04 11:00'])
  })
  it('valori non validi rifiutati; in pausa ed eliminato non chiedono più nulla', async () => {
    await expect(saveReminder(family, { p_times: [] })).rejects.toThrow('check')
    await expect(saveReminder(family, { p_weekdays: [8] })).rejects.toThrow('check')
    await expect(saveReminder(family, { p_name: ' ' })).rejects.toThrow('check')
    await dueSince(5)
    const id = sql(`select id from public.reminders where household_id = '${home}'`)
    await saveReminder(family, { p_id: id, p_active: false })
    expect(await due()).toEqual([])
    expect((await board(elder)).next).toBeNull()
    await rpc(family, 'delete_reminder', { p_id: id })
    expect((await board(elder)).reminders).toEqual([])
  })
})

describe('risposte', () => {
  it('conferma, doppio tocco e annullamento', async () => {
    const id = await dueSince(5)
    await Promise.all([rpc(elder, 'confirm_reminder', { p_id: id }), rpc(elder, 'confirm_reminder', { p_id: id })])
    expect(await status()).toBe('confirmed')
    expect(await due()).toEqual([])
    await rpc(elder, 'undo_reminder', { p_id: id })
    expect(await due()).toHaveLength(1)
    await rpc(elder, 'confirm_reminder', { p_id: id })
    sql(`update public.reminder_occurrences set confirmed_at = now() - interval '6 minutes' where id = '${id}'`)
    await expect(rpc(elder, 'undo_reminder', { p_id: id })).rejects.toThrow('reminder_closed')
  })
  it('"No, dopo" ripropone dopo 15 minuti, al massimo due volte', async () => {
    const id = await dueSince(1)
    await rpc(elder, 'snooze_reminder', { p_id: id })
    expect(await due()).toEqual([])
    expect(await status()).toBe('postponed')
    await expect(rpc(elder, 'snooze_reminder', { p_id: id })).rejects.toThrow('reminder_closed')
    shiftOccurrence(id, 14)
    expect(await due()).toEqual([])
    shiftOccurrence(id, 1)
    expect((await due())[0].can_snooze).toBe(true)
    await rpc(elder, 'snooze_reminder', { p_id: id })
    shiftOccurrence(id, 15)
    expect((await due())[0].can_snooze).toBe(false)
    await expect(rpc(elder, 'snooze_reminder', { p_id: id })).rejects.toThrow('reminder_closed')
    shiftOccurrence(id, 15)
    expect(await due()).toEqual([])
    expect(await status()).toBe('unconfirmed')
  })
  it('a 30 minuti distingue "non confermato" da "non mostrato" e non accetta più conferme', async () => {
    const id = await dueSince(29)
    expect(await status()).toBe('waiting')
    shiftOccurrence(id, 1)
    expect(await status()).toBe('not_shown')
    expect(await due()).toEqual([])
    await expect(rpc(elder, 'confirm_reminder', { p_id: id })).rejects.toThrow('reminder_closed')
    await rpc(elder, 'mark_reminder_shown', { p_id: id })
    expect(await status()).toBe('not_shown') // non si può segnare come mostrato a posteriori
    sql(`update public.reminder_occurrences set shown_at = due_at where id = '${id}'`)
    expect(await status()).toBe('unconfirmed')
  })
  it('scadenza e cancellazione eliminano i dati', async () => {
    const id = await dueSince(5)
    await rpc(elder, 'set_reminder_retention', { p_days: 1 })
    shiftOccurrence(id, 1441)
    sql(`update public.reminder_occurrences set expires_at = due_at + interval '1 day' where id = '${id}'`)
    expect((await board(family)).log).toEqual([])
    sql('select private.purge_expired()')
    expect(sql(`select count(*) from public.reminder_occurrences where id = '${id}'`)).toBe('0')
    await expect(rpc(family, 'delete_reminder_data')).rejects.toThrow('not_allowed')
    await rpc(elder, 'delete_reminder_data')
    expect((await board(elder)).reminders).toEqual([])
  })
})
