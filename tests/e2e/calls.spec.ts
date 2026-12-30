import { readFileSync, readdirSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { type Browser, type Page, expect, test } from '@playwright/test'
import { newHome, rpc } from '../helpers.ts'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name })
async function check(page: Page) {
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}
const smallest = (page: Page) => page.evaluate(() => Math.min(...[...document.querySelectorAll('#root *')]
  .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
  .map((e) => parseFloat(getComputedStyle(e).fontSize))))

async function elderHome(page: Page) {
  const home = await newHome()
  await page.goto('/')
  await page.getByLabel(/codice di 8 cifre/).fill(await rpc<string>(home.family.db, 'create_invite', { p_role: 'elder' }))
  await button(page, 'Entra').click()
  await expect(heading(page, /Giuseppe/)).toBeVisible()
  return home
}
async function familyPage(browser: Browser, home: Awaited<ReturnType<typeof newHome>>) {
  const page = await (await browser.newContext({ baseURL: 'http://localhost:5174', locale: 'it-IT' })).newPage()
  await page.goto('/')
  await page.getByLabel('Email').fill(home.family.email)
  await page.getByLabel('Password').fill(home.family.password)
  await button(page, 'Entra').click()
  return page
}
async function answer(page: Page, replies: string[]) {
  await button(page, /Una telefonata/).click()
  for (const [i, r] of replies.entries()) {
    await expect(page.getByText(`Domanda ${i + 1} di 4`)).toBeVisible()
    await button(page, r).click()
  }
}

test('telefonata sospetta: consiglio, avviso a Giulia e conferma', async ({ page, browser }, info) => {
  await page.setViewportSize({ width: 820, height: 1180 })
  const home = await elderHome(page)
  const family = await familyPage(browser, home)
  await button(page, /È una truffa/).click()
  await check(page)
  await button(page, /Una telefonata/).click()
  await expect(page.getByText('Intanto non dia soldi né codici.')).toBeVisible()
  await check(page)
  await page.screenshot({ path: info.outputPath('m3-domanda-anziano.png') })
  await button(page, 'Torna indietro').click()
  await answer(page, ['Sì', 'No', 'Non lo so', 'No'])
  await expect(heading(page, 'Riagganci')).toBeVisible()
  expect(await smallest(page)).toBeGreaterThanOrEqual(28)
  await check(page)
  await page.screenshot({ path: info.outputPath('m3-consiglio-anziano.png') })

  // Finché non preme, alla famiglia non arriva nulla.
  expect(await rpc(home.family.db, 'list_call_alerts')).toEqual([])
  await button(page, 'Avvisa Giulia').click()
  await expect(page.getByText(/Giulia non riceve notifiche/)).toBeVisible()
  await expect(family.getByText('Giuseppe chiede aiuto per una telefonata')).toBeVisible({ timeout: 14_000 })
  await check(family)
  await family.screenshot({ path: info.outputPath('m3-avviso-famiglia.png') })
  await button(family, 'L’ho sentito').click()
  await expect(family.getByText(/Lei ha sentito Giuseppe/)).toBeVisible()

  await button(page, 'Torna indietro').click()
  await button(page, 'Avvisi mandati').click()
  await expect(page.getByText(/a Giulia: ha detto di averle parlato/)).toBeVisible()
  await check(page)
  await button(page, 'Cancella gli avvisi').click()
  await expect(page.getByText('Nessun avviso.')).toBeVisible()
})

test('un solo "Sì" o "Non lo so", in qualunque domanda, porta al consiglio prudente', async ({ page }) => {
  await elderHome(page)
  await button(page, /È una truffa/).click()
  for (const doubt of ['Sì', 'Non lo so']) for (let i = 0; i < 4; i++) {
    await answer(page, ['No', 'No', 'No', 'No'].with(i, doubt))
    await expect(heading(page, 'Riagganci')).toBeVisible()
    await button(page, 'Torna indietro').click()
  }
  await answer(page, ['No', 'No', 'No', 'No'])
  await expect(heading(page, 'Non ho trovato segnali di truffa')).toBeVisible()
  await expect(page.getByText(/Non posso esserne certo. Se ha un dubbio, riagganci/)).toBeVisible()
  await check(page)
})

test('senza rete le domande funzionano e l’avviso non inviato è dichiarato', async ({ page, context }) => {
  const home = await elderHome(page)
  await button(page, /È una truffa/).click()
  await context.setOffline(true)
  await answer(page, ['Sì', 'Sì', 'Sì', 'Sì'])
  await expect(heading(page, 'Riagganci')).toBeVisible()
  await button(page, 'Avvisa Giulia').click()
  await expect(page.getByText(/Avviso non inviato. Giulia non lo sa ancora/)).toBeVisible({ timeout: 15_000 })
  await context.setOffline(false)
  await button(page, 'Avvisa Giulia').click()
  await expect(page.getByText(/L’avviso è salvato/)).toBeVisible()
  expect(await rpc(home.family.db, 'list_call_alerts')).toHaveLength(1)
})

test('se il server non risponde all’avvio, le domande restano raggiungibili', async ({ page }) => {
  await elderHome(page)
  await page.route('**/rest/v1/**', (r) => r.abort())
  await page.reload()
  await expect(heading(page, 'Non riesco a collegarmi')).toBeVisible({ timeout: 15_000 })
  await button(page, /È una truffa/).click()
  await answer(page, ['No', 'Sì', 'No', 'No'])
  await expect(page.getByText(/Chiami una persona di fiducia/)).toBeVisible()
  await expect(button(page, /Avvisa/)).toHaveCount(0)
})

test('numeri segnalati e guide', async ({ page, browser }) => {
  const home = await elderHome(page)
  const family = await familyPage(browser, home)
  await family.getByLabel('Numero di telefono').fill('02 1234 5678')
  await button(family, 'Aggiungi il numero').click()
  await expect(family.getByText('+390212345678')).toBeVisible()
  await check(family)
  await button(page, /È una truffa/).click()
  await button(page, 'Controlla un numero').click()
  await page.getByLabel('Numero di telefono').fill('0212345678')
  await button(page, 'Controlla').click()
  await expect(page.getByText(/La famiglia ha segnalato questo numero/)).toBeVisible()
  await page.getByLabel('Numero di telefono').fill('0299999999')
  await button(page, 'Controlla').click()
  await expect(page.getByText(/Non vuol dire che sia affidabile/)).toBeVisible()
  await check(page)
  await button(page, 'Torna indietro').click()
  for (const [name, text] of [[/Un messaggio/, 'Non tocchi il collegamento'], ['Come bloccare un numero', /non può bloccare le chiamate/]] as const) {
    await button(page, name).click()
    await expect(page.getByText(text)).toBeVisible()
    expect(await smallest(page)).toBeGreaterThanOrEqual(28)
    await check(page)
    await button(page, 'Torna indietro').click()
  }
  await button(family, 'Togli +390212345678').click()
  await expect(family.getByText('+390212345678')).toHaveCount(0)
})

test('nessun testo dichiara sicura una chiamata', () => {
  for (const d of ['apps/anziano/src', 'apps/famiglia/src']) for (const f of readdirSync(d).filter((f) => f.endsWith('.tsx')))
    expect(readFileSync(`${d}/${f}`, 'utf8'), f).not.toMatch(/(chiamata|telefonata|numero) (è )?(sicur|affidabil)|può fidarsi|non è una truffa|sicurezza garantita/i)
})
