import { useEffect, useMemo, useRef, useState } from 'react'
import { compactTrack, finishTrip, keepStorage, uid } from '../lib/data.js'
import { angleDelta, bearingDegrees, distanceMeters, formatDistance, isValidCoords, pathLengthMeters, roundCoords } from '../lib/geo.js'
import { useActions } from './useActions.js'

const MIN_TRACK_STEP_M = 4 // GPS jitter below this isn't recorded as travel
const MAX_TRACK_ACCURACY_M = 75 // fixes worse than this don't go into the track
const COMPACT_EVERY = 100 // points; keeps a day-long recording as light as a finished trip
const MIN_ANIMATED_PAN_PX = 4
const ARRIVAL_RADIUS_M = 60
const RESUME_WINDOW_MS = 6 * 60 * 60 * 1000 // interrupted trips older than this are just closed

function geoErrorMessage(error) {
  switch (error?.code) {
    case 1: return 'Location access is blocked. Allow it in your browser settings, then try again.'
    case 2: return 'No GPS signal right now. Try again with a clear view of the sky.'
    case 3: return 'GPS took too long to answer. Try again.'
    default: return 'Couldn’t find your position. Try again.'
  }
}

/** Where the boat is, how it's moving, and the trip being recorded. */
export function useGps({ data, map, notify }) {
  const { destinations, trips, setTrips, activeDestination, setActiveDestinationId, activeTripId, setActiveTripId, recording } = data
  const [fix, setFix] = useState(null) // { coords, accuracy, speed, manual, time }
  const [heading, setHeading] = useState(0) // without the 0/360 wrap, so turns past north go the short way
  const [course, setCourse] = useState(null)
  const [acquiring, setAcquiring] = useState(false)
  const [locating, setLocating] = useState(false)
  const [followVessel, setFollowVessel] = useState(true)

  const lastFix = useRef(null)
  const headingRef = useRef(null)
  const tripWatch = useRef(null)
  const locateSession = useRef(null)
  const signalLost = useRef(false)
  const arrivedTrip = useRef(null)

  function applyPosition(position, { manual = false, recenter = 'pan' } = {}) {
    const { latitude, longitude, accuracy, speed, heading: gpsHeading } = position.coords
    const coords = [latitude, longitude]
    if (!isValidCoords(coords)) return
    const time = position.timestamp || Date.now()
    const previous = manual ? null : lastFix.current
    const moved = previous ? distanceMeters(previous.coords, coords) : 0
    const seconds = previous ? (time - previous.time) / 1000 : 0

    let sog = !manual && Number.isFinite(speed) && speed >= 0 ? speed : null
    if (sog == null && previous && seconds >= 1) sog = moved / seconds

    let cog = !manual && Number.isFinite(gpsHeading) && gpsHeading >= 0 && (sog ?? 0) > 0.5 ? gpsHeading : null
    if (cog == null && previous && moved >= 3) cog = bearingDegrees(previous.coords, coords)
    if (cog != null) {
      if (headingRef.current == null) {
        headingRef.current = cog
      } else {
        const delta = angleDelta(headingRef.current, cog)
        if (Math.abs(delta) > 1) headingRef.current += delta * 0.35
      }
      setHeading(headingRef.current)
      setCourse(cog)
    } else if (sog != null && sog < 0.25) {
      setCourse(null)
    }

    lastFix.current = manual ? null : { coords, time }
    setFix({ coords, accuracy: manual ? 0 : (Number.isFinite(accuracy) ? accuracy : null), speed: sog, manual, time })

    const chart = map.current
    if (recenter === 'fly') {
      chart.flyTo(coords, Math.max(chart.getZoom(), 15), { duration: 1.2 })
    } else if (recenter === 'pan' && followVessel) {
      // Most fixes move the chart a pixel or two. Animating those costs battery and shows nothing.
      const pixels = chart.latLngToContainerPoint(coords).distanceTo(chart.getSize().divideBy(2))
      chart.panTo(coords, { animate: pixels > MIN_ANIMATED_PAN_PX, duration: 0.6 })
    }

    if (!recording || manual || accuracy > MAX_TRACK_ACCURACY_M) return
    setTrips((list) => {
      const index = list.findIndex((trip) => trip.id === activeTripId)
      if (index < 0) return list
      const trip = list[index]
      if (distanceMeters(trip.points.at(-1), coords) < MIN_TRACK_STEP_M) return list
      const points = [...trip.points, roundCoords(coords)]
      // updatedAt lets an interrupted trip be resumed and still show a duration.
      return list.with(index, { ...trip, points: points.length % COMPACT_EVERY ? points : compactTrack(points), updatedAt: time })
    })
  }

  function locate() {
    if (fix && (recording || locateSession.current)) {
      setFollowVessel(true)
      map.current?.flyTo(fix.coords, Math.max(map.current.getZoom(), 14), { duration: 0.8 })
      return
    }
    if (!navigator.geolocation) {
      notify('This browser can’t read GPS.', { tone: 'error' })
      return
    }
    if (locateSession.current) return
    setLocating(true)
    setFollowVessel(true)
    let best = null
    let lastError = null
    const finish = () => {
      const session = locateSession.current
      if (!session) return
      navigator.geolocation.clearWatch(session.watch)
      clearTimeout(session.timer)
      locateSession.current = null
      setLocating(false)
      if (best) notify(`Position found · ±${Math.round(best.coords.accuracy || 0)} m`)
      else notify(geoErrorMessage(lastError), { tone: 'error' })
    }
    const watch = navigator.geolocation.watchPosition((position) => {
      if (!best || (position.coords.accuracy || Infinity) < (best.coords.accuracy || Infinity)) {
        actions.applyPosition(position, { recenter: best ? 'pan' : 'fly' })
        best = position
      }
      if (position.coords.accuracy && position.coords.accuracy <= 10) finish()
    }, (error) => {
      lastError = error
      if (error.code === 1) finish()
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 })
    locateSession.current = { watch, timer: setTimeout(finish, 9000) }
  }

  function beginRecording(destination, resumeId = null) {
    if (!navigator.geolocation) {
      notify('This browser can’t read GPS, so trips can’t be recorded.', { tone: 'error' })
      return
    }
    if (recording || acquiring) return
    setAcquiring(true)
    navigator.geolocation.getCurrentPosition((position) => {
      setAcquiring(false)
      let tripId = resumeId
      if (!tripId) {
        tripId = uid()
        const points = [roundCoords([position.coords.latitude, position.coords.longitude])]
        setTrips((list) => [...list, { id: tripId, destinationId: destination.id, points, createdAt: Date.now() }])
      }
      setActiveDestinationId(destination.id)
      setActiveTripId(tripId)
      setFollowVessel(true)
      arrivedTrip.current = null
      signalLost.current = false
      actions.applyPosition(position, { recenter: 'fly' })
      tripWatch.current = navigator.geolocation.watchPosition((next) => {
        if (signalLost.current) {
          signalLost.current = false
          notify('GPS signal is back. Recording again.')
        }
        actions.applyPosition(next)
      }, (error) => {
        if (signalLost.current) return
        signalLost.current = true
        notify(error.code === 1 ? 'Location access was turned off. The trip can’t record.' : 'GPS signal lost. Recording resumes when it returns.', { tone: 'error' })
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 })
      notify(resumeId ? `Recording your trip to ${destination.name} again.` : `Recording your trip to ${destination.name}. The screen will stay on.`)
    }, (error) => {
      setAcquiring(false)
      notify(geoErrorMessage(error), { tone: 'error' })
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 })
  }

  // Picks a trip back up after a reload or after the phone closed the tab.
  function resumeTrip(tripId) {
    const trip = trips.find((item) => item.id === tripId)
    if (!trip || trip.endedAt) return
    const destination = destinations.find((item) => item.id === trip.destinationId)
    if (destination) beginRecording(destination, trip.id)
    else notify('That trip’s destination was deleted, so it can’t be resumed.', { tone: 'error' })
  }

  function stopTrip() {
    if (tripWatch.current != null) navigator.geolocation.clearWatch(tripWatch.current)
    tripWatch.current = null
    const trip = data.activeTrip
    setActiveTripId(null)
    if (!trip || trip.points.length < 2) {
      setTrips((list) => list.filter((item) => item.id !== activeTripId))
      notify('Trip ended. No movement was recorded, so nothing was saved.')
      return
    }
    setTrips((list) => list.map((item) => item.id === trip.id ? finishTrip(item) : item))
    keepStorage()
    notify(`Trip saved · ${formatDistance(pathLengthMeters(trip.points))}`)
  }

  const actions = useActions({ applyPosition, resumeTrip })

  // On launch, a trip with no end time was cut off mid-recording. Offer to
  // resume a recent one; close out older ones at their last recorded point.
  useEffect(() => {
    // Only this version writes updatedAt, so older trips (no end time either) are left alone.
    const open = trips.filter((trip) => !trip.endedAt && trip.updatedAt).sort((a, b) => b.updatedAt - a.updatedAt)
    const recent = open[0]?.updatedAt > Date.now() - RESUME_WINDOW_MS ? open[0] : null
    const stale = new Set(open.filter((trip) => trip !== recent).map((trip) => trip.id))
    if (stale.size) setTrips((list) => list.map((trip) => stale.has(trip.id) ? finishTrip(trip, trip.updatedAt) : trip))
    const destination = recent && destinations.find((item) => item.id === recent.destinationId)
    if (!destination) return
    notify(`Your trip to ${destination.name} stopped recording when the app closed.`, {
      action: { label: 'Resume', icon: 'play', run: () => actions.resumeTrip(recent.id) },
      duration: 20000,
    })
    // Launch-only check; later changes to trips are the app's own doing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => () => {
    if (tripWatch.current != null) navigator.geolocation?.clearWatch(tripWatch.current)
    if (locateSession.current) {
      navigator.geolocation?.clearWatch(locateSession.current.watch)
      clearTimeout(locateSession.current.timer)
    }
  }, [])

  // Keep the screen awake while recording.
  useEffect(() => {
    if (!recording || !('wakeLock' in navigator)) return undefined
    let lock = null
    let ended = false
    const request = async () => {
      if (document.visibilityState !== 'visible') return
      try {
        lock = await navigator.wakeLock.request('screen')
        if (ended) await lock.release()
      } catch { /* the browser may refuse */ }
    }
    request()
    document.addEventListener('visibilitychange', request)
    return () => {
      ended = true
      document.removeEventListener('visibilitychange', request)
      lock?.release().catch(() => {})
    }
  }, [recording])

  // GPS is only watched during a trip or a locate. Outside those the fix is a
  // last-known position, so speed and ETA would be stale and are hidden.
  const live = recording || locating
  const nav = useMemo(() => {
    if (!activeDestination || !fix) return null
    const distance = distanceMeters(fix.coords, activeDestination.coords)
    const bearing = bearingDegrees(fix.coords, activeDestination.coords)
    const speed = live ? fix.speed : null
    let eta = null
    if (Number.isFinite(speed) && speed > 0.25) {
      const madeGood = course != null ? speed * Math.cos((course - bearing) * Math.PI / 180) : speed
      if (madeGood > 0.25) eta = distance / madeGood
    }
    return { distance, bearing, speed, eta }
  }, [activeDestination, fix, course, live])

  useEffect(() => {
    if (!recording || !nav || nav.distance > ARRIVAL_RADIUS_M || arrivedTrip.current === activeTripId) return
    arrivedTrip.current = activeTripId
    notify(`You’ve arrived at ${activeDestination.name}. End the trip to save it.`)
  }, [recording, nav, activeDestination, activeTripId, notify])

  return { fix, heading, course, nav, live, locating, acquiring, followVessel, setFollowVessel, applyPosition, locate, beginRecording, stopTrip }
}
