import { readFileSync, readdirSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { type Browser, type Page, expect, test } from '@playwright/test'
import { newHome, rpc, sql } from '../helpers.ts'

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name })
const a11y = async (page: Page) =>
  expect((await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze()).violations).toEqual([])
const smallest = (page: Page) => page.evaluate(() => Math.min(...[...document.querySelectorAll('#root *')]
  .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()))
  .map((e) => parseFloat(getComputedStyle(e).fontSize))))
const images = (page: Page) => {
  const sent: string[] = []
  page.on('request', (r) => { if (r.headers()['content-type'] === 'image/jpeg') sent.push(r.url()) })
  return sent
}

/** Anziano con la camera porta collegata dall'interfaccia. */
async function elderReady(page: Page, share = true) {
  const home = await newHome()
  await page.goto('/')
  await page.getByLabel(/codice di 8 cifre/).fill(await rpc<string>(home.family.db, 'create_invite', { p_role: 'elder' }))
  await button(page, 'Entra').click()
  await button(page, 'Camere e privacy').click()
  await button(page, /^Camera porta/).click()
  await button(page, 'Sì, acconsento').click()
  await button(page, 'Cerca le camere').click()
  await button(page, 'Collega').click()
  await expect(page.getByText('Camera collegata.')).toBeVisible()
  if (share) {
    await button(page, 'Sì, a Giulia').click()
    await expect(page.getByText('Può mandare la foto a Giulia')).toBeVisible()
    expect(await smallest(page)).toBeGreaterThanOrEqual(28)
    await a11y(page)
  }
  await button(page, 'Torna indietro').click()
  await button(page, 'Torna indietro').click()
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
async function ask(page: Page) {
  await button(page, /Chi è alla porta/).click()
  await button(page, /Chiedi a Giulia/).click()
}

test('l’anziano chiede, il familiare vede la foto e risponde', async ({ page, browser }, info) => {
  const home = await elderReady(page)
  const family = await familyPage(browser, home)
  const sent = images(page)
  await ask(page)
  await expect(page.getByRole('heading', { name: 'Intanto non apra' })).toBeVisible()
  await expect(page.getByText(/non riceve notifiche/)).toBeVisible()
  expect(sent).toHaveLength(1)
  await a11y(page)

  await expect(family.getByText('Giuseppe chiede chi è alla porta')).toBeVisible({ timeout: 10_000 })
  await expect(button(family, 'La conosco')).toBeDisabled()
  await button(family, 'Mostra la foto').click()
  const img = family.getByRole('img', { name: /Foto della porta/ })
  await expect(img).toBeVisible()
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100)
  await a11y(family)
  await family.screenshot({ path: info.outputPath('richiesta-famiglia.png') })
  await button(family, 'La conosco').click()

  await expect(page.getByRole('heading', { name: /Giulia dice che la conosce. Decida lei/ })).toBeVisible({ timeout: 8000 })
  expect(await smallest(page)).toBeGreaterThanOrEqual(28)
  await a11y(page)
  await page.setViewportSize({ width: 820, height: 1180 })
  await page.screenshot({ path: info.outputPath('risposta-anziano.png') })
  await expect(family.getByText(/ha ricevuto la risposta/)).toBeVisible({ timeout: 10_000 })
  await button(page, 'Torna indietro').click()
  await button(page, 'Camere e privacy').click()
  await expect(page.getByText(/Giulia: foto della porta/)).toBeVisible()
})

test('senza consenso all’invio la foto non lascia il dispositivo', async ({ page }) => {
  await elderReady(page, false)
  const sent = images(page)
  await button(page, /Chi è alla porta/).click()
  await expect(page.getByRole('heading', { name: 'Conosce questa persona?' })).toBeVisible()
  await expect(button(page, /Chiedi a/)).toHaveCount(0)
  await button(page, 'Voglio sentire Giulia').click()
  await expect(page.getByText('Nessuno è stato avvisato.')).toBeVisible()
  expect(sent).toEqual([])
})

test('con il consenso ma senza premere "Chiedi", la foto non parte', async ({ page }) => {
  await elderReady(page)
  const sent = images(page)
  await button(page, /Chi è alla porta/).click()
  await expect(button(page, /Chiedi a Giulia/)).toBeVisible()
  await button(page, 'La conosco').click()
  await expect(page.getByText(/Decida lei se aprire/)).toBeVisible()
  expect(sent).toEqual([])
})

test('nessuna risposta: messaggio prudente', async ({ page }) => {
  const home = await elderReady(page)
  await ask(page)
  await expect(page.getByRole('heading', { name: 'Intanto non apra' })).toBeVisible()
  sql(`update public.photo_requests set sent_at = now() - interval '2 minutes' where household_id = '${home.id}'`)
  await expect(page.getByRole('heading', { name: /Nessuna risposta. Per ora non apra/ })).toBeVisible({ timeout: 8000 })
  await a11y(page)
})

test('invio fallito o rete persa: messaggio prudente', async ({ page, context }) => {
  await elderReady(page)
  await page.route('**/functions/v1/**', (r) => r.abort())
  await ask(page)
  await expect(page.getByRole('heading', { name: /Non sono riuscito a mandare la foto. Per ora non apra/ })).toBeVisible()
  await page.unrouteAll({ behavior: 'wait' })
  await button(page, 'Torna indietro').click()
  await ask(page)
  await expect(page.getByRole('heading', { name: 'Intanto non apra' })).toBeVisible()
  await context.setOffline(true)
  await expect(page.getByRole('heading', { name: /Nessuna risposta. Per ora non apra/ })).toBeVisible({ timeout: 26_000 })
})

test('la notifica mostra solo un testo generico', async ({ page, context }) => {
  await page.goto('http://localhost:5174')
  const ready = context.waitForEvent('serviceworker')
  await page.evaluate(() => navigator.serviceWorker.register('/sw.js').then(() => navigator.serviceWorker.ready).then(() => {}))
  const shown = await (await ready).evaluate(async () => {
    const sw = self as any
    const calls: any[] = []
    sw.registration.showNotification = async (...a: any[]) => { calls.push(a) }
    sw.dispatchEvent(new sw.PushEvent('push', { data: 'Giuseppe foto' }))
    return calls
  })
  expect(shown).toHaveLength(1)
  expect([shown[0][0], shown[0][1].body]).toEqual(['T.A.L.I.A.', 'C’è una richiesta per lei. Apra l’app.'])
})

test('nessun testo delle app autorizza ad aprire', () => {
  const files = ['apps/anziano/src', 'apps/famiglia/src'].flatMap((d) => readdirSync(d).map((f) => `${d}/${f}`)).filter((f) => f.endsWith('.tsx'))
  expect(files.length).toBeGreaterThan(8)
  for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/pu(ò|oi) aprire|apra pure|apri pure|è sicuro aprire/i)
})
