const DEG_TO_RAD = Math.PI / 180
const RAD_TO_DEG = 180 / Math.PI

/** فرق زاوي موقَّع بين زاويتين، في النطاق [-180, 180]. */
export function signedAngleDiff(a: number, b: number): number {
  return ((((a - b) % 360) + 540) % 360) - 180
}

/** متوسط دائري (sin/cos) للزوايا بالدرجات، مُطبَّع في [0, 360). */
export function circularMean(values: number[]): number {
  if (values.length === 0) {
    return 0
  }
  let sinSum = 0
  let cosSum = 0
  for (const value of values) {
    const rad = value * DEG_TO_RAD
    sinSum += Math.sin(rad)
    cosSum += Math.cos(rad)
  }
  const mean = Math.atan2(sinSum, cosSum) * RAD_TO_DEG
  const normalized = ((mean % 360) + 360) % 360
  return normalized >= 360 - 1e-9 ? 0 : normalized
}

/** طول المحصلة المطبَّع في [0, 1]؛ الاقتراب من الصفر يعني تعاكس العينات. */
export function circularResultant(values: number[]): number {
  if (values.length === 0) {
    return 0
  }
  let sinSum = 0
  let cosSum = 0
  for (const value of values) {
    const rad = value * DEG_TO_RAD
    sinSum += Math.sin(rad)
    cosSum += Math.cos(rad)
  }
  return Math.hypot(sinSum, cosSum) / values.length
}
