import AxeBuilder from '@axe-core/playwright'
import { type Page, expect, test } from '@playwright/test'
import { newHome, reminderConsent, rpc, saveReminder, shiftOccurrence, sql, uid } from '../helpers.ts'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
const a11y = async (page: Page) =>
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([])
const smallest = (page: Page) => page.evaluate(() => Math.min(...[...document.querySelectorAll('#root *')]
  .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
  .map((e) => parseFloat(getComputedStyle(e).fontSize))))
const pollNow = (page: Page) => page.clock.fastForward(21_000)

/** Anziano collegato, con consenso dato dall'interfaccia e famiglia autorizzata. */
async function ready(page: Page) {
  const home = await newHome()
  const code = await rpc<string>(home.family.db, 'create_invite', { p_role: 'elder' })
  await page.clock.install()
  await page.addInitScript(() => {
    const w = window as any
    w.notes = 0
    w.locks = 0
    const start = OscillatorNode.prototype.start
    OscillatorNode.prototype.start = function (t) { w.notes++; start.call(this, t) }
    if (navigator.wakeLock) navigator.wakeLock.request = async () => { w.locks++; return { release: async () => {} } as any }
  })
  await page.goto('/')
  await page.getByLabel(/codice di 8 cifre/).fill(code)
  await button(page, 'Entra').click()
  await button(page, 'Promemoria').click()
  await button(page, 'Sì, acconsento').click()
  await page.getByLabel('Giulia').click()
  await expect(page.getByLabel('Giulia')).toBeChecked()
  expect(await smallest(page)).toBeGreaterThanOrEqual(28)
  await a11y(page)
  await button(page, 'Torna indietro').click()
  return home
}
async function occurrence(home: { id: string; family: { db: any } }, minutes: number, over = {}) {
  await saveReminder(home.family.db, over)
  return sql(`insert into public.reminder_occurrences (household_id, reminder_id, kind, name, due_at, prompt_at, deadline, expires_at)
    select household_id, id, kind, name, t, t, t + interval '30 minutes', t + interval '30 days'
    from public.reminders, (select now() - interval '${minutes} minutes' as t) x where household_id = '${home.id}' returning id`).split('\n')[0]
}
const log = async (home: { family: { db: any } }) => (await rpc(home.family.db, 'reminder_board')).log[0]

test('promemoria: suono e testo senza voce italiana, conferma, annullamento, una volta sola', async ({ page }, info) => {
  const home = await ready(page)
  await expect.poll(() => page.evaluate(() => (window as any).locks)).toBeGreaterThan(0)
  const id = await occurrence(home, 1)
  await pollNow(page)
  await expect(page.getByRole('heading', { name: 'È ora della medicina' })).toBeVisible()
  await expect(page.getByText('Pastiglia della pressione')).toBeVisible()
  expect(await page.evaluate(() => speechSynthesis.getVoices().filter((v) => v.lang.startsWith('it')).length)).toBe(0)
  expect(await page.evaluate(() => (window as any).notes)).toBeGreaterThan(0)
  expect(await smallest(page)).toBeGreaterThanOrEqual(28)
  await a11y(page)
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.screenshot({ path: info.outputPath('promemoria.png'), fullPage: true })
  await expect.poll(() => sql(`select shown_at is not null from public.reminder_occurrences where id = '${id}'`)).toBe('t')

  await button(page, 'Sì, presa').dblclick()
  await expect(page.getByRole('heading', { name: 'Va bene, l’ho segnato' })).toBeVisible()
  expect((await log(home)).status).toBe('confirmed')
  await button(page, 'Ho sbagliato, annulla').click()
  await button(page, 'Sì, presa').press('Enter')
  // Rete lenta: il promemoria già confermato non deve ricomparire nemmeno per un istante.
  await page.route('**/rpc/due_reminders', async (r) => { await new Promise((ok) => setTimeout(ok, 700)); await r.continue() })
  await button(page, 'Bene').click()
  await expect(page.getByRole('heading', { name: /Giuseppe/ })).toBeVisible({ timeout: 400 })
  await page.unrouteAll({ behavior: 'wait' })
  await page.reload()
  await expect(page.getByRole('heading', { name: /Giuseppe/ })).toBeVisible()
  await expect(page.getByText(/Prossimo promemoria/)).toBeVisible()
  await expect(page.getByText('È ora della medicina')).toHaveCount(0)
  await a11y(page)
})

test('"No, dopo" ripropone dopo 15 minuti, al massimo due volte', async ({ page }) => {
  const home = await ready(page)
  const id = await occurrence(home, 0, { p_kind: 'meal', p_name: 'Pranzo' })
  for (let i = 0; i < 2; i++) {
    await pollNow(page)
    await expect(page.getByRole('heading', { name: 'È ora di mangiare' })).toBeVisible()
    await button(page, 'No, dopo').click()
    await button(page, 'Bene').click()
    shiftOccurrence(id, 14)
    await pollNow(page)
    await expect(page.getByRole('heading', { name: /Giuseppe/ })).toBeVisible()
    shiftOccurrence(id, 1)
  }
  await pollNow(page)
  await expect(button(page, 'Sì, ho mangiato')).toBeVisible()
  await expect(button(page, 'No, dopo')).toHaveCount(0)
})

test('oltre il tempo nessun invito a prendere il farmaco', async ({ page }) => {
  const home = await ready(page)
  const id = await occurrence(home, 1)
  await pollNow(page)
  await expect(button(page, 'Sì, presa')).toBeVisible()
  shiftOccurrence(id, 30)
  await page.clock.fastForward(30 * 60_000)
  await expect(page.getByText(/senta la famiglia o il medico/)).toBeVisible()
  await expect(page.getByText(/È ora|L’ha presa/)).toHaveCount(0)
  await expect(button(page, 'Sì, presa')).toHaveCount(0)
  await a11y(page)
  expect((await log(home)).status).toBe('unconfirmed')
})

test('tablet sospeso: al risveglio l’invito scaduto sparisce', async ({ page }) => {
  const home = await ready(page)
  const id = await occurrence(home, 1)
  await pollNow(page)
  await expect(button(page, 'Sì, presa')).toBeVisible()
  shiftOccurrence(id, 30) // passa il tempo reale, non quello dei timer della pagina
  await pollNow(page)
  await expect(button(page, 'Sì, presa')).toHaveCount(0)
  await expect(page.getByText(/senta la famiglia o il medico/)).toBeVisible()
})

test('durante un promemoria porta e SOS restano raggiungibili', async ({ page }) => {
  const home = await ready(page)
  await occurrence(home, 1)
  await pollNow(page)
  await button(page, 'SOS').click()
  await expect(page.getByText('Nessuno è stato avvisato.')).toBeVisible()
  await button(page, 'Torna indietro').click()
  await expect(button(page, 'Sì, presa')).toBeVisible()
  await button(page, 'È una truffa?').click()
  await expect(button(page, /Una telefonata/)).toBeVisible()
  await button(page, 'Torna indietro').click()
  await button(page, 'Chi è alla porta?').click()
  await expect(page.getByText('Prima serve il suo consenso')).toBeVisible()
})

test('una schermata dimenticata aperta non nasconde i promemoria', async ({ page }) => {
  const home = await ready(page)
  await button(page, 'Camere e privacy').click()
  await expect(page.getByRole('heading', { name: 'Camere e privacy' })).toBeVisible()
  await occurrence(home, 1)
  await page.clock.fastForward(121_000)
  await expect(page.getByRole('heading', { name: 'È ora della medicina' })).toBeVisible()
})

test('famiglia: crea, mette in pausa e vede gli avvisi distinti', async ({ page }, info) => {
  const { family, id: homeId } = await newHome()
  await page.goto('http://localhost:5174')
  await page.getByLabel('Email').fill(family.email)
  await page.getByLabel('Password').fill(family.password)
  await button(page, 'Entra').click()
  await expect(page.getByText('Giuseppe non ha ancora dato il consenso ai promemoria.')).toBeVisible()
  const { newElder } = await import('../helpers.ts')
  const elder = await newElder(family.db)
  await reminderConsent(elder)
  await rpc(elder, 'set_reminder_access', { p_user: await uid(family.db), p_can_view: true })
  await page.reload()

  await button(page, 'Nuovo promemoria').click()
  await page.getByLabel('Nome', { exact: true }).fill('Pastiglia della pressione')
  await page.getByLabel('Orario 1').fill('08:30')
  await button(page, 'Aggiungi orario').click()
  await page.getByLabel('dom').click()
  await a11y(page)
  await button(page, 'Salva').click()
  await expect(page.getByText('08:30, 20:00 · lun, mar, mer, gio, ven, sab')).toBeVisible()
  await button(page, /Metti in pausa/).click()
  await expect(page.getByText(/in pausa/)).toBeVisible()

  sql(`insert into public.reminder_occurrences (household_id, reminder_id, kind, name, due_at, prompt_at, deadline, shown_at, confirmed_at, expires_at)
    select household_id, id, kind, name, now() - m, now() - m, now() - m + interval '30 minutes', s, c, now() + interval '1 day' from public.reminders,
    (values (interval '40 minutes', null::timestamptz, null::timestamptz), (interval '3 hours', now(), null), (interval '9 hours', now(), now() - interval '9 hours')) v(m, s, c)
    where household_id = '${homeId}'`)
  await page.reload()
  const warn = page.locator('.warn')
  await expect(warn).toContainText('non mostrato: forse il dispositivo era spento')
  await expect(warn).toContainText('mostrato, ma non confermato')
  await expect(warn).toContainText('Non significa che ci sia un’emergenza')
  await expect(page.getByText(/Ha detto di averla presa/)).toBeVisible()
  await a11y(page)
  await page.screenshot({ path: info.outputPath('famiglia-promemoria.png'), fullPage: true })
})
