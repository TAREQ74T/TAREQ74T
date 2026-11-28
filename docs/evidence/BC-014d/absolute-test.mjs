import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)

function loadChromium() {
  const candidates = [
    process.env.PLAYWRIGHT_PATH,
    '/usr/local/lib/node_modules',
    '/tmp/opencode/node_modules',
    join(HERE, '..', '..', '..', 'node_modules'),
  ].filter(Boolean)
  for (const base of candidates) {
    try {
      const resolved = require.resolve('playwright', { paths: [base] })
      return require(resolved).chromium
    } catch {
      /* جرّب التالي */
    }
  }
  throw new Error('تعذّر العثور على Playwright. اضبط PLAYWRIGHT_PATH.')
}

const chromium = loadChromium()
const BASE = process.env.PREVIEW_URL || 'http://127.0.0.1:5199'
const LAT = 35.53
const LNG = 35.79

const CASES = [
  { alpha: 352.3, expected: 7.7 },
  { alpha: 280.6, expected: 79.4 },
  { alpha: 167.3, expected: 192.7 },
  { alpha: 79.5, expected: 280.5 },
]

const AR = '٠١٢٣٤٥٦٧٨٩'
const ascii = (s) => String(s ?? '').replace(/[٠-٩]/g, (d) => String(AR.indexOf(d)))

function num(text) {
  const m = ascii(text).match(/-?\d+(?:\.\d+)?/)
  return m ? Number(m[0]) : null
}

function angularDiff(a, b) {
  return Math.abs((((a - b) % 360) + 540) % 360 - 180)
}

async function openCompass(browser, withDebug) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  await page.addInitScript(
    ({ lat, lng }) => {
      if (!('DeviceOrientationEvent' in window)) {
        window.DeviceOrientationEvent = function DeviceOrientationEvent() {}
      }
      try {
        DeviceOrientationEvent.requestPermission = async () => 'granted'
      } catch {}
      localStorage.setItem(
        'mushaf-al-huda:location',
        JSON.stringify({ latitude: lat, longitude: lng }),
      )
    },
    { lat: LAT, lng: LNG },
  )
  const url = `${BASE}/${withDebug ? '?debug=1' : ''}#/prayer`
  await page.goto(url, { waitUntil: 'networkidle' })
  const splash = page.locator('[data-testid="splash-screen"]')
  if (await splash.count()) {
    await splash.click().catch(() => {})
    await splash.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {})
  }
  await page.waitForSelector('[data-testid="qibla-compass"]', { timeout: 15000 })
  const start = page.locator('[data-testid="qibla-start"]')
  if (await start.count()) await start.click()
  await page.waitForFunction(
    () =>
      document
        .querySelector('[data-testid="qibla-status"]')
        ?.textContent?.includes('مفعّلة'),
    { timeout: 8000 },
  )
  return page
}

async function dispatchAbsolute(page, alpha, count = 8) {
  await page.evaluate(
    ({ alpha, count }) => {
      for (let i = 0; i < count; i += 1) {
        const event = new Event('deviceorientationabsolute')
        event.alpha = alpha
        event.beta = 0
        event.gamma = 0
        event.absolute = true
        window.dispatchEvent(event)
      }
    },
    { alpha, count },
  )
  await page.waitForTimeout(380)
}

const browser = await chromium.launch()
const page = await openCompass(browser, true)

const checks = []
for (const testCase of CASES) {
  await dispatchAbsolute(page, testCase.alpha)
  const snapshot = await page.evaluate(() => {
    const map = {}
    for (const row of document.querySelectorAll('.qibla-debug__row')) {
      const key = row.querySelector('dt')?.textContent?.trim()
      const value = row.querySelector('dd')?.textContent?.trim()
      if (key) map[key] = value
    }
    return {
      map,
      headingText:
        document.querySelector('[data-testid="qibla-heading"]')?.textContent?.trim() ??
        null,
    }
  })
  const smoothed = num(snapshot.map['heading بعد التنعيم'])
  const rawHeading = num(snapshot.map['heading قبل التنعيم'])
  const alphaRaw = num(snapshot.map['alpha الخام'])
  const branch = snapshot.map['الفرع'] ?? null
  const display = num(snapshot.headingText)
  const pass =
    branch === 'absolute' &&
    Math.abs(alphaRaw - testCase.alpha) < 1e-6 &&
    rawHeading != null &&
    angularDiff(rawHeading, testCase.expected) < 0.15 &&
    smoothed != null &&
    angularDiff(smoothed, testCase.expected) < 0.15 &&
    display != null &&
    angularDiff(display, Math.round(testCase.expected)) < 1.5
  checks.push({
    name: `absolute ${testCase.alpha} -> ${testCase.expected}`,
    pass,
    detail: { branch, alphaRaw, rawHeading, smoothed, display, headingText: snapshot.headingText },
  })
  console.log(
    `${pass ? 'PASS' : 'FAIL'} | ${testCase.alpha} -> ${testCase.expected} | branch=${branch} alpha=${alphaRaw} raw=${rawHeading} smooth=${smoothed} display=${snapshot.headingText}`,
  )
}

const silent = await openCompass(browser, false)
const silence = await silent.evaluate(() => ({
  debugClass: document.querySelectorAll('.qibla-debug').length,
  debugTestId: document.querySelectorAll('[data-testid="qibla-debug"]').length,
}))
const silencePass = silence.debugClass === 0 && silence.debugTestId === 0
checks.push({ name: 'silence (no ?debug=1)', pass: silencePass, detail: silence })
console.log(
  `${silencePass ? 'PASS' : 'FAIL'} | silence | .qibla-debug=${silence.debugClass} [data-testid=qibla-debug]=${silence.debugTestId}`,
)
writeFileSync(
  join(HERE, 'silence.txt'),
  `${silencePass ? 'PASS' : 'FAIL'} | silence | .qibla-debug=${silence.debugClass} [data-testid=qibla-debug]=${silence.debugTestId}\n`,
)

await browser.close()
const passed = checks.filter((c) => c.pass).length
const failed = checks.length - passed
const payload = { base: BASE, result: failed ? 'FAIL' : 'PASS', passed, failed, checks }
writeFileSync(join(HERE, 'absolute.json'), JSON.stringify(payload, null, 2))
console.log(`RESULT: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
