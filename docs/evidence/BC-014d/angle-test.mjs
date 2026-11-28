const ANGLE_SRC = new URL('../../../src/utils/angle.ts', import.meta.url)
const { circularMean, circularResultant, signedAngleDiff } = await import(ANGLE_SRC.href)

const { writeFileSync } = await import('node:fs')

function angularDiff(a, b) {
  return Math.abs((((a - b) % 360) + 540) % 360 - 180)
}

const checks = []
function check(name, pass, detail) {
  checks.push({ name, pass, detail })
  console.log(`${pass ? 'PASS' : 'FAIL'} | ${name} | ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`)
}

const near = (name, actual, expected, tol = 1e-6) => {
  const d = angularDiff(actual, expected)
  check(name, d < tol, `actual=${actual} expected=${expected} angularDiff=${d}`)
}

near('circularMean([353, 0.4]) ≈ 356.7', circularMean([353, 0.4]), 356.7)
near('circularMean([359, 1]) = 0', circularMean([359, 1]), 0)
near('circularMean([179, 181]) = 180', circularMean([179, 181]), 180)
near('circularMean([10, 20]) = 15 (no wrap)', circularMean([10, 20]), 15)
near('circularMean([100, 120, 140]) = 120', circularMean([100, 120, 140]), 120)

near('signedAngleDiff(350, 10) = -20', signedAngleDiff(350, 10), -20)
near('signedAngleDiff(10, 350) = 20', signedAngleDiff(10, 350), 20)
near('signedAngleDiff(359, 1) = -2', signedAngleDiff(359, 1), -2)

const opposite = circularResultant([0, 180])
check('circularResultant([0, 180]) ≈ 0 (opposition)', Math.abs(opposite) < 1e-9, `resultant=${opposite}`)
const aligned = circularResultant([10, 10, 10])
check('circularResultant([10, 10, 10]) = 1', Math.abs(aligned - 1) < 1e-9, `resultant=${aligned}`)

let inRange = true
let worst = null
for (let a = 0; a < 360; a += 7) {
  for (let b = 0; b < 360; b += 11) {
    const d = signedAngleDiff(a, b)
    if (!(d >= -180 && d <= 180)) {
      inRange = false
      worst = { a, b, d }
    }
  }
}
check('signedAngleDiff range is [-180, 180]', inRange, worst ?? 'all sampled pairs in range')

const passed = checks.filter((c) => c.pass).length
const failed = checks.length - passed
writeFileSync(
  new URL('./angle.json', import.meta.url),
  JSON.stringify({ result: failed ? 'FAIL' : 'PASS', passed, failed, checks }, null, 2),
)
console.log(`RESULT: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
