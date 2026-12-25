import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { onStoredChange, readStored, sanitizeNavigation, writeStored } from '../lib/data.js'

const TRIP_SAVE_INTERVAL_MS = 10000

/** Everything the user has saved, kept in step with this device's storage. */
export function useNavigationData(notify) {
  const [initial] = useState(() => sanitizeNavigation({
    markers: readStored('markers', []),
    destinations: readStored('destinations', []),
    trips: readStored('trips', []),
    markerRoutes: readStored('markerRoutes', []),
  }))
  const [markers, setMarkers] = useState(initial.markers)
  const [destinations, setDestinations] = useState(initial.destinations)
  const [trips, setTrips] = useState(initial.trips)
  const [markerRoutes, setMarkerRoutes] = useState(initial.markerRoutes)
  const [activeDestinationId, setActiveDestinationId] = useState(() => {
    const id = readStored('activeDestination', null)
    return initial.destinations.some((destination) => destination.id === id) ? id : null
  })
  const [activeTripId, setActiveTripId] = useState(null) // the trip being recorded
  const recording = activeTripId !== null

  const warned = useRef(false)
  const fromOtherTab = useRef({}) // values just read from another tab's save, so not saved back
  const persist = useCallback((key, value) => {
    if (fromOtherTab.current[key] === value) return
    if (writeStored(key, value) || warned.current) return
    warned.current = true
    notify('This device’s storage is full. Save a backup so nothing is lost.', { tone: 'error' })
  }, [notify])

  useEffect(() => { persist('markers', markers) }, [markers, persist])
  useEffect(() => { persist('destinations', destinations) }, [destinations, persist])
  useEffect(() => { persist('markerRoutes', markerRoutes) }, [markerRoutes, persist])
  useEffect(() => { persist('activeDestination', activeDestinationId) }, [activeDestinationId, persist])

  // Trips save right away, except that a recording adds a point every second or
  // two. Those are written every few seconds and whenever the app is left, so
  // a sudden power loss costs seconds of track instead of rewriting it nonstop.
  const unsavedTrips = useRef(null)
  const saveTimer = useRef(null)
  const saveTrips = useCallback(() => {
    clearTimeout(saveTimer.current)
    saveTimer.current = null
    if (unsavedTrips.current) persist('trips', unsavedTrips.current)
    unsavedTrips.current = null
  }, [persist])
  useEffect(() => {
    unsavedTrips.current = trips
    if (!recording) saveTrips()
    else saveTimer.current ??= setTimeout(saveTrips, TRIP_SAVE_INTERVAL_MS)
  }, [trips, recording, saveTrips])
  useEffect(() => { saveTrips() }, [recording, saveTrips]) // a new trip is on record from its first point
  useEffect(() => {
    document.addEventListener('visibilitychange', saveTrips)
    window.addEventListener('pagehide', saveTrips)
    return () => {
      document.removeEventListener('visibilitychange', saveTrips)
      window.removeEventListener('pagehide', saveTrips)
      saveTrips()
    }
  }, [saveTrips])

  // With Helm open in two tabs, each would save its own copy over the other's.
  // Taking the other tab's save keeps both in step, so nothing gets lost.
  useEffect(() => onStoredChange((key) => {
    const setter = { markers: setMarkers, destinations: setDestinations, trips: setTrips, markerRoutes: setMarkerRoutes }[key]
    if (!setter) return
    const value = sanitizeNavigation({ [key]: readStored(key, []) })[key]
    fromOtherTab.current[key] = value
    if (key !== 'trips') {
      setter(value)
      return
    }
    // The trip recording here may have points the other tab hasn't seen saved yet.
    setTrips((mine) => {
      const newer = new Map(mine.filter((trip) => trip.updatedAt).map((trip) => [trip.id, trip]))
      const merged = value.map((trip) => newer.get(trip.id)?.updatedAt > trip.updatedAt ? newer.get(trip.id) : trip)
      return merged.some((trip, index) => trip !== value[index]) ? merged : value
    })
  }), [])

  const markerById = useMemo(() => new Map(markers.map((marker) => [marker.id, marker])), [markers])
  return {
    markers, setMarkers, markerById,
    destinations, setDestinations,
    trips, setTrips,
    markerRoutes, setMarkerRoutes,
    activeDestinationId, setActiveDestinationId,
    activeTripId, setActiveTripId, recording,
    activeDestination: destinations.find((destination) => destination.id === activeDestinationId) || null,
    activeTrip: trips.find((trip) => trip.id === activeTripId) || null,
    isEmpty: markers.length + destinations.length + trips.length + markerRoutes.length === 0,
  }
}
