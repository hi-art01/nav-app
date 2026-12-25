// Run with `npm test`. Covers the parts where a quiet mistake would cost saved data.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SHARE_LINK_LIMIT, buildShareLink, compactTrack, mergeNavigation, readShareHash, sanitizeNavigation } from './data.js'
import { angleDelta, distanceMeters, parseCoordinate, parseCoordinatePair, pathLengthMeters } from './geo.js'

// A winding track, one point every few meters.
const track = (count) => Array.from({ length: count }, (_, i) => [27.6 + i * 0.00005, -82.8 + Math.sin(i / 25) * 0.002])

test('compacting a track keeps its ends and length, and is stable', () => {
  const points = track(1000)
  const compact = compactTrack(points)
  assert.ok(compact.length < 200)
  assert.deepEqual([compact[0], compact.at(-1)], [points[0], points.at(-1)])
  assert.ok(Math.abs(pathLengthMeters(compact) / pathLengthMeters(points) - 1) < 0.01)
  assert.deepEqual(compactTrack(compact), compact)
})

test('compacting every 100 points while recording matches doing it once', () => {
  const points = track(3000)
  const live = points.reduce((list, point) => {
    const next = [...list, point]
    return next.length % 100 ? next : compactTrack(next)
  }, [])
  assert.ok(live.length < 500)
  assert.ok(Math.abs(pathLengthMeters(live) / pathLengthMeters(points) - 1) < 0.01)
})

test('bad saved data is dropped, not passed on', () => {
  const clean = sanitizeNavigation({
    markers: [null, { name: 'No place' }, { id: 1, name: ' Reef  one ', type: 'Nonsense', coords: ['27.5', -82], depth: -3 }],
    destinations: 'oops',
    trips: [{ points: [[1, 1]] }, { id: 't', destinationId: 'd', points: [[1, 1], [999, 0]] }],
  })
  assert.deepEqual(clean.markers, [{ id: '1', name: 'Reef one', type: 'Fish spot', coords: [27.5, -82], depth: null }])
  assert.deepEqual([clean.destinations, clean.markerRoutes], [[], []])
  assert.deepEqual(clean.trips.map((trip) => trip.points), [[[1, 1]]])
})

test('a share link carries the points and stays short', async () => {
  const now = 1_700_000_000_000
  const noisy = (seed) => Array.from({ length: 200 }, (_, i) => [27 + Math.sin(seed * 99 + i * 7.3) / 50, -82 + Math.cos(seed * 31 + i * 3.1) / 50])
  const data = sanitizeNavigation({
    markers: [{ id: 'm', name: 'Wreck', type: 'Hazard', coords: [27.61234, -82.71234], depth: 12 }],
    destinations: [{ id: 'd', name: 'Harbor', coords: [27.5, -82.5] }],
    trips: Array.from({ length: 12 }, (_, i) => ({ id: `t${i}`, destinationId: 'd', points: noisy(i), createdAt: now + i, endedAt: now + i + 1000 })),
  })
  const link = await buildShareLink(data)
  assert.ok(link.url.length <= SHARE_LINK_LIMIT)
  assert.equal(link.leftOutTrips + link.data.trips.length, 12)
  assert.ok(link.leftOutTrips > 0)

  globalThis.window = { location: { hash: new URL(link.url).hash } }
  const received = await readShareHash()
  assert.deepEqual(received.markers, data.markers)
  assert.deepEqual(received.destinations, data.destinations)
  if (received.trips.length) assert.equal(received.trips[0].id, 't11') // newest first
  assert.equal(mergeNavigation(received, received).markers.length, 1)

  globalThis.window.location.hash = new URL(link.url).hash.slice(0, 60)
  assert.equal(await readShareHash(), null)
})

test('coordinates read the way mariners write them', () => {
  assert.equal(parseCoordinate('82 34.146 W', 'lon').toFixed(4), '-82.5691')
  assert.equal(parseCoordinate('27°38\'41"N', 'lat').toFixed(4), '27.6447')
  assert.ok(Number.isNaN(parseCoordinate('91', 'lat')))
  assert.deepEqual(parseCoordinatePair('27.6, -82.5'), [27.6, -82.5])
  assert.equal(parseCoordinatePair('27.6'), null)
})

test('turns and distances', () => {
  assert.equal(angleDelta(350, 10), 20)
  assert.equal(angleDelta(710, 10), 20) // unwrapped headings
  assert.ok(Math.abs(distanceMeters([27, -82], [28, -82]) - 111195) < 5)
})
