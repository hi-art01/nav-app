// Navigation math and the number formats shown on the helm.

const EARTH_RADIUS_M = 6371008.8
const toRad = (deg) => deg * Math.PI / 180
const toDeg = (rad) => rad * 180 / Math.PI

const METERS_PER_NM = 1852
const MPS_TO_KNOTS = 1.9438445

export function isValidCoords(coords) {
  return Array.isArray(coords)
    && Number.isFinite(coords[0]) && Number.isFinite(coords[1])
    && Math.abs(coords[0]) <= 90 && Math.abs(coords[1]) <= 180
}

/** Great-circle distance in meters. */
export function distanceMeters(a, b) {
  const dLat = toRad(b[0] - a[0])
  const dLon = toRad(b[1] - a[1])
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** Initial true bearing from a to b, 0–360°. */
export function bearingDegrees(a, b) {
  const lat1 = toRad(a[0])
  const lat2 = toRad(b[0])
  const dLon = toRad(b[1] - a[1])
  const y = Math.sin(dLon) * Math.cos(lat2)
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon)
  return (toDeg(Math.atan2(y, x)) + 360) % 360
}

const knownLengths = new WeakMap()
/** Tracks are replaced, never changed in place, so each array is only measured once. */
export function pathLengthMeters(points) {
  let total = knownLengths.get(points)
  if (total === undefined) {
    total = 0
    for (let index = 1; index < points.length; index += 1) total += distanceMeters(points[index - 1], points[index])
    knownLengths.set(points, total)
  }
  return total
}

/** Rounds a [lat, lon] pair. Six decimals is about 10 cm, far finer than any GPS fix. */
export function roundCoords(coords, digits = 6) {
  const factor = 10 ** digits
  return [Math.round(coords[0] * factor) / factor, Math.round(coords[1] * factor) / factor]
}

/**
 * Drops track points that lie within `toleranceMeters` of the line through
 * their neighbors (Douglas–Peucker), so a trip keeps its shape at a fraction
 * of the size. The first and last points always stay, and running it twice
 * gives the same result.
 */
export function simplifyPath(points, toleranceMeters) {
  if (points.length < 3) return points
  // Flat meters around the first point: plenty accurate at the scale of a trip.
  const metersPerDegree = EARTH_RADIUS_M * Math.PI / 180
  const [lat0, lon0] = points[0]
  const lonScale = metersPerDegree * Math.cos(toRad(lat0))
  const xs = points.map((point) => ((((point[1] - lon0) % 360) + 540) % 360 - 180) * lonScale)
  const ys = points.map((point) => (point[0] - lat0) * metersPerDegree)
  const keep = new Uint8Array(points.length)
  keep[0] = 1
  keep[points.length - 1] = 1
  const stack = [[0, points.length - 1]]
  while (stack.length) {
    const [first, last] = stack.pop()
    const dx = xs[last] - xs[first]
    const dy = ys[last] - ys[first]
    const lengthSquared = dx * dx + dy * dy
    let farthest = -1
    let farthestSquared = toleranceMeters * toleranceMeters
    for (let index = first + 1; index < last; index += 1) {
      const along = lengthSquared ? Math.max(0, Math.min(1, ((xs[index] - xs[first]) * dx + (ys[index] - ys[first]) * dy) / lengthSquared)) : 0
      const offX = xs[first] + along * dx - xs[index]
      const offY = ys[first] + along * dy - ys[index]
      const squared = offX * offX + offY * offY
      if (squared > farthestSquared) {
        farthest = index
        farthestSquared = squared
      }
    }
    if (farthest > 0) {
      keep[farthest] = 1
      stack.push([first, farthest], [farthest, last])
    }
  }
  return points.filter((_, index) => keep[index])
}

/** Signed shortest turn from one bearing to another, in (-180, 180]. Works for unwrapped angles too. */
export function angleDelta(from, to) {
  const delta = (((to - from) % 360) + 360) % 360
  return delta > 180 ? delta - 360 : delta
}

export function formatDistance(meters) {
  if (!Number.isFinite(meters)) return '—'
  if (meters < 0.1 * METERS_PER_NM) return `${Math.round(meters)} m`
  const nm = meters / METERS_PER_NM
  return `${nm.toFixed(nm < 10 ? 2 : 1)} nm`
}

export function formatBearing(degrees) {
  if (!Number.isFinite(degrees)) return '—'
  return `${String(Math.round(degrees) % 360).padStart(3, '0')}°`
}

export function formatSpeed(metersPerSecond) {
  if (!Number.isFinite(metersPerSecond)) return '—'
  return `${(metersPerSecond * MPS_TO_KNOTS).toFixed(1)} kn`
}

export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '—'
  const totalMinutes = Math.round(seconds / 60)
  if (totalMinutes < 1) return '<1 min'
  if (totalMinutes < 60) return `${totalMinutes} min`
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${hours}h ${String(minutes).padStart(2, '0')}m`
}

export function formatClock(milliseconds) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const mm = String(minutes).padStart(2, '0')
  const ss = String(seconds).padStart(2, '0')
  return hours ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`
}

export function formatLatLon(coords, digits = 5) {
  if (!isValidCoords(coords)) return '—'
  const [lat, lon] = coords
  return `${Math.abs(lat).toFixed(digits)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(digits)}° ${lon >= 0 ? 'E' : 'W'}`
}

/**
 * Reads one coordinate the way mariners write them:
 * "-82.5691", "82.5691 W", "W 82.5691", "82 34.146 W", "82°34.146′W", "82°34'08.8\"W".
 * Returns NaN when the text can't be read or is out of range for the axis.
 */
export function parseCoordinate(text, axis) {
  const raw = String(text ?? '').trim().toUpperCase()
  if (!raw) return NaN
  const hemispheres = axis === 'lat' ? 'NS' : 'EW'
  const letters = raw.replace(/[^A-Z]/g, '')
  if (letters && (letters.length > 1 || !hemispheres.includes(letters))) return NaN
  const numbers = raw.replace(/[^\d.\-+]+/g, ' ').trim().split(/\s+/).filter(Boolean).map(Number)
  if (!numbers.length || numbers.length > 3 || numbers.some((value) => !Number.isFinite(value))) return NaN
  const [degrees, minutes = 0, seconds = 0] = numbers
  if (numbers.length > 1 && (minutes < 0 || minutes >= 60 || seconds < 0 || seconds >= 60)) return NaN
  let value = Math.abs(degrees) + minutes / 60 + seconds / 3600
  const negative = degrees < 0 || Object.is(degrees, -0) || letters === 'S' || letters === 'W'
  if (negative) value = -value
  const limit = axis === 'lat' ? 90 : 180
  return Math.abs(value) <= limit ? value : NaN
}

/** Splits a pasted "lat, lon" pair. Returns null unless both halves read cleanly. */
export function parseCoordinatePair(text) {
  const parts = String(text ?? '').split(/[,;]/)
  if (parts.length !== 2) return null
  const lat = parseCoordinate(parts[0], 'lat')
  const lon = parseCoordinate(parts[1], 'lon')
  return Number.isFinite(lat) && Number.isFinite(lon) ? [lat, lon] : null
}
