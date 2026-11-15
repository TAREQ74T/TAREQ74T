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
      const event = new Event(type)
      if (Object.prototype.hasOwnProperty.call(fields, 'alpha')) {
        Object.defineProperty(event, 'alpha', { value: fields.alpha })
      }
      if (Object.prototype.hasOwnProperty.call(fields, 'beta')) {
        Object.defineProperty(event, 'beta', { value: fields.beta })
      }
      if (Object.prototype.hasOwnProperty.call(fields, 'gamma')) {
        Object.defineProperty(event, 'gamma', { value: fields.gamma })
      }
      if (Object.prototype.hasOwnProperty.call(fields, 'absolute')) {
        Object.defineProperty(event, 'absolute', { value: fields.absolute })
      }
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
    const samples = sampleLines.map((line) => {
      const parts = line.split('\t')
      return {
        t: Number(parts[0]),
        type: parts[1],
        alpha: parts[2],
        beta: parts[3],
        gamma: parts[4],
        rawHeading: parts[5],
        heading: parts[6],
        branch: parts[7],
        used: parts[8],
        line,
      }
    })
    return {
      rows,
      log,
      sampleCount,
      samples,
      hasNaN: /\bNaN\b/.test(log) || Object.values(rows).some((v) => /\bNaN\b/.test(v)),
    }
  })
}

async function runEdgeCase(page) {
  await startCompass(page)
  await fireOrientation(page, 'deviceorientationabsolute', {
    beta: 0,
    gamma: 0,
    absolute: true,
  })
  await sleep(200)
  await fireOrientation(page, 'deviceorientationabsolute', {
    alpha: 280.6,
    beta: 0,
    gamma: 0,
    absolute: true,
  })
  await sleep(500)
  const debug = await readDebug(page)
  const alphaRaw = debug.rows['alpha الخام']
  const rawHeading = debug.rows['heading قبل التنعيم']
  const branch = debug.rows['الفرع']
  const checks = [
    assert('alpha الخام = 280.6', approx(alphaRaw, 280.6), alphaRaw),
    assert('heading قبل التنعيم = 280.6', approx(rawHeading, 280.6), rawHeading),
    assert('الفرع = absolute', branch === 'absolute', branch),
    assert('no NaN', !debug.hasNaN, debug.hasNaN),
  ]
  return {
    name: 'edge-case-null-alpha',
    debug: {
      alphaRaw,
      rawHeading,
      branch,
      headingAfter: debug.rows['heading بعد التنعيم'],
      absCount: debug.rows['absolute events'],
      relCount: debug.rows['relative events'],
    },
    checks,
    pass: checks.every((c) => c.pass),
  }
}

async function runThrottle(page) {
  await startCompass(page)
  await sleep(400)
  const before = await readDebug(page)
  const relBefore = Number(before.rows['relative events'])
  const absBefore = Number(before.rows['absolute events'])
  const tStart = await page.evaluate(() => performance.now())

  for (let i = 0; i < 40; i += 1) {
    await fireOrientation(page, 'deviceorientation', {
      alpha: i,
      beta: 0,
      gamma: 0,
      absolute: false,
    })
    await sleep(20)
  }
  const tEnd = await page.evaluate(() => performance.now())
  await sleep(500)

  const debug = await readDebug(page)
  const relCount = Number(debug.rows['relative events'])
  const relDelta = relCount - relBefore
  const relativeSamples = debug.samples.filter(
    (s) =>
      s.type === 'deviceorientation' && s.t >= tStart - 5 && s.t <= tEnd + 5,
  )
  const intervals = []
  for (let i = 1; i < relativeSamples.length; i += 1) {
    intervals.push(relativeSamples[i].t - relativeSamples[i - 1].t)
  }
  const minInterval = intervals.length ? Math.min(...intervals) : null
  const rowCount = relativeSamples.length
  const checks = [
    assert('relCount delta = 40', relDelta === 40, {
      relBefore,
      relCount,
      relDelta,
      absBefore,
    }),
    assert(
      'deviceorientation sample rows ≈ 10 (8–12)',
      rowCount >= 8 && rowCount <= 12,
      rowCount,
    ),
    assert(
      'min interval same type ≥ 100ms',
      minInterval != null && minInterval >= 100,
      { minInterval, intervals },
    ),
    assert('no NaN', !debug.hasNaN, debug.hasNaN),
  ]
  return {
    name: '10hz-throttle',
    debug: {
      relBefore,
      relCount,
      relDelta,
      absBefore,
      absCount: debug.rows['absolute events'],
      rowCount,
      minInterval,
      tStart,
      tEnd,
      sampleTs: relativeSamples.map((s) => s.t),
    },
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
    await withPage(browser, `${BASE}/?debug=1#/prayer`, runEdgeCase),
  )
  results.tests.push(
    await withPage(browser, `${BASE}/?debug=1#/prayer`, runThrottle),
  )
} finally {
  await browser.close()
}

results.pass = results.tests.every((t) => t.pass)
const json = JSON.stringify(results, null, 2)
console.log('BC-014c playwright edge+10hz tests')
console.log(json)
console.log(results.pass ? 'ALL PASS' : 'FAIL')

if (process.env.BC014C_RESULTS) {
  writeFileSync(process.env.BC014C_RESULTS, json + '\n')
}

if (!results.pass) {
  process.exit(1)
}
