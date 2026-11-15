import { chromium } from '/usr/local/lib/node_modules/playwright/index.mjs'
import { writeFileSync } from 'node:fs'

const BASE = process.env.BC014C_BASE || 'http://127.0.0.1:4173'
const ANDROID_UA =
  'Mozilla/5.0 (Linux; Android 13; Note 12S) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'

function assert(name, condition, detail) {
  return { name, pass: Boolean(condition), detail: detail ?? null }
}

function approx(value, expected, eps = 0.15) {
  const n = Number(value)
  return Number.isFinite(n) && Math.abs(n - expected) <= eps
}

async function withPage(browser, url, fn) {
  const context = await browser.newContext({
    userAgent: ANDROID_UA,
    viewport: { width: 390, height: 844 },
    locale: 'ar',
    isMobile: true,
    hasTouch: true,
  })
  const page = await context.newPage()
  await page.addInitScript(() => {
    const Ctor = window.DeviceOrientationEvent
    if (Ctor) {
      Ctor.requestPermission = async () => 'granted'
    }
  })
  await page.goto(url, { waitUntil: 'networkidle' })
  const splash = page.locator('[data-testid="splash-screen"]')
  if (await splash.count()) {
    await splash.click({ force: true }).catch(() => {})
    await splash.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {})
  }
  const result = await fn(page)
  await context.close()
  return result
}

async function startCompass(page) {
  const start = page.locator('[data-testid="qibla-start"]')
  await start.waitFor({ state: 'visible', timeout: 8000 })
  await start.click()
  await page.waitForTimeout(200)
}

async function fireOrientation(page, type, fields) {
  await page.evaluate(
    ({ type, fields }) => {
      const event = new DeviceOrientationEvent(type, {
        alpha: fields.alpha,
        beta: fields.beta ?? 0,
        gamma: fields.gamma ?? 0,
        absolute: fields.absolute ?? type === 'deviceorientationabsolute',
      })
      window.dispatchEvent(event)
    },
    { type, fields },
  )
}

async function sleep(ms) {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

async function readDebug(page) {
  await page.waitForSelector('[data-testid="qibla-debug"]', { timeout: 8000 })
  return page.evaluate(() => {
    const rows = {}
    document.querySelectorAll('.qibla-debug__row').forEach((row) => {
      const dt = row.querySelector('dt')
      const dd = row.querySelector('dd')
      if (dt && dd) {
        rows[dt.textContent.trim()] = dd.textContent.trim()
      }
    })
    const textarea = document.querySelector('.qibla-debug__log')
    const log = textarea ? textarea.value : ''
    const match = log.match(/--- samples \((\d+)\) ---/)
    const sampleCount = match ? Number(match[1]) : null
    const headerIndex = log.indexOf('--- samples')
    const sampleBody =
      headerIndex >= 0 ? log.slice(log.indexOf('\n', headerIndex) + 1) : ''
    const sampleLines = sampleBody
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith('t\t'))
    const usedNo = sampleLines.filter((line) => line.endsWith('\tلا') || line.endsWith('لا')).length
    const usedYes = sampleLines.filter((line) => line.endsWith('\tنعم') || line.endsWith('نعم')).length
    return {
      rows,
      log,
      sampleCount,
      sampleLineCount: sampleLines.length,
      usedNo,
      usedYes,
      hasNaN: /\bNaN\b/.test(log) || Object.values(rows).some((v) => /\bNaN\b/.test(v)),
      debugCount: document.querySelectorAll('.qibla-debug').length,
      testidCount: document.querySelectorAll('[data-testid="qibla-debug"]').length,
    }
  })
}

async function runCapacity(page) {
  await startCompass(page)

  for (let i = 0; i < 10; i += 1) {
    await fireOrientation(page, 'deviceorientation', {
      alpha: i * 10,
      beta: 0,
      gamma: 0,
      absolute: false,
    })
    await sleep(110)
  }

  await fireOrientation(page, 'deviceorientationabsolute', {
    alpha: 280.6,
    beta: 0,
    gamma: 0,
    absolute: true,
  })
  await sleep(150)

  for (let i = 0; i < 200; i += 1) {
    await fireOrientation(page, 'deviceorientation', {
      alpha: 1,
      beta: 0,
      gamma: 0,
      absolute: false,
    })
    await sleep(5)
  }

  await sleep(500)
  const debug = await readDebug(page)
  const absCount = Number(debug.rows['absolute events'])
  const relCount = Number(debug.rows['relative events'])
  const headingAfter = debug.rows['heading بعد التنعيم']

  const checks = [
    assert('absolute events > 0', absCount > 0, absCount),
    assert('relative events > 200', relCount > 200, relCount),
    assert('heading بعد التنعيم ≈ 280.6', approx(headingAfter, 280.6), headingAfter),
    assert(
      'samples ≤ 150',
      debug.sampleCount != null && debug.sampleCount <= 150,
      debug.sampleCount,
    ),
    assert('no NaN', !debug.hasNaN, debug.hasNaN),
    assert('used=لا rows present', debug.usedNo > 0, debug.usedNo),
  ]

  return {
    name: 'capacity-and-lock',
    debug: {
      absCount,
      relCount,
      headingAfter,
      alphaRaw: debug.rows['alpha الخام'],
      rawHeading: debug.rows['heading قبل التنعيم'],
      branch: debug.rows['الفرع'],
      ignored: debug.rows['آخر relative (متجاهَل)'],
      sampleCount: debug.sampleCount,
      sampleLineCount: debug.sampleLineCount,
      usedNo: debug.usedNo,
      usedYes: debug.usedYes,
      hasNaN: debug.hasNaN,
    },
    checks,
    pass: checks.every((c) => c.pass),
  }
}

async function runPollution(page) {
  await startCompass(page)
  await fireOrientation(page, 'deviceorientationabsolute', {
    alpha: 280.6,
    beta: 1.2,
    gamma: -0.4,
    absolute: true,
  })
  await sleep(150)
  await fireOrientation(page, 'deviceorientation', {
    alpha: 280.4,
    beta: 9.9,
    gamma: 9.9,
    absolute: false,
  })
  await sleep(500)
  const debug = await readDebug(page)
  const ignored = debug.rows['آخر relative (متجاهَل)']
  const rawHeading = debug.rows['heading قبل التنعيم']
  const alphaRaw = debug.rows['alpha الخام']
  const branch = debug.rows['الفرع']

  const checks = [
    assert('آخر relative (متجاهَل) = 280.4', approx(ignored, 280.4), ignored),
    assert('heading قبل التنعيم = 280.6', approx(rawHeading, 280.6), rawHeading),
    assert('alpha الخام = 280.6', approx(alphaRaw, 280.6), alphaRaw),
    assert('الفرع = absolute', branch === 'absolute', branch),
    assert('no NaN', !debug.hasNaN, debug.hasNaN),
  ]

  return {
    name: 'pollution-counter',
    debug: {
      ignored,
      rawHeading,
      alphaRaw,
      branch,
      headingAfter: debug.rows['heading بعد التنعيم'],
      absCount: debug.rows['absolute events'],
      relCount: debug.rows['relative events'],
    },
    checks,
    pass: checks.every((c) => c.pass),
  }
}

async function runSilence(page) {
  await page.waitForTimeout(300)
  const counts = await page.evaluate(() => ({
    debugClass: document.querySelectorAll('.qibla-debug').length,
    debugTestid: document.querySelectorAll('[data-testid="qibla-debug"]').length,
  }))
  const checks = [
    assert('.qibla-debug count = 0', counts.debugClass === 0, counts.debugClass),
    assert('[data-testid="qibla-debug"] count = 0', counts.debugTestid === 0, counts.debugTestid),
  ]
  return {
    name: 'silence',
    counts,
    checks,
    pass: checks.every((c) => c.pass),
  }
}

const browser = await chromium.launch({ headless: true })
const results = {
  commit: process.env.BC014C_COMMIT || null,
  base: BASE,
  runAt: new Date().toISOString(),
  tests: [],
}

try {
  results.tests.push(
    await withPage(browser, `${BASE}/?debug=1#/prayer`, runCapacity),
  )
  results.tests.push(
    await withPage(browser, `${BASE}/?debug=1#/prayer`, runPollution),
  )
  results.tests.push(
    await withPage(browser, `${BASE}/#/prayer`, runSilence),
  )
} finally {
  await browser.close()
}

results.pass = results.tests.every((t) => t.pass)
const json = JSON.stringify(results, null, 2)
console.log('BC-014c playwright dist tests')
console.log(json)
console.log(results.pass ? 'ALL PASS' : 'FAIL')

if (process.env.BC014C_RESULTS) {
  writeFileSync(process.env.BC014C_RESULTS, json + '\n')
}

if (!results.pass) {
  process.exit(1)
}
