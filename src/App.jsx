import { Component, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import './App.css'
import { Icon } from './components/Icon.jsx'
import { Dialog } from './components/Dialog.jsx'
import {
  angleDelta, bearingDegrees, distanceMeters, formatBearing, formatClock, formatDistance, formatDuration,
  formatLatLon, formatSpeed, isValidCoords, parseCoordinate, parseCoordinatePair, pathLengthMeters, roundCoords,
} from './lib/geo.js'
import {
  MARKER_TYPES, SHARE_LINK_LIMIT, buildShareLink, clearShareHash, countNavigation, describeCounts, downloadBackup,
  finishTrip, hasShareHash, keepStorage, markerTypeMeta, mergeNavigation, onStoredChange, preloadZipSupport, readBackup,
  readShareHash, readStored, sanitizeNavigation, uid, writeStored,
} from './lib/data.js'
import { CHART_STYLES, createNoaaLayer, createSatelliteLayer, destinationIcon, markerIcon, textLabel, vesselIcon } from './lib/chart.js'

const DEFAULT_VIEW = { center: [27.6448, -82.5691], zoom: 13 }
const MOBILE_QUERY = '(max-width: 768px)'
const MIN_TRACK_STEP_M = 4 // GPS jitter below this isn't recorded as travel
const MAX_TRACK_ACCURACY_M = 75 // fixes worse than this don't go into the track
const ARRIVAL_RADIUS_M = 60
const RECENT_TRIPS_SHOWN = 3
const RESUME_WINDOW_MS = 6 * 60 * 60 * 1000 // interrupted trips older than this are just closed
const tripDateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const dayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const timeOfDayFormat = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

const TRACK_COLOR = '#46dcb9'
const TRACK_COLOR_MUTED = '#7fb0ff'
const ROUTE_COLOR = '#f5b45c'
const ROUTE_COLOR_SELECTED = '#ffe08a'
const CASING_COLOR = '#03171a'

function geoErrorMessage(error) {
  switch (error?.code) {
    case 1: return 'Location access is blocked. Allow it in your browser settings, then try again.'
    case 2: return 'No GPS signal right now. Try again with a clear view of the sky.'
    case 3: return 'GPS took too long to answer. Try again.'
    default: return 'Couldn’t find your position. Try again.'
  }
}

function useMediaQuery(query) {
  const subscribe = useCallback((onChange) => {
    const list = window.matchMedia(query)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}

const plural = (count, one, many = `${one}s`) => `${count} ${count === 1 ? one : many}`

// ── Small presentational pieces ─────────────────────────────────────────────

// `onAdd` puts an Add button in the header on desktop. In the phone sheet the
// header stays a clean accordion row and the button sits under the list instead.
// An empty section shows its own Add button, so neither appears until there's a list.
function PanelSection({ id, title, count, onAdd, addLabel, collapsible, open, onToggle, children }) {
  const headingId = `${id}-heading`
  return (
    <section className={`panel-section${collapsible ? ' is-collapsible' : ''}${open ? ' is-open' : ''}`} aria-labelledby={headingId}>
      <div className="section-head">
        <h2 className="section-title" id={collapsible ? undefined : headingId}>
          {collapsible ? (
            <button id={headingId} type="button" className="section-toggle" aria-expanded={open} onClick={onToggle}>
              <span>{title}</span>{' '}
              {count != null && <span className="count">{count}</span>}
              <Icon name="chevronDown" size={18} className="chev" />
            </button>
          ) : (
            <>
              <span>{title}</span>{' '}
              {count != null && <span className="count">{count}</span>}
            </>
          )}
        </h2>
        {onAdd && !collapsible && count > 0 && (
          <button type="button" className="btn btn-quiet btn-sm" onClick={onAdd}>
            <Icon name="plus" size={16} />Add<span className="sr-only"> {addLabel}</span>
          </button>
        )}
      </div>
      {(!collapsible || open) && (
        <div className="section-body">
          {children}
          {onAdd && collapsible && count > 0 && (
            <button type="button" className="btn btn-quiet btn-sm section-add" onClick={onAdd}>
              <Icon name="plus" size={16} />Add {addLabel}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

function Segmented({ name, label, options, value, onChange, disabled = false, size }) {
  return (
    <fieldset className={`segmented${size ? ` segmented-${size}` : ''}`} disabled={disabled}>
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label key={option.value} className="segment">
          <input type="radio" name={name} value={option.value} checked={value === option.value} onChange={() => onChange(option.value)} />
          <span>{option.label}</span>
        </label>
      ))}
    </fieldset>
  )
}

function TypeBadge({ type, size = 32 }) {
  const meta = markerTypeMeta(type)
  return <span className={`type-badge type-${meta.key}`} style={{ width: size, height: size }}><Icon name={meta.icon} size={Math.round(size * 0.55)} strokeWidth={2} /></span>
}

// ── Navigator ───────────────────────────────────────────────────────────────

function Navigator() {
  const isMobile = useMediaQuery(MOBILE_QUERY)
  const touch = useMediaQuery('(pointer: coarse)')
  const tapWord = touch ? 'Tap' : 'Click'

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
  const [mapStyle, setMapStyle] = useState(() => {
    const style = readStored('mapStyle', 'satellite')
    return CHART_STYLES.some((item) => item.id === style) ? style : 'satellite'
  })
  const [depthUnits, setDepthUnits] = useState(() => readStored('noaaDepthUnits', 'feet') === 'meters' ? 'meters' : 'feet')
  const [lastBackupAt, setLastBackupAt] = useState(() => {
    const time = readStored('lastBackupAt', null)
    return Number.isFinite(time) ? time : null
  })

  const [fix, setFix] = useState(null) // { coords, accuracy, speed, manual, time }
  const [heading, setHeading] = useState(0)
  // Heading without the 0/360 wrap, so CSS transitions turn the short way past north.
  const [mapTurn, setMapTurn] = useState(0)
  const [course, setCourse] = useState(null)
  const [tracking, setTracking] = useState(false)
  const [activeTripId, setActiveTripId] = useState(null)
  const [acquiring, setAcquiring] = useState(false)
  const [locating, setLocating] = useState(false)
  const [followVessel, setFollowVessel] = useState(true)
  const [followHeading, setFollowHeading] = useState(false)
  const [now, setNow] = useState(() => Date.now())

  const [picking, setPicking] = useState(null) // 'draft' | 'position' | null
  const [draft, setDraft] = useState(null)
  const [pointDialogOpen, setPointDialogOpen] = useState(false)
  const [selectedMarkerId, setSelectedMarkerId] = useState(null)
  const [selectedRouteId, setSelectedRouteId] = useState(null)
  const [routeBuilder, setRouteBuilder] = useState(null) // { markerIds }
  const [menuOpen, setMenuOpen] = useState(false)
  const [openSection, setOpenSection] = useState('destinations')
  const [layersOpen, setLayersOpen] = useState(false)
  const [depthPanelOpen, setDepthPanelOpen] = useState(false)
  const [markerFilter, setMarkerFilter] = useState('')
  const [toast, setToast] = useState(null)
  const [pendingImport, setPendingImport] = useState(null)
  const [shareLink, setShareLink] = useState(null) // { url, summary, note } when the copy dialog is open
  const [sharing, setSharing] = useState(false)
  const [showAllTrips, setShowAllTrips] = useState(false)
  const [mapReady, setMapReady] = useState(false)

  const mapAreaRef = useRef(null)
  const attributionSlot = useRef(null)
  const mapNode = useRef(null)
  const map = useRef(null)
  const groups = useRef(null)
  const vessel = useRef(null)
  const watchId = useRef(null)
  const locateSession = useRef(null)
  const wakeLock = useRef(null)
  const fileInput = useRef(null)
  const layersRef = useRef(null)
  const toastTimer = useRef(null)
  const toastRef = useRef(null) // the toast on screen, for folding repeated deletes
  const lastFixRef = useRef(null)
  const headingRef = useRef(0)
  const hasHeadingRef = useRef(false)
  const vesselTurnRef = useRef(0)
  const gpsLostRef = useRef(false)
  const arrivedRef = useRef(null)
  const storageWarnedRef = useRef(false)
  const fromOtherTab = useRef({}) // values just read from another tab's save, so not saved back
  const live = useRef({})

  const activeDestination = destinations.find((destination) => destination.id === activeDestinationId) || null
  const activeTrip = trips.find((trip) => trip.id === activeTripId) || null
  const selectedMarker = markers.find((marker) => marker.id === selectedMarkerId) || null
  const selectedRoute = markerRoutes.find((route) => route.id === selectedRouteId) || null
  const markerById = useMemo(() => new Map(markers.map((marker) => [marker.id, marker])), [markers])
  const rotationActive = followHeading && !picking
  // Off course-up, park on the nearest full turn so the chart unwinds the short way.
  const mapRotation = rotationActive ? mapTurn : Math.round(mapTurn / 360) * 360

  // ── Feedback ──────────────────────────────────────────────────────────────

  const notify = useCallback((message, { tone = 'info', action = null, duration } = {}) => {
    clearTimeout(toastTimer.current)
    const previous = toastRef.current
    let text = message
    let finalAction = action
    // A second delete while Undo is still showing folds both into one Undo. After
    // a delete the next row's delete button slides under the finger, so a double
    // tap shouldn't cost the first item. Newest is restored first so positions hold.
    if (action?.undo && previous?.action?.undo) {
      const count = (previous.action.count || 1) + 1
      finalAction = { ...action, count, run: () => { action.run(); previous.action.run() } }
      text = `Deleted ${count} items`
    }
    const id = `${Date.now()}-${Math.random()}`
    const next = { id, message: text, tone, action: finalAction }
    toastRef.current = next
    setToast(next)
    toastTimer.current = setTimeout(() => {
      if (toastRef.current?.id === id) toastRef.current = null
      setToast((current) => current?.id === id ? null : current)
    }, duration ?? (finalAction?.undo ? 10000 : finalAction || tone === 'error' ? 7000 : 4000))
  }, [])
  const dismissToast = () => {
    clearTimeout(toastTimer.current)
    toastRef.current = null
    setToast(null)
  }
  useEffect(() => () => clearTimeout(toastTimer.current), [])

  // ── Persistence ───────────────────────────────────────────────────────────

  const persist = useCallback((key, value) => {
    if (fromOtherTab.current[key] === value) return
    if (writeStored(key, value) || storageWarnedRef.current) return
    storageWarnedRef.current = true
    notify('This device’s storage is full. Save a backup so nothing is lost.', { tone: 'error' })
  }, [notify])
  // With Helm open in two tabs, each would save its own copy over the other's.
  // Taking the other tab's save keeps both in step, so nothing gets lost.
  useEffect(() => onStoredChange((key) => {
    const setter = { markers: setMarkers, destinations: setDestinations, trips: setTrips, markerRoutes: setMarkerRoutes }[key]
    if (!setter) return
    const value = sanitizeNavigation({ [key]: readStored(key, []) })[key]
    fromOtherTab.current[key] = value
    setter(value)
  }), [])
  useEffect(() => { persist('markers', markers) }, [markers, persist])
  useEffect(() => { persist('destinations', destinations) }, [destinations, persist])
  useEffect(() => { persist('trips', trips) }, [trips, persist])
  useEffect(() => { persist('markerRoutes', markerRoutes) }, [markerRoutes, persist])
  useEffect(() => { persist('activeDestination', activeDestinationId) }, [activeDestinationId, persist])
  useEffect(() => { persist('mapStyle', mapStyle) }, [mapStyle, persist])
  useEffect(() => { persist('noaaDepthUnits', depthUnits) }, [depthUnits, persist])

  // ── Map setup ─────────────────────────────────────────────────────────────

  useEffect(() => {
    const saved = readStored('view', null)
    const view = saved && isValidCoords(saved.center) && Number.isFinite(saved.zoom) ? saved : DEFAULT_VIEW
    const leafletMap = L.map(mapNode.current, { zoomControl: false, zoomSnap: 0.5, wheelPxPerZoomLevel: 90 }).setView(view.center, view.zoom)
    leafletMap.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noreferrer">Leaflet</a>')
    // Credits live outside the chart element, so course-up rotation (which
    // enlarges and turns that element) never carries them off-screen.
    const attribution = leafletMap.attributionControl.getContainer()
    attributionSlot.current?.appendChild(attribution)
    leafletMap.createPane('routesPane').style.zIndex = 450
    map.current = leafletMap
    groups.current = {
      trips: L.layerGroup().addTo(leafletMap),
      routes: L.layerGroup().addTo(leafletMap),
      course: L.layerGroup().addTo(leafletMap),
      destinations: L.layerGroup().addTo(leafletMap),
      markers: L.layerGroup().addTo(leafletMap),
      vessel: L.layerGroup().addTo(leafletMap),
    }
    leafletMap.on('click', (event) => live.current.onMapClick?.([event.latlng.lat, event.latlng.lng]))
    leafletMap.on('dragstart', () => live.current.onUserPan?.())
    leafletMap.on('moveend', () => {
      const center = leafletMap.getCenter()
      writeStored('view', { center: [center.lat, center.lng], zoom: leafletMap.getZoom() })
    })
    const syncLabels = () => leafletMap.getContainer().classList.toggle('show-labels', leafletMap.getZoom() >= 14)
    leafletMap.on('zoomend', syncLabels)
    syncLabels()
    setMapReady(true)
    return () => {
      leafletMap.remove()
      attribution.remove()
      map.current = null
      groups.current = null
      vessel.current = null
    }
  }, [])

  // Base chart: satellite imagery or a NOAA chart in the chosen sounding units.
  useEffect(() => {
    const leafletMap = map.current
    if (!leafletMap) return undefined
    const layer = mapStyle === 'satellite'
      ? createSatelliteLayer({ onError: () => notify('Satellite imagery isn’t loading. Check your connection.', { tone: 'error' }) })
      : createNoaaLayer({ style: mapStyle, units: depthUnits, onError: () => notify('NOAA charts aren’t responding. Try again, or switch to Satellite.', { tone: 'error' }) })
    layer.addTo(leafletMap)
    layer.bringToBack()
    return () => { layer.remove() }
  }, [mapStyle, depthUnits, notify])

  // Course-up: the chart element grows to the container's diagonal so rotating
  // it never exposes empty corners, then turns opposite to the heading.
  useEffect(() => {
    const area = mapAreaRef.current
    const node = mapNode.current
    if (!area || !node) return undefined
    const apply = () => {
      if (rotationActive) {
        const width = area.clientWidth
        const height = area.clientHeight
        const diagonal = Math.ceil(Math.hypot(width, height))
        Object.assign(node.style, { width: `${diagonal}px`, height: `${diagonal}px`, left: `${Math.round((width - diagonal) / 2)}px`, top: `${Math.round((height - diagonal) / 2)}px`, right: 'auto', bottom: 'auto' })
      } else {
        Object.assign(node.style, { width: '', height: '', left: '', top: '', right: '', bottom: '' })
      }
      map.current?.invalidateSize({ animate: false })
    }
    apply()
    const observer = new ResizeObserver(apply)
    observer.observe(area)
    return () => observer.disconnect()
  }, [rotationActive])

  // ── Map layers ────────────────────────────────────────────────────────────

  useEffect(() => {
    const group = groups.current?.markers
    if (!group) return
    group.clearLayers()
    const inRoute = new Set(routeBuilder?.markerIds || [])
    markers.forEach((marker) => {
      const selected = marker.id === selectedMarkerId
      const layer = L.marker(marker.coords, {
        icon: markerIcon(marker.type, { selected, inRoute: inRoute.has(marker.id) }),
        title: `${marker.name} (${marker.type})`,
        keyboard: true,
        riseOnHover: true,
        zIndexOffset: selected ? 600 : 0,
      })
      layer.bindTooltip(textLabel(marker.name), { permanent: true, direction: 'right', offset: [16, 0], className: 'pin-label', interactive: false })
      layer.on('click', () => live.current.onMarkerClick?.(marker.id))
      group.addLayer(layer)
    })
  }, [markers, selectedMarkerId, routeBuilder, mapReady])

  useEffect(() => {
    const group = groups.current?.destinations
    if (!group) return
    group.clearLayers()
    destinations.forEach((destination) => {
      const active = destination.id === activeDestinationId
      const layer = L.marker(destination.coords, {
        icon: destinationIcon({ active }),
        title: `${destination.name} (destination)`,
        keyboard: true,
        zIndexOffset: active ? 800 : 200,
      })
      layer.bindTooltip(textLabel(destination.name), { permanent: true, direction: 'right', offset: [16, 0], className: `pin-label pin-label-destination${active ? ' is-active' : ''}`, interactive: false })
      layer.on('click', () => live.current.onDestinationClick?.(destination.id))
      group.addLayer(layer)
    })
  }, [destinations, activeDestinationId, mapReady])

  useEffect(() => {
    const group = groups.current?.trips
    if (!group) return
    group.clearLayers()
    const visible = activeDestinationId ? trips.filter((trip) => trip.destinationId === activeDestinationId) : trips
    visible.forEach((trip) => {
      if (trip.points.length < 2) return
      const emphasized = Boolean(activeDestinationId)
      group.addLayer(L.polyline(trip.points, { pane: 'routesPane', color: CASING_COLOR, weight: emphasized ? 9 : 7, opacity: 0.45, lineCap: 'round', lineJoin: 'round', interactive: false }))
      group.addLayer(L.polyline(trip.points, { pane: 'routesPane', color: emphasized ? TRACK_COLOR : TRACK_COLOR_MUTED, weight: emphasized ? 5 : 3.5, opacity: trip.id === activeTripId ? 1 : 0.9, lineCap: 'round', lineJoin: 'round', interactive: false }))
    })
  }, [trips, activeDestinationId, activeTripId, mapReady])

  useEffect(() => {
    const group = groups.current?.routes
    if (!group) return
    group.clearLayers()
    markerRoutes.forEach((route) => {
      const selected = route.id === selectedRouteId
      group.addLayer(L.polyline(route.points, { pane: 'routesPane', color: CASING_COLOR, weight: selected ? 11 : 8, opacity: 0.45, lineCap: 'round', lineJoin: 'round', interactive: false }))
      const line = L.polyline(route.points, { pane: 'routesPane', color: selected ? ROUTE_COLOR_SELECTED : ROUTE_COLOR, weight: selected ? 6 : 4, opacity: 0.95, dashArray: '10 8', lineCap: 'round', lineJoin: 'round', bubblingMouseEvents: false })
      line.on('click', () => live.current.onRouteClick?.(route.id))
      group.addLayer(line)
    })
    const draftPoints = (routeBuilder?.markerIds || []).map((id) => markerById.get(id)?.coords).filter(Boolean)
    if (draftPoints.length > 1) {
      group.addLayer(L.polyline(draftPoints, { pane: 'routesPane', color: ROUTE_COLOR_SELECTED, weight: 4, opacity: 0.95, dashArray: '4 8', lineCap: 'round', interactive: false }))
    }
  }, [markerRoutes, selectedRouteId, routeBuilder, markerById, mapReady])

  // Course line from the boat to the destination.
  useEffect(() => {
    const group = groups.current?.course
    if (!group) return
    group.clearLayers()
    if (!fix || !activeDestination) return
    const points = [fix.coords, activeDestination.coords]
    group.addLayer(L.polyline(points, { pane: 'routesPane', color: CASING_COLOR, weight: 5, opacity: 0.5, interactive: false }))
    group.addLayer(L.polyline(points, { pane: 'routesPane', color: '#f2fbf9', weight: 2, opacity: 0.95, dashArray: '2 8', lineCap: 'round', interactive: false }))
  }, [fix, activeDestination, mapReady])

  useEffect(() => {
    const group = groups.current?.vessel
    if (!group) return
    if (!fix) {
      group.clearLayers()
      vessel.current = null
      return
    }
    const radius = fix.manual ? 0 : Math.max(fix.accuracy || 0, 3)
    if (!vessel.current) {
      const circle = L.circle(fix.coords, { radius, color: '#58e1c4', weight: 1, fillColor: '#58e1c4', fillOpacity: 0.12, interactive: false })
      const boat = L.marker(fix.coords, { icon: vesselIcon(headingRef.current), interactive: false, keyboard: false, zIndexOffset: 1000 })
      vesselTurnRef.current = headingRef.current
      group.addLayer(circle)
      group.addLayer(boat)
      vessel.current = { boat, circle }
    } else {
      vessel.current.boat.setLatLng(fix.coords)
      vessel.current.circle.setLatLng(fix.coords).setRadius(radius)
    }
  }, [fix, mapReady])

  useEffect(() => {
    const svg = vessel.current?.boat.getElement()?.querySelector('svg')
    if (!svg) return
    vesselTurnRef.current += angleDelta(vesselTurnRef.current, heading)
    svg.style.transform = `rotate(${vesselTurnRef.current}deg)`
  }, [heading, fix])

  // Only follow the heading while course-up is on, so the parked turn stays put.
  useEffect(() => {
    if (rotationActive) setMapTurn((current) => current + angleDelta(current, heading))
  }, [heading, rotationActive])

  // ── GPS ───────────────────────────────────────────────────────────────────

  function applyPosition(position, { manual = false, recenter = 'pan' } = {}) {
    const { latitude, longitude, accuracy, speed, heading: gpsHeading } = position.coords
    const coords = [latitude, longitude]
    if (!isValidCoords(coords)) return
    const time = position.timestamp || Date.now()
    const previous = manual ? null : lastFixRef.current
    const moved = previous ? distanceMeters(previous.coords, coords) : 0
    const seconds = previous ? (time - previous.time) / 1000 : 0

    let sog = !manual && Number.isFinite(speed) && speed >= 0 ? speed : null
    if (sog == null && previous && seconds >= 1) sog = moved / seconds

    let cog = !manual && Number.isFinite(gpsHeading) && gpsHeading >= 0 && (sog ?? 0) > 0.5 ? gpsHeading : null
    if (cog == null && previous && moved >= 3) cog = bearingDegrees(previous.coords, coords)
    if (cog != null) {
      if (!hasHeadingRef.current) {
        headingRef.current = cog
        hasHeadingRef.current = true
      } else {
        const delta = angleDelta(headingRef.current, cog)
        if (Math.abs(delta) > 1) headingRef.current = (headingRef.current + delta * 0.35 + 360) % 360
      }
      setHeading(headingRef.current)
      setCourse(cog)
    } else if (sog != null && sog < 0.25) {
      setCourse(null)
    }

    lastFixRef.current = manual ? null : { coords, time }
    setFix({ coords, accuracy: manual ? 0 : (Number.isFinite(accuracy) ? accuracy : null), speed: sog, manual, time })

    const leafletMap = map.current
    if (leafletMap && live.current.followVessel) {
      if (recenter === 'fly') leafletMap.flyTo(coords, Math.max(leafletMap.getZoom(), 15), { duration: 1.2 })
      else leafletMap.panTo(coords, { animate: true, duration: 0.6 })
    }

    const tripId = live.current.activeTripId
    if (live.current.tracking && tripId && !manual && !(accuracy > MAX_TRACK_ACCURACY_M)) {
      setTrips((list) => {
        const index = list.findIndex((trip) => trip.id === tripId)
        if (index < 0) return list
        const trip = list[index]
        const last = trip.points.at(-1)
        if (last && distanceMeters(last, coords) < MIN_TRACK_STEP_M) return list
        const next = list.slice()
        // updatedAt lets an interrupted trip be resumed and still show a duration.
        next[index] = { ...trip, points: [...trip.points, roundCoords(coords)], updatedAt: time }
        return next
      })
    }
  }

  function locate() {
    if (fix && (tracking || locateSession.current)) {
      setFollowVessel(true)
      live.current.followVessel = true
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
    live.current.followVessel = true
    let best = null
    let lastError = null
    let first = true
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
        best = position
        live.current.applyPosition(position, { recenter: first ? 'fly' : 'pan' })
        first = false
      }
      if (position.coords.accuracy && position.coords.accuracy <= 10) finish()
    }, (error) => {
      lastError = error
      if (error.code === 1) finish()
    }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 })
    locateSession.current = { watch, timer: setTimeout(finish, 9000) }
  }

  function startTrip() {
    if (!activeDestination) {
      // The button reads "Choose destination" here, so go straight to it.
      if (!destinations.length) {
        openNewPoint('destination')
      } else {
        notify('Pick one of your destinations. Trips are saved to where you’re headed.')
        showSection('destinations')
      }
      return
    }
    beginRecording(activeDestination)
  }

  // Picks a trip back up after a reload or after the phone closed the tab.
  function resumeTrip(tripId) {
    const trip = trips.find((item) => item.id === tripId)
    if (!trip || trip.endedAt || live.current.tracking) return
    const destination = destinations.find((item) => item.id === trip.destinationId)
    if (!destination) {
      notify('That trip’s destination was deleted, so it can’t be resumed.', { tone: 'error' })
      return
    }
    beginRecording(destination, trip.id)
  }

  function beginRecording(destination, resumeId = null) {
    if (!navigator.geolocation) {
      notify('This browser can’t read GPS, so trips can’t be recorded.', { tone: 'error' })
      return
    }
    if (live.current.tracking) return
    setAcquiring(true)
    navigator.geolocation.getCurrentPosition((position) => {
      setAcquiring(false)
      if (live.current.tracking) return
      let tripId = resumeId
      if (!tripId) {
        const trip = { id: uid(), destinationId: destination.id, points: [roundCoords([position.coords.latitude, position.coords.longitude])], createdAt: Date.now() }
        setTrips((list) => [...list, trip])
        tripId = trip.id
      }
      setActiveDestinationId(destination.id)
      Object.assign(live.current, { activeTripId: tripId, tracking: true, followVessel: true })
      setActiveTripId(tripId)
      setTracking(true)
      setFollowVessel(true)
      arrivedRef.current = null
      gpsLostRef.current = false
      live.current.applyPosition(position, { recenter: 'fly' })
      watchId.current = navigator.geolocation.watchPosition((next) => {
        if (gpsLostRef.current) {
          gpsLostRef.current = false
          notify('GPS signal is back. Recording again.')
        }
        live.current.applyPosition(next)
      }, (error) => {
        if (gpsLostRef.current) return
        gpsLostRef.current = true
        notify(error.code === 1 ? 'Location access was turned off. The trip can’t record.' : 'GPS signal lost. Recording resumes when it returns.', { tone: 'error' })
      }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 })
      notify(resumeId ? `Recording your trip to ${destination.name} again.` : `Recording your trip to ${destination.name}. The screen will stay on.`)
    }, (error) => {
      setAcquiring(false)
      notify(geoErrorMessage(error), { tone: 'error' })
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 5000 })
  }

  function stopTrip() {
    if (watchId.current != null) navigator.geolocation?.clearWatch(watchId.current)
    watchId.current = null
    const trip = trips.find((item) => item.id === activeTripId)
    Object.assign(live.current, { tracking: false, activeTripId: null })
    setTracking(false)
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

  // On launch, a trip with no end time was cut off mid-recording. Offer to
  // resume a recent one; close out older ones at their last recorded point.
  useEffect(() => {
    const now = Date.now()
    const lastSeen = (trip) => trip.updatedAt
    // Only this version writes updatedAt, so older trips (no end time either) are left alone.
    const open = trips.filter((trip) => !trip.endedAt && trip.updatedAt)
    if (!open.length) return
    const recent = open.filter((trip) => now - lastSeen(trip) < RESUME_WINDOW_MS).sort((a, b) => lastSeen(b) - lastSeen(a))[0]
    const stale = open.filter((trip) => trip !== recent).map((trip) => trip.id)
    if (stale.length) setTrips((list) => list.map((trip) => stale.includes(trip.id) ? finishTrip(trip, lastSeen(trip)) : trip))
    const destination = recent && destinations.find((item) => item.id === recent.destinationId)
    if (!destination) return
    notify(`Your trip to ${destination.name} stopped recording when the app closed.`, {
      action: { label: 'Resume', icon: 'play', run: () => live.current.resumeTrip?.(recent.id) },
      duration: 20000,
    })
    // Launch-only check; later changes to trips are the app's own doing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => () => {
    if (watchId.current != null) navigator.geolocation?.clearWatch(watchId.current)
    if (locateSession.current) {
      navigator.geolocation?.clearWatch(locateSession.current.watch)
      clearTimeout(locateSession.current.timer)
    }
  }, [])

  // Keep the screen awake while recording.
  useEffect(() => {
    if (!tracking) return undefined
    const request = async () => {
      if (!('wakeLock' in navigator)) return
      try { wakeLock.current = await navigator.wakeLock.request('screen') } catch { /* the browser may refuse */ }
    }
    const onVisibility = () => { if (document.visibilityState === 'visible') request() }
    request()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      wakeLock.current?.release().catch(() => {})
      wakeLock.current = null
    }
  }, [tracking])

  // Trip clock.
  useEffect(() => {
    if (!tracking) return undefined
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [tracking])

  // ── Navigation readout ────────────────────────────────────────────────────

  // GPS is only watched during a trip or a locate. Outside those the fix is a
  // last-known position, so speed and ETA would be stale and are hidden.
  const gpsLive = tracking || locating
  const nav = useMemo(() => {
    if (!activeDestination || !fix) return null
    const distance = distanceMeters(fix.coords, activeDestination.coords)
    const bearing = bearingDegrees(fix.coords, activeDestination.coords)
    const speed = gpsLive ? fix.speed : null
    let eta = null
    if (Number.isFinite(speed) && speed > 0.25) {
      const madeGood = course != null ? speed * Math.cos((course - bearing) * Math.PI / 180) : speed
      if (madeGood > 0.25) eta = distance / madeGood
    }
    return { distance, bearing, speed, eta }
  }, [activeDestination, fix, course, gpsLive])

  useEffect(() => {
    if (!tracking || !nav || !activeDestination || nav.distance > ARRIVAL_RADIUS_M || arrivedRef.current === activeTripId) return
    arrivedRef.current = activeTripId
    notify(`You’ve arrived at ${activeDestination.name}. End the trip to save it.`)
  }, [tracking, nav, activeDestination, activeTripId, notify])

  // Number and unit are split so the unit can be set smaller, like an instrument.
  const withUnit = (text) => {
    const space = text.lastIndexOf(' ')
    return space > 0 ? { value: text.slice(0, space), unit: text.slice(space + 1) } : { value: text, unit: '' }
  }
  const readout = [
    { label: 'Distance', ...(nav ? withUnit(formatDistance(nav.distance)) : { value: '—' }) },
    { label: 'Bearing', ...(nav ? { value: formatBearing(nav.bearing), unit: 'T' } : { value: '—' }) },
    { label: 'Speed', ...(nav && Number.isFinite(nav.speed) ? withUnit(formatSpeed(nav.speed)) : { value: '—' }) },
    { label: 'ETA', value: nav?.eta != null ? formatDuration(nav.eta) : '—' },
  ]
  const readoutValue = (item) => <>{item.value}{item.unit && <span className="unit"> {item.unit}</span>}</>

  const destinationTrips = useMemo(() => activeDestinationId
    ? trips.filter((trip) => trip.destinationId === activeDestinationId).sort((a, b) => b.createdAt - a.createdAt)
    : [], [trips, activeDestinationId])
  const loggedMeters = useMemo(() => destinationTrips.reduce((total, trip) => total + pathLengthMeters(trip.points), 0), [destinationTrips])

  // ── Destinations ──────────────────────────────────────────────────────────

  function frameDestination(destination) {
    const leafletMap = map.current
    if (!leafletMap) return
    if (fix && distanceMeters(fix.coords, destination.coords) > 30) {
      leafletMap.flyToBounds(L.latLngBounds([fix.coords, destination.coords]), { padding: [80, 80], maxZoom: 15, duration: 1 })
    } else {
      leafletMap.flyTo(destination.coords, Math.max(leafletMap.getZoom(), 14), { duration: 1 })
    }
  }

  // Brings a just-saved spot into view if it landed off-screen (typed coordinates).
  function revealOnChart(coords) {
    const leafletMap = map.current
    if (!leafletMap || leafletMap.getBounds().pad(-0.1).contains(coords)) return
    setFollowVessel(false)
    live.current.followVessel = false
    leafletMap.flyTo(coords, Math.max(leafletMap.getZoom(), 14), { duration: 0.9 })
  }

  function selectDestination(id) {
    const destination = destinations.find((item) => item.id === id)
    if (!destination) return
    if (tracking && id !== activeDestinationId) {
      notify('End the current trip before switching destinations.')
      return
    }
    setActiveDestinationId(id)
    setMenuOpen(false)
    setFollowVessel(false)
    live.current.followVessel = false
    frameDestination(destination)
  }

  function clearDestination() {
    if (tracking) {
      notify('End the current trip before clearing the destination.')
      return
    }
    setActiveDestinationId(null)
  }

  function deleteDestination(id) {
    const index = destinations.findIndex((item) => item.id === id)
    const destination = destinations[index]
    if (!destination) return
    if (tracking && id === activeDestinationId) {
      notify('End the current trip before deleting its destination.')
      return
    }
    const removedTrips = trips.filter((trip) => trip.destinationId === id)
    const wasActive = id === activeDestinationId
    setDestinations((list) => list.filter((item) => item.id !== id))
    setTrips((list) => list.filter((trip) => trip.destinationId !== id))
    if (wasActive) setActiveDestinationId(null)
    notify(`Deleted ${destination.name}${removedTrips.length ? ` and ${plural(removedTrips.length, 'trip')}` : ''}`, {
      action: {
        label: 'Undo',
        undo: true,
        run: () => {
          setDestinations((list) => list.some((item) => item.id === id) ? list : list.toSpliced(Math.min(index, list.length), 0, destination))
          setTrips((list) => [...list, ...removedTrips.filter((trip) => !list.some((item) => item.id === trip.id))])
          if (wasActive) setActiveDestinationId(id)
        },
      },
    })
  }

  function deleteTrip(id) {
    if (id === activeTripId) {
      notify('End the trip before deleting it.')
      return
    }
    const trip = trips.find((item) => item.id === id)
    if (!trip) return
    setTrips((list) => list.filter((item) => item.id !== id))
    notify('Trip deleted', { action: { label: 'Undo', undo: true, run: () => setTrips((list) => list.some((item) => item.id === id) ? list : [...list, trip]) } })
  }

  // ── Markers and routes ────────────────────────────────────────────────────

  function focusMarker(id) {
    const marker = markerById.get(id)
    if (!marker) return
    setSelectedMarkerId(id)
    setSelectedRouteId(null)
    setMenuOpen(false)
    setFollowVessel(false)
    live.current.followVessel = false
    map.current?.flyTo(marker.coords, Math.max(map.current.getZoom(), 15), { duration: 0.9 })
  }

  function deleteMarker(id) {
    const index = markers.findIndex((item) => item.id === id)
    const marker = markers[index]
    if (!marker) return
    const removedRoutes = markerRoutes.filter((route) => route.markerIds.includes(id))
    setMarkers((list) => list.filter((item) => item.id !== id))
    setMarkerRoutes((list) => list.filter((route) => !route.markerIds.includes(id)))
    if (routeBuilder?.markerIds.includes(id)) setRouteBuilder(null)
    if (selectedMarkerId === id) setSelectedMarkerId(null)
    if (removedRoutes.some((route) => route.id === selectedRouteId)) setSelectedRouteId(null)
    notify(`Deleted ${marker.name}${removedRoutes.length ? ` and ${plural(removedRoutes.length, 'route')}` : ''}`, {
      action: {
        label: 'Undo',
        undo: true,
        run: () => {
          setMarkers((list) => list.some((item) => item.id === id) ? list : list.toSpliced(Math.min(index, list.length), 0, marker))
          setMarkerRoutes((list) => [...list, ...removedRoutes.filter((route) => !list.some((item) => item.id === route.id))])
        },
      },
    })
  }

  function startRoute() {
    if (!selectedMarker) return
    setRouteBuilder({ markerIds: [selectedMarker.id] })
    setSelectedMarkerId(null)
    setSelectedRouteId(null)
  }

  function finishRoute() {
    const ids = routeBuilder?.markerIds || []
    const points = ids.map((id) => markerById.get(id)?.coords).filter(Boolean)
    if (points.length < 2) {
      notify('Add at least one more marker to make a route.')
      return
    }
    setMarkerRoutes((list) => [...list, { id: uid(), markerIds: ids, points, createdAt: Date.now() }])
    setRouteBuilder(null)
    notify(`Route saved · ${formatDistance(pathLengthMeters(points))}`)
  }

  function deleteRoute(id) {
    const index = markerRoutes.findIndex((item) => item.id === id)
    const route = markerRoutes[index]
    if (!route) return
    setMarkerRoutes((list) => list.filter((item) => item.id !== id))
    if (selectedRouteId === id) setSelectedRouteId(null)
    notify('Route deleted', { action: { label: 'Undo', undo: true, run: () => setMarkerRoutes((list) => list.some((item) => item.id === id) ? list : list.toSpliced(Math.min(index, list.length), 0, route)) } })
  }

  function focusRoute(id) {
    const route = markerRoutes.find((item) => item.id === id)
    if (!route) return
    setSelectedRouteId(id)
    setSelectedMarkerId(null)
    setMenuOpen(false)
    setFollowVessel(false)
    live.current.followVessel = false
    map.current?.flyToBounds(L.latLngBounds(route.points), { padding: [70, 70], maxZoom: 16, duration: 0.9 })
  }

  const routeName = (route) => {
    const names = route.markerIds.map((id) => markerById.get(id)?.name).filter(Boolean)
    return names.length ? names.join(' → ') : 'Marker route'
  }

  // ── Add / edit dialog ─────────────────────────────────────────────────────

  const mapCenter = () => {
    const center = map.current?.getCenter()
    return center ? [center.lat, center.lng] : DEFAULT_VIEW.center
  }

  function openNewPoint(kind) {
    // Markers default to where the boat is; destinations to the middle of the chart.
    const atBoat = kind === 'marker' && fix
    setDraft({
      kind, id: null, name: '', type: MARKER_TYPES[0].value, depth: '',
      coords: atBoat ? fix.coords : mapCenter(),
      source: atBoat ? (fix.manual ? 'manual-position' : 'position') : 'center',
      manualOpen: false, latText: '', lonText: '', errors: {}, awaitingFix: false,
    })
    setMenuOpen(false)
    setLayersOpen(false)
    setPicking(null)
    setPointDialogOpen(true)
  }

  function editPoint(kind, id) {
    const item = (kind === 'marker' ? markers : destinations).find((entry) => entry.id === id)
    if (!item) return
    setDraft({
      kind, id, name: item.name, type: item.type || MARKER_TYPES[0].value, depth: item.depth != null ? String(item.depth) : '',
      coords: item.coords, source: 'saved', manualOpen: false, latText: '', lonText: '', errors: {}, awaitingFix: false,
    })
    setMenuOpen(false)
    setSelectedMarkerId(null)
    setPointDialogOpen(true)
  }

  function closeDraft() {
    setPointDialogOpen(false)
    setDraft(null)
    setPicking(null)
  }

  const updateDraft = (patch) => setDraft((current) => current ? { ...current, ...patch, errors: { ...current.errors, ...Object.fromEntries(Object.keys(patch).map((key) => [key === 'latText' || key === 'lonText' ? 'coords' : key, undefined])) } } : current)

  function pickDraftOnChart() {
    setPointDialogOpen(false)
    setPicking('draft')
    setLayersOpen(false)
  }

  function useBoatPositionForDraft() {
    if (fix) {
      setDraft((current) => ({ ...current, coords: fix.coords, source: fix.manual ? 'manual-position' : 'position', manualOpen: false, errors: { ...current.errors, coords: undefined } }))
      return
    }
    setDraft((current) => ({ ...current, awaitingFix: true }))
    locate()
  }

  useEffect(() => {
    if (!fix) return
    setDraft((current) => current?.awaitingFix ? { ...current, coords: fix.coords, source: fix.manual ? 'manual-position' : 'position', awaitingFix: false, manualOpen: false } : current)
  }, [fix])
  useEffect(() => {
    if (!locating) setDraft((current) => current?.awaitingFix ? { ...current, awaitingFix: false } : current)
  }, [locating])

  function toggleDraftManual() {
    setDraft((current) => {
      if (current.manualOpen) return { ...current, manualOpen: false, errors: { ...current.errors, coords: undefined } }
      const [lat, lon] = current.coords || []
      return { ...current, manualOpen: true, latText: Number.isFinite(lat) ? lat.toFixed(6) : '', lonText: Number.isFinite(lon) ? lon.toFixed(6) : '' }
    })
  }

  // A "lat, lon" pair in Latitude is split on paste or when leaving the field.
  // Splitting while typing would fire too early ("27 36.2 N, 8" already reads as a pair).
  function updateDraftCoordText(axis, text, { allowPair = false } = {}) {
    setDraft((current) => {
      if (!current) return current
      const pair = axis === 'lat' && allowPair ? parseCoordinatePair(text) : null
      if (pair) return { ...current, latText: pair[0].toFixed(6), lonText: pair[1].toFixed(6), coords: pair, source: 'manual', errors: { ...current.errors, coords: undefined } }
      const next = { ...current, [axis === 'lat' ? 'latText' : 'lonText']: text, errors: { ...current.errors, coords: undefined } }
      const lat = parseCoordinate(next.latText, 'lat')
      const lon = parseCoordinate(next.lonText, 'lon')
      if (Number.isFinite(lat) && Number.isFinite(lon)) Object.assign(next, { coords: [lat, lon], source: 'manual' })
      return next
    })
  }

  function saveDraft(event) {
    event.preventDefault()
    if (!draft) return
    const errors = {}
    const name = draft.name.replace(/\s+/g, ' ').trim()
    if (!name) errors.name = draft.kind === 'destination' ? 'Give this destination a name.' : 'Give this marker a name.'
    let coords = draft.coords
    if (draft.manualOpen) {
      const pair = parseCoordinatePair(draft.latText)
      const lat = pair ? pair[0] : parseCoordinate(draft.latText, 'lat')
      const lon = pair ? pair[1] : parseCoordinate(draft.lonText, 'lon')
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) errors.coords = 'Check the coordinates. Latitude runs 0–90° N or S, longitude 0–180° E or W.'
      else coords = [lat, lon]
    }
    if (!errors.coords && !isValidCoords(coords)) errors.coords = 'Choose a location: pick it on the chart or enter coordinates.'
    let depth = null
    if (draft.kind === 'marker' && String(draft.depth).trim() !== '') {
      depth = Number(String(draft.depth).replace(',', '.'))
      if (!Number.isFinite(depth) || depth <= 0) errors.depth = 'Enter the depth in feet, or leave it blank.'
    }
    if (Object.keys(errors).length) {
      setDraft((current) => ({ ...current, errors }))
      requestAnimationFrame(() => document.querySelector('.point-dialog [aria-invalid="true"]')?.focus())
      return
    }
    coords = roundCoords(coords)

    if (draft.kind === 'destination') {
      if (draft.id) {
        setDestinations((list) => list.map((item) => item.id === draft.id ? { ...item, name, coords } : item))
        revealOnChart(coords)
        notify(`${name} updated`)
      } else {
        const destination = { id: uid(), name, coords }
        setDestinations((list) => [...list, destination])
        if (tracking) {
          notify(`${name} saved. Switch to it after this trip.`)
        } else {
          setActiveDestinationId(destination.id)
          setFollowVessel(false)
          live.current.followVessel = false
          frameDestination(destination)
          notify(`Heading to ${name}`)
        }
      }
    } else if (draft.id) {
      setMarkers((list) => list.map((item) => item.id === draft.id ? { ...item, name, type: draft.type, depth, coords } : item))
      setMarkerRoutes((list) => list.map((route) => route.markerIds.includes(draft.id)
        ? { ...route, points: route.markerIds.map((id) => id === draft.id ? coords : markerById.get(id)?.coords).filter(Boolean) }
        : route))
      revealOnChart(coords)
      notify(`${name} updated`)
    } else {
      setMarkers((list) => [...list, { id: uid(), name, type: draft.type, coords, depth }])
      revealOnChart(coords)
      notify(`${name} saved`)
    }
    keepStorage()
    setPointDialogOpen(false)
    setDraft(null)
  }

  function deleteFromDraft() {
    if (!draft?.id) return
    const { kind, id } = draft
    setPointDialogOpen(false)
    setDraft(null)
    if (kind === 'destination') deleteDestination(id)
    else deleteMarker(id)
  }

  // ── Picking on the chart ──────────────────────────────────────────────────

  function startManualPosition() {
    setMenuOpen(false)
    setLayersOpen(false)
    setPicking('position')
  }

  function cancelPicking() {
    const wasDraft = picking === 'draft'
    setPicking(null)
    if (wasDraft && draft) setPointDialogOpen(true)
  }

  // ── Panels ────────────────────────────────────────────────────────────────

  function showSection(id) {
    setOpenSection(id)
    if (isMobile) {
      setMenuOpen(true)
    } else {
      requestAnimationFrame(() => document.getElementById(`side-${id}-heading`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }))
    }
  }

  useEffect(() => { if (!isMobile) setMenuOpen(false) }, [isMobile])

  function toggleFollowHeading() {
    const next = !followHeading
    setFollowHeading(next)
    if (!next) notify('North-up chart')
    else notify(tracking || course != null ? 'Chart turns with your course' : 'Chart will turn with your course once you’re underway')
  }

  function changeMapStyle(style) {
    setMapStyle(style)
  }

  // Close the layers panel on outside press or Escape.
  useEffect(() => {
    if (!layersOpen) return undefined
    const onPointerDown = (event) => {
      if (layersRef.current?.contains(event.target)) return
      setLayersOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [layersOpen])

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return
      if (layersOpen) setLayersOpen(false)
      else if (picking) live.current.cancelPicking?.()
      else if (routeBuilder) setRouteBuilder(null)
      else if (depthPanelOpen) setDepthPanelOpen(false)
      else if (selectedMarkerId || selectedRouteId) { setSelectedMarkerId(null); setSelectedRouteId(null) }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [layersOpen, picking, routeBuilder, depthPanelOpen, selectedMarkerId, selectedRouteId])

  // ── Sharing, backup, import ───────────────────────────────────────────────

  const hasAnyData = markers.length + destinations.length + trips.length + markerRoutes.length > 0

  // ── Sending points ────────────────────────────────────────────────────────
  // A link holds the points themselves and opens the hosted Helm, which offers
  // to add them. Phones hand it to the share sheet (Messages, WhatsApp, mail).
  // Computers copy it instead: a desktop share sheet often has nowhere useful
  // to send it, and pasting into a text or email always works.

  async function sendPoints(data) {
    const counts = countNavigation(data)
    if (!counts.markers && !counts.destinations && !counts.trips && !counts.routes) {
      notify('Add a marker or destination first. There’s nothing to send yet.')
      return
    }
    setSharing(true)
    try {
      const link = await buildShareLink(data)
      const summary = describeCounts(countNavigation(link.data))
      const notes = [
        link.leftOutTrips ? `${plural(link.leftOutTrips, 'older trip')} left out to keep the link short.` : null,
        link.url.length > SHARE_LINK_LIMIT ? 'It’s a long link. If it won’t open, send a backup file instead.' : null,
      ].filter(Boolean).join(' ')
      if (navigator.share && touch) {
        try {
          await navigator.share({ title: 'Helm', text: `Open this to add ${summary} to your Helm chart.`, url: link.url })
          notify(`Shared ${summary}.${notes ? ` ${notes}` : ''}`)
          return
        } catch (error) {
          if (error?.name === 'AbortError') return
        }
      }
      try {
        await navigator.clipboard.writeText(link.url)
        notify(`Link copied with ${summary}. Paste it into a text or email.${notes ? ` ${notes}` : ''}`, { duration: notes ? 10000 : 6000 })
      } catch {
        // No clipboard access (some browsers after a pause, older webviews): show the link to copy by hand.
        setShareLink({ url: link.url, summary, notes })
      }
    } catch (error) {
      notify(error?.message || 'The link couldn’t be made. Try again.', { tone: 'error' })
    } finally {
      setSharing(false)
    }
  }

  const sendEverything = () => sendPoints({ markers, destinations, trips, markerRoutes })
  const sendMarker = (marker) => sendPoints({ markers: [marker], destinations: [], trips: [], markerRoutes: [] })
  const sendRoute = (route) => sendPoints({
    markers: route.markerIds.map((id) => markerById.get(id)).filter(Boolean),
    destinations: [],
    trips: [],
    markerRoutes: [route],
  })

  async function copyShareUrl() {
    try {
      await navigator.clipboard.writeText(shareLink.url)
      setShareLink(null)
      notify('Link copied. Paste it into a text or email.')
    } catch {
      document.querySelector('.share-text')?.select()
      notify('Copying is blocked here. The link is selected, so copy it with your keyboard or a long press.', { tone: 'error' })
    }
  }

  async function shareFromDialog() {
    try {
      await navigator.share({ title: 'Helm', text: `Open this to add ${shareLink.summary} to your Helm chart.`, url: shareLink.url })
      setShareLink(null)
    } catch (error) {
      if (error?.name !== 'AbortError') notify('Sharing isn’t available here. Copy the link instead.', { tone: 'error' })
    }
  }

  async function exportBackup() {
    if (!hasAnyData) {
      notify('Nothing to back up yet.')
      return
    }
    try {
      await downloadBackup({ markers, destinations, trips, markerRoutes })
      const time = Date.now()
      setLastBackupAt(time)
      writeStored('lastBackupAt', time)
      notify('Backup saved to your downloads.')
    } catch {
      notify('The backup couldn’t be created. Try again.', { tone: 'error' })
    }
  }

  async function importBackupFile(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      offerImport('file', await readBackup(file))
    } catch (error) {
      notify(error.message || 'That backup couldn’t be read.', { tone: 'error' })
    }
  }

  function offerImport(source, data) {
    const counts = countNavigation(data)
    if (!counts.markers && !counts.destinations && !counts.trips && !counts.routes) {
      notify(source === 'link' ? 'That share link is empty.' : 'That backup is empty.')
      return
    }
    if (!hasAnyData) {
      applyImport({ source, data, counts }, 'replace')
      return
    }
    setMenuOpen(false)
    setPendingImport({ source, data, counts })
  }

  function applyImport(request, mode) {
    if (tracking && mode === 'replace') {
      notify('End your trip before replacing your data.')
      return
    }
    const current = { markers, destinations, trips, markerRoutes }
    const next = mode === 'replace' ? request.data : mergeNavigation(current, request.data)
    setMarkers(next.markers)
    setDestinations(next.destinations)
    setTrips(next.trips)
    setMarkerRoutes(next.markerRoutes)
    if (mode === 'replace') {
      setActiveDestinationId(null)
      setSelectedMarkerId(null)
      setSelectedRouteId(null)
      setRouteBuilder(null)
    }
    setPendingImport(null)
    keepStorage()
    const added = mode === 'replace' ? request.counts : {
      markers: next.markers.length - markers.length,
      destinations: next.destinations.length - destinations.length,
      trips: next.trips.length - trips.length,
      routes: next.markerRoutes.length - markerRoutes.length,
    }
    const addedTotal = added.markers + added.destinations + added.trips + added.routes
    notify(addedTotal ? `${mode === 'replace' ? 'Loaded' : 'Added'} ${describeCounts(added)}` : 'Everything in it was already on this device.')
    const points = [...request.data.markers.map((item) => item.coords), ...request.data.destinations.map((item) => item.coords)]
    if (points.length && map.current) {
      setFollowVessel(false)
      live.current.followVessel = false
      map.current.flyToBounds(L.latLngBounds(points), { padding: [60, 60], maxZoom: 15, duration: 1 })
    }
  }

  // Shared links: ask before touching saved data, then clear the hash so a
  // reload doesn't import the same link again.
  useEffect(() => {
    let cancelled = false
    const load = () => {
      if (!hasShareHash()) return
      readShareHash().then(
        (data) => {
          if (cancelled) return
          clearShareHash()
          if (!data) {
            notify('This link is incomplete. It may have been cut off when it was sent, so ask for it again.', { tone: 'error' })
            return
          }
          live.current.offerImport?.('link', data)
        },
        // Couldn't load the unzip code (offline). Keep the link so a reload can retry.
        (error) => {
          if (!cancelled) notify(error.message, { tone: 'error' })
        },
      )
    }
    load()
    // Warm up the ZIP code once the chart is showing, so backups work offline later.
    const warmUp = window.requestIdleCallback
      ? window.requestIdleCallback(preloadZipSupport, { timeout: 4000 })
      : window.setTimeout(preloadZipSupport, 2500)
    window.addEventListener('hashchange', load)
    return () => {
      cancelled = true
      if (window.cancelIdleCallback) window.cancelIdleCallback(warmUp)
      else window.clearTimeout(warmUp)
      window.removeEventListener('hashchange', load)
    }
  }, [notify])

  // ── Leaflet → React handlers (always the latest closures) ─────────────────

  useLayoutEffect(() => {
    Object.assign(live.current, {
      tracking,
      activeTripId,
      followVessel,
      applyPosition,
      offerImport,
      resumeTrip,
      cancelPicking,
      onUserPan: () => {
        if (!live.current.followVessel) return
        live.current.followVessel = false
        setFollowVessel(false)
      },
      onMapClick: (coords) => {
        if (picking === 'position') {
          setPicking(null)
          applyPosition({ coords: { latitude: coords[0], longitude: coords[1], accuracy: 0 }, timestamp: Date.now() }, { manual: true, recenter: 'none' })
          notify('Boat position set by hand')
          return
        }
        if (picking === 'draft') {
          setDraft((current) => current ? { ...current, coords, source: 'chart', manualOpen: false, errors: { ...current.errors, coords: undefined } } : current)
          setPicking(null)
          setPointDialogOpen(true)
          return
        }
        if (routeBuilder) return
        setSelectedMarkerId(null)
        setSelectedRouteId(null)
        setLayersOpen(false)
      },
      onMarkerClick: (id) => {
        if (picking) return
        if (routeBuilder) {
          if (routeBuilder.markerIds.at(-1) === id) return
          setRouteBuilder({ markerIds: [...routeBuilder.markerIds, id] })
          return
        }
        setSelectedMarkerId(id)
        setSelectedRouteId(null)
        setDepthPanelOpen(false)
      },
      onDestinationClick: (id) => {
        if (picking || routeBuilder) return
        if (id === activeDestinationId) frameDestination(destinations.find((item) => item.id === id))
        else selectDestination(id)
      },
      onRouteClick: (id) => {
        if (picking || routeBuilder) return
        setSelectedRouteId(id)
        setSelectedMarkerId(null)
      },
    })
  })

  // ── Render helpers ────────────────────────────────────────────────────────

  const gpsLabel = fix
    ? fix.manual
      ? 'Position set by hand'
      : gpsLive ? `GPS ±${Math.round(fix.accuracy ?? 0)} m` : `Last fix at ${timeOfDayFormat.format(fix.time)}`
    : locating ? 'Finding your position…' : 'No position yet'
  const filteredMarkers = markerFilter.trim()
    ? markers.filter((marker) => `${marker.name} ${marker.type}`.toLowerCase().includes(markerFilter.trim().toLowerCase()))
    : markers
  const depthPoints = markers.filter((marker) => marker.depth > 0).sort((a, b) => a.depth - b.depth)
  const maxDepth = Math.max(1, ...depthPoints.map((marker) => marker.depth))

  const tripButton = (className = '') => (
    <button
      type="button"
      className={`btn btn-primary ${tracking ? 'is-recording' : ''} ${className}`}
      onClick={tracking ? stopTrip : startTrip}
      disabled={acquiring}
    >
      <Icon name={acquiring ? 'loader' : tracking ? 'stop' : activeDestination ? 'play' : 'flag'} size={18} className={acquiring ? 'spin' : ''} />
      <span>{acquiring ? 'Getting GPS fix…' : tracking ? 'End trip' : activeDestination ? 'Start trip' : 'Choose destination'}</span>
    </button>
  )

  const renderPanel = (variant) => {
    const sheet = variant === 'sheet'
    const sectionProps = (id) => ({
      id: `${variant}-${id}`,
      collapsible: sheet,
      open: sheet ? openSection === id : true,
      onToggle: () => setOpenSection((current) => current === id ? null : id),
    })

    return (
      <div className="panel">
        <header className="panel-header">
          <div className="brand">
            <span className="brand-mark"><Icon name="helm" size={22} /></span>
            <div>
              {sheet ? <p className="brand-name" id="sheet-title">HELM</p> : <h1 className="brand-name">HELM</h1>}
              <span className="brand-tagline">Marine navigation</span>
            </div>
          </div>
          {sheet && <button type="button" className="icon-btn" aria-label="Close menu" onClick={() => setMenuOpen(false)}><Icon name="x" /></button>}
        </header>

        <section className="voyage" aria-labelledby={`${variant}-voyage-title`}>
          <div className="voyage-head">
            <span className={`voyage-icon${activeDestination ? '' : ' is-empty'}`}><Icon name="flag" size={20} /></span>
            <div className="voyage-text">
              <h2 className="voyage-title" id={`${variant}-voyage-title`}>{activeDestination ? activeDestination.name : 'No destination set'}</h2>
              <p className="voyage-sub">
                {tracking && activeTrip ? (
                  <><span className="rec-dot" aria-hidden="true" />Recording · <span className="num">{formatClock(now - activeTrip.createdAt)}</span> · <span className="num">{formatDistance(pathLengthMeters(activeTrip.points))}</span></>
                ) : activeDestination ? (
                  destinationTrips.length ? `${plural(destinationTrips.length, 'trip')} · ${formatDistance(loggedMeters)} logged` : 'No trips recorded yet'
                ) : 'Choose where you’re headed to see distance, bearing and ETA.'}
              </p>
            </div>
            {activeDestination && !tracking && (
              <button type="button" className="icon-btn sm" aria-label={`Stop navigating to ${activeDestination.name}`} title="Clear destination" onClick={clearDestination}><Icon name="x" size={18} /></button>
            )}
          </div>

          {/* Empty readings say nothing until there's a position, so show the way to get one instead. */}
          {activeDestination && fix && (
            <dl className="readout">
              {readout.map((item) => (
                <div key={item.label}>
                  <dt>{item.label}</dt>
                  <dd className="num">{readoutValue(item)}</dd>
                </div>
              ))}
            </dl>
          )}
          {activeDestination && !fix && (
            <p className="voyage-hint">
              <button type="button" className="link-btn" onClick={locate} disabled={locating}>{locating ? 'Finding your position…' : 'Find your position'}</button> to see distance, bearing and ETA.
            </p>
          )}

          {tripButton('btn-lg btn-block')}

          {destinationTrips.length > 0 && (
            <div className="trip-list">
              <h3 className="subhead">Recorded trips</h3>
              <ul className="item-list compact">
                {(showAllTrips ? destinationTrips : destinationTrips.slice(0, RECENT_TRIPS_SHOWN)).map((trip) => {
                  const live = trip.id === activeTripId
                  return (
                    <li key={trip.id} className="trip-row">
                      <span className="trip-date">{tripDateFormat.format(trip.createdAt)}</span>
                      <span className="trip-meta num">{formatDistance(pathLengthMeters(trip.points))}{trip.id !== activeTripId && (trip.endedAt ?? trip.updatedAt) ? ` · ${formatDuration(((trip.endedAt ?? trip.updatedAt) - trip.createdAt) / 1000)}` : ''}</span>
                      {live ? <span className="trip-live">Recording</span> : (
                        <button type="button" className="icon-btn sm danger" aria-label={`Delete trip from ${tripDateFormat.format(trip.createdAt)}`} onClick={() => deleteTrip(trip.id)}><Icon name="trash" size={17} /></button>
                      )}
                    </li>
                  )
                })}
              </ul>
              {destinationTrips.length > RECENT_TRIPS_SHOWN && (
                <button type="button" className="btn btn-quiet btn-sm trips-toggle" aria-expanded={showAllTrips} onClick={() => setShowAllTrips((all) => !all)}>
                  {showAllTrips ? 'Show recent trips only' : `Show all ${destinationTrips.length} trips`}
                </button>
              )}
            </div>
          )}
        </section>

        {/* With no destinations yet, the Choose destination button above is the way in. */}
        {destinations.length > 0 && (
          <PanelSection
            {...sectionProps('destinations')}
            title="Destinations"
            count={destinations.length}
            onAdd={() => openNewPoint('destination')}
            addLabel="destination"
          >
            <ul className="item-list">
              {destinations.map((destination) => {
                const active = destination.id === activeDestinationId
                const away = fix ? formatDistance(distanceMeters(fix.coords, destination.coords)) : null
                const tripCount = trips.filter((trip) => trip.destinationId === destination.id).length
                return (
                  <li key={destination.id} className={`item${active ? ' is-active' : ''}`}>
                    <button type="button" className="item-main" aria-current={active ? 'true' : undefined} onClick={() => selectDestination(destination.id)}>
                      <span className="type-badge type-destination"><Icon name="flag" size={17} strokeWidth={2} /></span>
                      <span className="item-text">
                        <span className="item-title">{destination.name}</span>
                        <span className="item-meta">{[active ? 'Heading here' : null, away, plural(tripCount, 'trip')].filter(Boolean).join(' · ')}</span>
                      </span>
                    </button>
                    <div className="item-actions">
                      <button type="button" className="icon-btn sm" aria-label={`Edit or delete ${destination.name}`} title="Edit" onClick={() => editPoint('destination', destination.id)}><Icon name="edit" size={17} /></button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </PanelSection>
        )}

        <PanelSection
          {...sectionProps('markers')}
          title="Markers"
          count={markers.length}
          onAdd={() => openNewPoint('marker')}
          addLabel="marker"
        >
          {markers.length > 6 && (
            <label className="search-field">
              <Icon name="search" size={17} />
              <span className="sr-only">Filter markers</span>
              <input type="search" value={markerFilter} onChange={(event) => setMarkerFilter(event.target.value)} placeholder="Filter by name or type" />
            </label>
          )}
          {markers.length ? (
            filteredMarkers.length ? (
              <ul className="item-list">
                {filteredMarkers.map((marker) => {
                  const away = fix ? formatDistance(distanceMeters(fix.coords, marker.coords)) : null
                  return (
                    <li key={marker.id} className={`item${marker.id === selectedMarkerId ? ' is-active' : ''}`}>
                      <button type="button" className="item-main" onClick={() => focusMarker(marker.id)}>
                        <TypeBadge type={marker.type} />
                        <span className="item-text">
                          <span className="item-title">{marker.name}</span>
                          <span className="item-meta">{[marker.type, marker.depth ? `${marker.depth} ft` : null, away].filter(Boolean).join(' · ')}</span>
                        </span>
                      </button>
                      <div className="item-actions">
                        <button type="button" className="icon-btn sm" aria-label={`Edit or delete ${marker.name}`} title="Edit" onClick={() => editPoint('marker', marker.id)}><Icon name="edit" size={17} /></button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : <p className="empty">No markers match “{markerFilter.trim()}”.</p>
          ) : (
            <div className="empty">
              <p>Save fishing spots, pots, hazards and anchorages.</p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => openNewPoint('marker')}><Icon name="pin" size={16} />Add marker</button>
            </div>
          )}
          {depthPoints.length > 0 && (
            <button type="button" className={`btn btn-secondary btn-sm section-extra${depthPanelOpen ? ' is-on' : ''}`} aria-pressed={depthPanelOpen} onClick={() => { setDepthPanelOpen((open) => !open); setMenuOpen(false) }}>
              <Icon name="depth" size={16} />Depth report
            </button>
          )}
        </PanelSection>

        {markerRoutes.length > 0 && (
          <PanelSection {...sectionProps('routes')} title="Marker routes" count={markerRoutes.length}>
            <ul className="item-list">
              {markerRoutes.map((route) => (
                <li key={route.id} className={`item${route.id === selectedRouteId ? ' is-active' : ''}`}>
                  <button type="button" className="item-main" onClick={() => focusRoute(route.id)}>
                    <span className="type-badge type-route"><Icon name="route" size={17} strokeWidth={2} /></span>
                    <span className="item-text">
                      <span className="item-title">{routeName(route)}</span>
                      <span className="item-meta">{plural(route.markerIds.length, 'stop')} · {formatDistance(pathLengthMeters(route.points))}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </PanelSection>
        )}

        <PanelSection {...sectionProps('data')} title="Share & backup">
          <button type="button" className="btn btn-secondary btn-block" onClick={sendEverything} disabled={sharing}>
            <Icon name={sharing ? 'loader' : 'share'} size={17} className={sharing ? 'spin' : ''} />Send your points
          </button>
          <div className="backup-actions">
            <button type="button" className="btn btn-quiet btn-sm" onClick={exportBackup}><Icon name="download" size={16} />Save backup</button>
            <button type="button" className="btn btn-quiet btn-sm" onClick={() => fileInput.current?.click()}><Icon name="upload" size={16} />Open backup</button>
          </div>
          <p className="fine storage-note">
            Saved on this device only. {lastBackupAt ? `Last backup ${dayFormat.format(lastBackupAt)}.` : 'No backup yet.'}
          </p>
        </PanelSection>

        <footer className="panel-footer">
          <span className={`gps-dot${fix ? (fix.manual ? ' is-manual' : gpsLive ? ' is-live' : ' is-stale') : ''}`} aria-hidden="true" />
          <div className="gps-text">
            <strong>{gpsLabel}</strong>
            {fix ? (
              <span className="num">{formatLatLon(fix.coords)}</span>
            ) : (
              <span className="gps-hint">{navigator.geolocation ? 'Use the locate button to find your boat' : 'GPS isn’t available in this browser'}</span>
            )}
          </div>
          <button type="button" className="btn btn-quiet btn-sm" onClick={startManualPosition} title="Place your boat on the chart by hand">
            <Icon name="move" size={16} />Set
          </button>
        </footer>
      </div>
    )
  }

  const styleMeta = CHART_STYLES.find((item) => item.id === mapStyle)
  const draftTitle = draft
    ? draft.kind === 'destination' ? (draft.id ? 'Edit destination' : 'Where are you going?') : (draft.id ? 'Edit this spot' : 'Mark this water')
    : ''
  const draftSourceLabel = draft ? {
    position: `Your position${fix?.accuracy ? ` · ±${Math.round(fix.accuracy)} m` : ''}`,
    'manual-position': 'Your position (set by hand)',
    center: 'Middle of the chart. Pick on chart to place it exactly.',
    chart: 'Picked on the chart',
    manual: 'From the coordinates you entered',
    saved: 'Saved location',
  }[draft.source] : ''

  // Everything outside an open modal dialog is inert, so a toast behind one
  // (an Undo after deleting from the phone sheet) couldn't be reached. The toast
  // renders inside whichever surface is on top instead.
  const toastHost = shareLink ? 'share'
    : pendingImport ? 'import'
      : pointDialogOpen && draft ? 'point'
        : menuOpen && isMobile ? 'sheet'
          : 'chart'
  const toastRegion = (host) => (
    <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">
      {toast && toastHost === host && (
        <div key={toast.id} className={`toast tone-${toast.tone}`}>
          <span className="toast-message">{toast.message}</span>
          {toast.action && (
            <button type="button" className="toast-action" onClick={() => { toast.action.run(); dismissToast() }}>
              <Icon name={toast.action.icon || 'undo'} size={16} />{toast.action.label}
            </button>
          )}
          <button type="button" className="toast-close" aria-label="Dismiss" onClick={dismissToast}><Icon name="x" size={16} /></button>
        </div>
      )}
    </div>
  )

  return (
    <main className="app-shell">
      {!isMobile && <aside className="sidebar" aria-label="Navigation panel">{renderPanel('side')}</aside>}

      <section className={`map-area${picking ? ' is-picking' : ''}`} ref={mapAreaRef} aria-label="Chart">
        {/* Leaflet owns this element's classes, so React must never change its className. */}
        <div ref={mapNode} className="map" style={mapRotation ? { transform: `rotate(${-mapRotation}deg)` } : undefined} />
        <div ref={attributionSlot} className="attribution-slot" />

        <div className="hud-top">
          {activeDestination && (
            <div className="hud-card nav-hud">
              <div className="nav-hud-dest">
                <Icon name="flag" size={16} />
                <span className="nav-hud-name">{activeDestination.name}</span>
                {tracking && activeTrip && <span className="nav-hud-rec"><span className="rec-dot" aria-hidden="true" /><span className="num">{formatClock(now - activeTrip.createdAt)}</span></span>}
              </div>
              {fix ? (
                <dl className="nav-hud-values">
                  {readout.map((item) => (
                    <div key={item.label}><dt>{item.label}</dt><dd className="num">{readoutValue(item)}</dd></div>
                  ))}
                </dl>
              ) : (
                <button type="button" className="link-btn nav-hud-locate" onClick={locate} disabled={locating}>
                  {locating ? 'Finding your position…' : 'Find your position for distance and ETA'}
                </button>
              )}
            </div>
          )}
          {picking && (
            <div className="mode-bar" role="status">
              <Icon name="crosshair" size={18} />
              <span className="mode-text">
                {picking === 'position'
                  ? `${tapWord} the chart where your boat is`
                  : `${tapWord} the chart to place ${draft?.name.trim() ? `“${draft.name.trim()}”` : draft?.kind === 'destination' ? 'the destination' : 'the marker'}`}
              </span>
              <button type="button" className="btn btn-quiet btn-sm" onClick={cancelPicking}>Cancel</button>
            </div>
          )}
          {routeBuilder && (
            <div className="mode-bar is-route" role="status">
              <Icon name="route" size={18} />
              <span className="mode-text">
                {routeBuilder.markerIds.length < 2 ? `${tapWord} the next marker on the chart` : `${plural(routeBuilder.markerIds.length, 'stop')} · ${formatDistance(pathLengthMeters(routeBuilder.markerIds.map((id) => markerById.get(id)?.coords).filter(Boolean)))}`}
              </span>
              <button type="button" className="icon-btn sm" aria-label="Remove the last stop" title="Remove the last stop" disabled={routeBuilder.markerIds.length < 2} onClick={() => setRouteBuilder({ markerIds: routeBuilder.markerIds.slice(0, -1) })}><Icon name="undo" size={17} /></button>
              <button type="button" className="btn btn-primary btn-sm" disabled={routeBuilder.markerIds.length < 2} onClick={finishRoute}>Save route</button>
              <button type="button" className="icon-btn sm" aria-label="Cancel route" onClick={() => setRouteBuilder(null)}><Icon name="x" size={17} /></button>
            </div>
          )}
        </div>

        <div className="map-controls">
          <div className="control-group layers-anchor" ref={layersRef}>
            <button type="button" className="map-btn" aria-label="Chart style and key" aria-expanded={layersOpen} aria-controls="layers-panel" title="Chart style" onClick={() => setLayersOpen((open) => !open)}>
              <Icon name="layers" />
            </button>
            {layersOpen && (
              <div className="layers-panel" id="layers-panel" role="dialog" aria-label="Chart style and key">
                <div className="layers-head">
                  <h2>Chart</h2>
                  <button type="button" className="icon-btn sm" aria-label="Close chart settings" onClick={() => setLayersOpen(false)}><Icon name="x" size={17} /></button>
                </div>
                <Segmented name="chart-style" label="Chart style" value={mapStyle} onChange={changeMapStyle} options={CHART_STYLES.map((item) => ({ value: item.id, label: item.label }))} />
                <p className="layers-desc">{styleMeta?.description}</p>
                {mapStyle !== 'satellite' && (
                  <div className="layers-row">
                    <span className="layers-label">Soundings</span>
                    <Segmented name="depth-units" label="Sounding units" size="sm" value={depthUnits} onChange={setDepthUnits} options={[{ value: 'meters', label: 'Meters' }, { value: 'feet', label: 'Feet' }]} />
                  </div>
                )}
                <div className="legend">
                  <h3 className="subhead">Key</h3>
                  <ul className="legend-list">
                    <li><svg className="key-vessel" width="16" height="16" viewBox="0 0 28 28" aria-hidden="true"><polygon points="14,2 23,26 14,20 5,26" fill="#e7fffb" stroke="#001a17" strokeWidth="1.5" /></svg>Your boat</li>
                    <li><i className="key-line key-trip" />Recorded trip</li>
                    <li><i className="key-line key-course" />Course to destination</li>
                    <li><i className="key-line key-route" />Marker route</li>
                    {mapStyle !== 'satellite' && <li><span className="key-sounding num">14</span>Charted depth, in {depthUnits}</li>}
                  </ul>
                </div>
              </div>
            )}
          </div>
          <div className="control-group">
            <button type="button" className={`map-btn${followHeading ? ' is-on' : ''}`} aria-pressed={followHeading} aria-label={followHeading ? 'Turn chart north-up' : 'Turn chart with your course'} title={followHeading ? `Course-up${course != null ? ` · COG ${formatBearing(course)}` : ''}` : 'North-up'} onClick={toggleFollowHeading}>
              <Icon name="compass" style={{ transform: `rotate(${-mapRotation}deg)`, transition: 'transform 240ms' }} />
            </button>
            <button type="button" className={`map-btn${fix && followVessel ? ' is-on' : ''}`} aria-label={fix ? 'Center on your boat' : 'Find your position'} title={fix ? 'Center on your boat' : 'Find your position'} onClick={locate}>
              <Icon name={locating && !fix ? 'loader' : 'locate'} className={locating && !fix ? 'spin' : ''} />
            </button>
          </div>
          <div className="control-group">
            <button type="button" className="map-btn" aria-label="Zoom in" onClick={() => map.current?.zoomIn()}><Icon name="plus" /></button>
            <button type="button" className="map-btn" aria-label="Zoom out" onClick={() => map.current?.zoomOut()}><Icon name="minus" /></button>
          </div>
        </div>

        <div className="hud-bottom">
          {selectedMarker && !routeBuilder && (
            <section className="hud-card context-card" aria-labelledby="selected-marker-title">
              <div className="cc-head">
                <TypeBadge type={selectedMarker.type} size={36} />
                <div className="cc-title">
                  <h2 id="selected-marker-title">{selectedMarker.name}</h2>
                  <p>{[selectedMarker.type, selectedMarker.depth ? `${selectedMarker.depth} ft` : null].filter(Boolean).join(' · ')}</p>
                </div>
                <button type="button" className="icon-btn sm" aria-label="Close marker details" onClick={() => setSelectedMarkerId(null)}><Icon name="x" size={18} /></button>
              </div>
              <p className="cc-meta num">
                {formatLatLon(selectedMarker.coords)}
                {fix && <><br />{formatDistance(distanceMeters(fix.coords, selectedMarker.coords))} away · bearing {formatBearing(bearingDegrees(fix.coords, selectedMarker.coords))}T</>}
              </p>
              <div className="cc-actions">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => sendMarker(selectedMarker)} disabled={sharing}><Icon name={sharing ? 'loader' : 'share'} size={16} className={sharing ? 'spin' : ''} />Send</button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={startRoute}><Icon name="route" size={16} />Create route</button>
                <button type="button" className="btn btn-quiet btn-sm" onClick={() => editPoint('marker', selectedMarker.id)}><Icon name="edit" size={16} />Edit</button>
              </div>
            </section>
          )}
          {selectedRoute && !routeBuilder && (
            <section className="hud-card context-card" aria-labelledby="selected-route-title">
              <div className="cc-head">
                <span className="type-badge type-route" style={{ width: 36, height: 36 }}><Icon name="route" size={19} strokeWidth={2} /></span>
                <div className="cc-title">
                  <h2 id="selected-route-title">{routeName(selectedRoute)}</h2>
                  <p>{plural(selectedRoute.markerIds.length, 'stop')} · {formatDistance(pathLengthMeters(selectedRoute.points))}</p>
                </div>
                <button type="button" className="icon-btn sm" aria-label="Close route details" onClick={() => setSelectedRouteId(null)}><Icon name="x" size={18} /></button>
              </div>
              <div className="cc-actions">
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => sendRoute(selectedRoute)} disabled={sharing}><Icon name={sharing ? 'loader' : 'share'} size={16} className={sharing ? 'spin' : ''} />Send route</button>
                <button type="button" className="btn btn-danger-quiet btn-sm" onClick={() => deleteRoute(selectedRoute.id)}><Icon name="trash" size={16} />Delete route</button>
              </div>
            </section>
          )}
          {depthPanelOpen && (
            <section className="hud-card depth-panel" aria-labelledby="depth-title">
              <div className="cc-head">
                <span className="type-badge type-depth" style={{ width: 36, height: 36 }}><Icon name="depth" size={19} strokeWidth={2} /></span>
                <div className="cc-title">
                  <h2 id="depth-title">Depth report</h2>
                  <p>{depthPoints.length ? `${plural(depthPoints.length, 'marker')}, shallowest first` : 'No depths recorded yet'}</p>
                </div>
                <button type="button" className="icon-btn sm" aria-label="Close depth report" onClick={() => setDepthPanelOpen(false)}><Icon name="x" size={18} /></button>
              </div>
              {depthPoints.length ? (
                <ul className="depth-bars">
                  {depthPoints.map((point) => (
                    <li key={point.id}>
                      <button type="button" className="depth-row" onClick={() => focusMarker(point.id)}>
                        <span className="depth-name">{point.name}</span>
                        <span className="depth-track" aria-hidden="true"><i style={{ width: `${Math.max(6, point.depth / maxDepth * 100)}%` }} /></span>
                        <span className="depth-value num">{point.depth} ft</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="empty">Add a depth when you save or edit a marker to build this report.</p>}
              <p className="fine">Depths are the ones you entered for each marker, not charted soundings.</p>
            </section>
          )}
          {toastRegion('chart')}
        </div>
      </section>

      {isMobile && (
        <nav className="dock" aria-label="Quick actions">
          <button type="button" className="dock-btn" aria-haspopup="dialog" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>
            <Icon name="menu" size={22} /><span>Menu</span>
          </button>
          <button type="button" className="dock-btn" onClick={() => openNewPoint('marker')}>
            <Icon name="pin" size={22} /><span>Add marker</span>
          </button>
          {tripButton('dock-primary')}
        </nav>
      )}

      <input ref={fileInput} type="file" accept=".zip,application/zip" onChange={importBackupFile} hidden />

      <Dialog open={menuOpen && isMobile} onClose={() => setMenuOpen(false)} labelledBy="sheet-title" className="sheet">
        <div className="sheet-handle" aria-hidden="true" />
        {renderPanel('sheet')}
        {toastRegion('sheet')}
      </Dialog>

      <Dialog open={pointDialogOpen && Boolean(draft)} onClose={closeDraft} labelledBy="point-title" className="modal point-dialog">
        {draft && (
          <form className="dialog-body" onSubmit={saveDraft} noValidate>
            <header className="dialog-head">
              <h2 id="point-title">{draftTitle}</h2>
              <button type="button" className="icon-btn" aria-label="Close without saving" onClick={closeDraft}><Icon name="x" /></button>
            </header>

            <div className="field">
              <label htmlFor="point-name">Name</label>
              <input
                id="point-name"
                data-autofocus={draft.id ? undefined : ''}
                value={draft.name}
                onChange={(event) => updateDraft({ name: event.target.value })}
                placeholder={draft.kind === 'destination' ? 'e.g. North Channel' : 'e.g. Productive reef'}
                maxLength={80}
                autoComplete="off"
                enterKeyHint="done"
                aria-invalid={Boolean(draft.errors.name)}
                aria-describedby={draft.errors.name ? 'point-name-error' : undefined}
              />
              {draft.errors.name && <p className="field-error" id="point-name-error">{draft.errors.name}</p>}
            </div>

            {draft.kind === 'marker' && (
              <div className="field-row">
                <div className="field">
                  <label htmlFor="point-type">Type</label>
                  <select id="point-type" value={draft.type} onChange={(event) => updateDraft({ type: event.target.value })}>
                    {MARKER_TYPES.map((type) => <option key={type.value} value={type.value}>{type.value}</option>)}
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="point-depth">Depth (ft)</label>
                  <input
                    id="point-depth"
                    inputMode="decimal"
                    value={draft.depth}
                    onChange={(event) => updateDraft({ depth: event.target.value })}
                    placeholder="Optional"
                    autoComplete="off"
                    aria-invalid={Boolean(draft.errors.depth)}
                    aria-describedby={draft.errors.depth ? 'point-depth-error' : undefined}
                  />
                </div>
                {draft.errors.depth && <p className="field-error field-row-error" id="point-depth-error">{draft.errors.depth}</p>}
              </div>
            )}

            <fieldset className="field location-field">
              <legend>Location</legend>
              <div className="location-summary">
                <span className={`type-badge ${draft.kind === 'destination' ? 'type-destination' : `type-${markerTypeMeta(draft.type).key}`}`}><Icon name={draft.kind === 'destination' ? 'flag' : markerTypeMeta(draft.type).icon} size={17} strokeWidth={2} /></span>
                <div>
                  <span className="num">{formatLatLon(draft.coords)}</span>
                  <small>{draftSourceLabel}</small>
                </div>
              </div>
              <div className="location-actions">
                <button type="button" className="btn btn-secondary btn-sm" onClick={pickDraftOnChart}><Icon name="crosshair" size={16} />Pick on chart</button>
                <button type="button" className="btn btn-secondary btn-sm" onClick={useBoatPositionForDraft} disabled={draft.awaitingFix}>
                  <Icon name={draft.awaitingFix ? 'loader' : 'locate'} size={16} className={draft.awaitingFix ? 'spin' : ''} />{draft.awaitingFix ? 'Finding…' : 'My position'}
                </button>
                <button type="button" className={`btn btn-secondary btn-sm${draft.manualOpen ? ' is-on' : ''}`} aria-expanded={draft.manualOpen} aria-controls="point-coords" onClick={toggleDraftManual}><Icon name="globe" size={16} />Coordinates</button>
              </div>
              {draft.manualOpen && (
                <div id="point-coords" className="coords-entry">
                  <div className="field-row">
                    <div className="field">
                      <label htmlFor="point-lat">Latitude</label>
                      <input
                        id="point-lat"
                        value={draft.latText}
                        onChange={(event) => updateDraftCoordText('lat', event.target.value, { allowPair: /^insertFrom(Paste|Drop)$/.test(event.nativeEvent?.inputType || '') })}
                        onBlur={(event) => updateDraftCoordText('lat', event.target.value, { allowPair: true })}
                        placeholder="27.6448 or 27 38.69 N" autoComplete="off" spellCheck={false} aria-invalid={Boolean(draft.errors.coords)} aria-describedby="point-coords-hint" />
                    </div>
                    <div className="field">
                      <label htmlFor="point-lon">Longitude</label>
                      <input id="point-lon" value={draft.lonText} onChange={(event) => updateDraftCoordText('lon', event.target.value)} placeholder="-82.5691 or 82 34.15 W" autoComplete="off" spellCheck={false} aria-invalid={Boolean(draft.errors.coords)} aria-describedby="point-coords-hint" />
                    </div>
                  </div>
                  <p className="field-hint" id="point-coords-hint">Decimal degrees or degrees and minutes. Use S and W, or a minus sign, for south and west. You can paste “lat, lon” into Latitude.</p>
                </div>
              )}
              {draft.errors.coords && <p className="field-error">{draft.errors.coords}</p>}
            </fieldset>

            <footer className="dialog-foot">
              {draft.id && <button type="button" className="btn btn-danger-quiet" onClick={deleteFromDraft}><Icon name="trash" size={17} />Delete</button>}
              <button type="button" className="btn btn-quiet" onClick={closeDraft}>Cancel</button>
              <button type="submit" className="btn btn-primary">{draft.id ? 'Save changes' : draft.kind === 'destination' ? 'Save destination' : 'Save marker'}</button>
            </footer>
          </form>
        )}
        {toastRegion('point')}
      </Dialog>

      <Dialog open={Boolean(pendingImport)} onClose={() => setPendingImport(null)} labelledBy="import-title" className="modal">
        {pendingImport && (
          <div className="dialog-body">
            <header className="dialog-head">
              <h2 id="import-title">{pendingImport.source === 'link' ? 'Add these shared points?' : 'Open this backup?'}</h2>
              <button type="button" className="icon-btn" aria-label="Cancel" onClick={() => setPendingImport(null)}><Icon name="x" /></button>
            </header>
            {/* Someone else's link only ever adds. Replacing everything is a restore, so it's offered for backup files only. */}
            {pendingImport.source === 'link' ? (
              <p className="dialog-text">
                This link has <strong>{describeCounts(pendingImport.counts)}</strong>. They’ll be added to your chart, and everything you already have stays.
              </p>
            ) : (
              <>
                <p className="dialog-text">
                  This backup has <strong>{describeCounts(pendingImport.counts)}</strong>. This device has {describeCounts(countNavigation({ markers, destinations, trips, markerRoutes }))}.
                </p>
                <p className="dialog-text subtle">Adding keeps everything you have. Replacing deletes what’s on this device first.</p>
              </>
            )}
            <footer className="dialog-foot stacked">
              <button type="button" className="btn btn-primary btn-lg" data-autofocus onClick={() => applyImport(pendingImport, 'merge')}>Add to my chart</button>
              {pendingImport.source !== 'link' && (
                <button type="button" className="btn btn-danger-quiet" onClick={() => applyImport(pendingImport, 'replace')}>Replace with this backup</button>
              )}
              <button type="button" className="btn btn-quiet" onClick={() => setPendingImport(null)}>Cancel</button>
            </footer>
          </div>
        )}
        {toastRegion('import')}
      </Dialog>

      <Dialog open={Boolean(shareLink)} onClose={() => setShareLink(null)} labelledBy="share-title" className="modal">
        {shareLink && (
          <div className="dialog-body">
            <header className="dialog-head">
              <h2 id="share-title">Send this link</h2>
              <button type="button" className="icon-btn" aria-label="Close" onClick={() => setShareLink(null)}><Icon name="x" /></button>
            </header>
            <p className="dialog-text">
              Paste it into a text or email. Opening it adds <strong>{shareLink.summary}</strong> to their chart.
            </p>
            {shareLink.notes && <p className="dialog-text subtle">{shareLink.notes}</p>}
            <textarea className="share-text num" readOnly value={shareLink.url} onFocus={(event) => event.currentTarget.select()} aria-label="Link to send" />
            <footer className="dialog-foot">
              {typeof navigator.share === 'function' && (
                <button type="button" className="btn btn-secondary" onClick={shareFromDialog}><Icon name="share" size={17} />Share…</button>
              )}
              <button type="button" className="btn btn-primary" data-autofocus onClick={copyShareUrl}><Icon name="copy" size={17} />Copy link</button>
            </footer>
          </div>
        )}
        {toastRegion('share')}
      </Dialog>
    </main>
  )
}

class ErrorBoundary extends Component {
  constructor(props) {
    super(props)
    this.state = { error: null }
  }

  static getDerivedStateFromError(error) {
    return { error }
  }

  render() {
    if (!this.state.error) return this.props.children
    return (
      <main className="crash">
        <h1>Helm hit a problem</h1>
        <p>Your markers, destinations and trips are still saved on this device. Reload to get back to the chart.</p>
        <button type="button" className="btn btn-primary btn-lg" onClick={() => window.location.reload()}>Reload Helm</button>
      </main>
    )
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <Navigator />
    </ErrorBoundary>
  )
}
