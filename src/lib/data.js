import { isValidCoords, roundCoords, simplifyPath } from './geo.js'

// JSZip is only needed for share links and backups, so it loads after startup.
// Once loaded it stays in memory, so backups still work if the signal drops at sea.
let zipLibrary
function loadZip() {
  zipLibrary ??= import('jszip').then(
    (module) => module.default,
    (error) => {
      zipLibrary = undefined
      throw new Error('Couldn’t load the backup tools. Check your connection and try again.', { cause: error })
    },
  )
  return zipLibrary
}
export const preloadZipSupport = () => {
  loadZip().catch(() => {})
}

const SHARED_MAP_URL = 'https://hi-art01.github.io/nav-app/'
const STORAGE_PREFIX = 'helm:'
const MAX_NAME_LENGTH = 80
// Stored tracks keep every point that bends their line by more than this.
const STORED_TRIP_TOLERANCE_M = 2
// Shared trips are drawn on someone else's chart, so a looser fit is fine.
const SHARED_TRIP_TOLERANCE_M = 6
// Longer links get cut off by some text and chat apps, which breaks them.
export const SHARE_LINK_LIMIT = 4000

export const MARKER_TYPES = [
  { value: 'Fish spot', key: 'fish', icon: 'fish' },
  { value: 'Lobster pot', key: 'pot', icon: 'buoy' },
  { value: 'Hazard', key: 'hazard', icon: 'alert' },
  { value: 'Anchor point', key: 'anchor', icon: 'anchor' },
]
export const markerTypeMeta = (type) => MARKER_TYPES.find((item) => item.value === type) || MARKER_TYPES[0]

/** Keeps only the points that shape a track. Running it again changes nothing. */
export const compactTrack = (points) => simplifyPath(points, STORED_TRIP_TOLERANCE_M)

export const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`

// ── Local storage ───────────────────────────────────────────────────────────

export function readStored(key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem(`${STORAGE_PREFIX}${key}`))
    return value ?? fallback
  } catch {
    return fallback
  }
}

/** Returns false instead of throwing when storage is full or blocked. */
export function writeStored(key, value) {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${key}`, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

/** Calls back with the key (no prefix) whenever another open tab saves. */
export function onStoredChange(callback) {
  const handle = (event) => {
    if (event.storageArea !== localStorage || !event.key?.startsWith(STORAGE_PREFIX)) return
    callback(event.key.slice(STORAGE_PREFIX.length))
  }
  window.addEventListener('storage', handle)
  return () => window.removeEventListener('storage', handle)
}

let persistenceRequested = false
/**
 * Asks the browser not to clear saved points when the device runs low on
 * space. Called after the first save, so any prompt follows something the
 * user did. Browsers that don't support it just keep the usual rules.
 */
export function keepStorage() {
  if (persistenceRequested || !navigator.storage?.persist) return
  persistenceRequested = true
  navigator.storage.persisted()
    .then((persisted) => persisted || navigator.storage.persist())
    .catch(() => {})
}

// ── Validation ──────────────────────────────────────────────────────────────
// Everything from storage, share links and backup files passes through here,
// so a malformed item is dropped instead of breaking the chart.

const cleanName = (value, fallback) => {
  const name = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH)
  return name || fallback
}
const cleanId = (value) => (typeof value === 'string' || typeof value === 'number') && String(value).length > 0 && String(value).length <= 64 ? String(value) : uid()
const cleanCoords = (value) => {
  if (!Array.isArray(value)) return null
  const coords = [Number(value[0]), Number(value[1])]
  return isValidCoords(coords) ? roundCoords(coords) : null
}
const cleanPoints = (value) => Array.isArray(value) ? value.map(cleanCoords).filter(Boolean) : []
const cleanTime = (value) => Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : Date.now()
const cleanDepth = (value) => {
  const depth = Number(value)
  return value !== null && value !== '' && Number.isFinite(depth) && depth > 0 ? depth : null
}

export function sanitizeNavigation(input) {
  const data = input && typeof input === 'object' ? input : {}
  const markers = (Array.isArray(data.markers) ? data.markers : []).map((marker) => {
    const coords = cleanCoords(marker?.coords)
    if (!coords) return null
    return { id: cleanId(marker.id), name: cleanName(marker.name, 'Untitled spot'), type: markerTypeMeta(marker.type).value, coords, depth: cleanDepth(marker.depth) }
  }).filter(Boolean)
  const destinations = (Array.isArray(data.destinations) ? data.destinations : []).map((destination) => {
    const coords = cleanCoords(destination?.coords)
    if (!coords) return null
    return { id: cleanId(destination.id), name: cleanName(destination.name, 'Untitled destination'), coords }
  }).filter(Boolean)
  const trips = (Array.isArray(data.trips) ? data.trips : []).map((trip) => {
    const points = cleanPoints(trip?.points)
    if (!points.length || trip?.destinationId == null) return null
    const ended = Number.isFinite(trip.endedAt)
    return {
      id: cleanId(trip.id),
      destinationId: String(trip.destinationId),
      points: compactTrack(points),
      createdAt: cleanTime(trip.createdAt),
      ...(Number.isFinite(trip.updatedAt) ? { updatedAt: trip.updatedAt } : {}),
      ...(ended ? { endedAt: trip.endedAt } : {}),
    }
  }).filter(Boolean)
  const markerRoutes = (Array.isArray(data.markerRoutes) ? data.markerRoutes : []).map((route) => {
    const points = cleanPoints(route?.points)
    if (points.length < 2) return null
    const markerIds = Array.isArray(route.markerIds) ? route.markerIds.map(String) : []
    return { id: cleanId(route.id), markerIds, points, createdAt: cleanTime(route.createdAt) }
  }).filter(Boolean)
  return { markers, destinations, trips, markerRoutes }
}

/** Adds incoming items whose ids aren't already saved. */
export function mergeNavigation(current, incoming) {
  const add = (list, extra) => {
    const ids = new Set(list.map((item) => item.id))
    return [...list, ...extra.filter((item) => !ids.has(item.id))]
  }
  return {
    markers: add(current.markers, incoming.markers),
    destinations: add(current.destinations, incoming.destinations),
    trips: add(current.trips, incoming.trips),
    markerRoutes: add(current.markerRoutes, incoming.markerRoutes),
  }
}

export const countNavigation = (data) => ({
  markers: data.markers.length,
  destinations: data.destinations.length,
  trips: data.trips.length,
  routes: data.markerRoutes.length,
})

/** "Reef → Wreck → Channel", from the markers a route runs through. */
export const routeName = (route, markerById) => route.markerIds.map((id) => markerById.get(id)?.name).filter(Boolean).join(' → ') || 'Marker route'

export const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`

export function describeCounts(counts) {
  const parts = [[counts.markers, 'marker'], [counts.destinations, 'destination'], [counts.trips, 'trip'], [counts.routes, 'route']]
    .filter(([count]) => count > 0).map(([count, noun]) => plural(count, noun))
  if (!parts.length) return 'nothing'
  if (parts.length === 1) return parts[0]
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
}

export const finishTrip = (trip, endedAt = Date.now()) => ({ ...trip, endedAt, points: compactTrack(trip.points) })

/** Imported trips arrive finished, so a trip shared mid-recording is never offered for resume. */
function closeOpenTrips(data) {
  return { ...data, trips: data.trips.map((trip) => trip.endedAt || !trip.updatedAt ? trip : finishTrip(trip, trip.updatedAt)) }
}

// ── Share links ─────────────────────────────────────────────────────────────
// A link carries the points themselves, zipped into the part after "#", so
// nothing is uploaded anywhere. The format is the one every version of Helm
// reads; it only gets smaller here.

const toBase64Url = (base64) => base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromBase64Url = (value) => value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4)

function sharePayload(data) {
  const at = (coords) => roundCoords(coords, 5) // about 1 m
  return {
    version: 2,
    markers: data.markers.map(({ id, name, type, coords, depth }) => ({ id, name, type, coords: at(coords), ...(depth ? { depth } : {}) })),
    destinations: data.destinations.map(({ id, name, coords }) => ({ id, name, coords: at(coords) })),
    markerRoutes: data.markerRoutes.map(({ id, markerIds, points, createdAt }) => ({ id, markerIds, points: points.map(at), createdAt })),
    trips: data.trips.map((trip) => ({
      id: trip.id,
      destinationId: trip.destinationId,
      points: simplifyPath(trip.points, SHARED_TRIP_TOLERANCE_M).map(at),
      createdAt: trip.createdAt,
      endedAt: trip.endedAt ?? trip.updatedAt ?? trip.createdAt,
    })),
  }
}

async function buildShareUrl(data) {
  const JSZip = await loadZip()
  const zip = new JSZip()
  zip.file('helm-share.json', JSON.stringify(sharePayload(data)))
  const encoded = await zip.generateAsync({ type: 'base64', compression: 'DEFLATE', compressionOptions: { level: 9 } })
  return `${SHARED_MAP_URL}#share=z${toBase64Url(encoded)}`
}

/**
 * Builds a link for these points. If trips make it longer than a text message
 * carries safely, the most recent trips that fit go in and older ones are left
 * out. Returns the link, what's in it, and how many trips were left out.
 */
export async function buildShareLink(data) {
  const newestFirst = [...data.trips].sort((a, b) => b.createdAt - a.createdAt)
  const withTrips = (count) => ({ ...data, trips: newestFirst.slice(0, count) })
  const full = await buildShareUrl(data)
  if (full.length <= SHARE_LINK_LIMIT || !newestFirst.length) return { url: full, data, leftOutTrips: 0 }
  let fits = 0
  let url = await buildShareUrl(withTrips(0))
  let low = 1
  let high = newestFirst.length - 1
  while (low <= high) {
    const middle = (low + high) >> 1
    const candidate = await buildShareUrl(withTrips(middle))
    if (candidate.length <= SHARE_LINK_LIMIT) {
      fits = middle
      url = candidate
      low = middle + 1
    } else {
      high = middle - 1
    }
  }
  return { url, data: withTrips(fits), leftOutTrips: newestFirst.length - fits }
}

// Lenient on purpose: chat apps sometimes glue a period or bracket onto the end
// of a pasted link, and a link that still holds its data should still open.
const SHARE_HASH = /^#(?:[^#]*&)?share=([\w-]+)/
export const hasShareHash = () => SHARE_HASH.test(window.location.hash)

export function clearShareHash() {
  if (!window.location.hash) return
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
}

/** Returns sanitized navigation from the URL hash, or null if there isn't any. */
export async function readShareHash() {
  const value = window.location.hash.match(SHARE_HASH)?.[1]
  if (!value) return null
  // A failed load rejects (rather than returning null) so the caller keeps the link.
  const JSZip = value.startsWith('z') ? await loadZip() : null
  try {
    let parsed
    if (JSZip) {
      const zip = await JSZip.loadAsync(fromBase64Url(value.slice(1)), { base64: true })
      const file = zip.file('helm-share.json')
      if (!file) return null
      parsed = JSON.parse(await file.async('string'))
    } else {
      // Links made by the earliest version of the app.
      const percentEncoded = Array.from(atob(fromBase64Url(value)), (char) => `%${char.charCodeAt(0).toString(16).padStart(2, '0')}`).join('')
      parsed = JSON.parse(decodeURIComponent(percentEncoded))
    }
    if (!Array.isArray(parsed?.markers) || !Array.isArray(parsed?.destinations) || !Array.isArray(parsed?.trips)) return null
    return closeOpenTrips(sanitizeNavigation(parsed))
  } catch {
    return null
  }
}

// ── Backup files ────────────────────────────────────────────────────────────

export async function downloadBackup(data) {
  const JSZip = await loadZip()
  const zip = new JSZip()
  zip.file('helm-navigation.json', JSON.stringify({ version: 2, exportedAt: new Date().toISOString(), ...data }, null, 2))
  const blob = await zip.generateAsync({ type: 'blob' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `helm-navigation-${new Date().toISOString().slice(0, 10)}.zip`
  document.body.appendChild(link)
  link.click()
  link.remove()
  // Revoking right away can cancel the download in some browsers.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function readBackup(file) {
  const JSZip = await loadZip()
  let zip
  try {
    zip = await JSZip.loadAsync(file)
  } catch {
    throw new Error('That file isn’t a ZIP backup. Choose a file exported from Helm.')
  }
  const jsonFile = zip.file('helm-navigation.json')
  if (!jsonFile) throw new Error('That ZIP has no Helm data in it. Choose a file exported from Helm.')
  let parsed
  try {
    parsed = JSON.parse(await jsonFile.async('string'))
  } catch {
    throw new Error('That backup is damaged and can’t be read.')
  }
  if (!Array.isArray(parsed?.markers) || !Array.isArray(parsed?.destinations) || !Array.isArray(parsed?.trips)) {
    throw new Error('That backup is missing markers, destinations or trips.')
  }
  return closeOpenTrips(sanitizeNavigation(parsed))
}
