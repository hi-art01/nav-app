import { Component, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import './App.css'
import { DepthReport, MapControls, MarkerCard, NavHud, PickBar, RouteBar, RouteCard } from './components/ChartOverlays.jsx'
import { Dialog } from './components/Dialog.jsx'
import { ImportDialog, PointDialog, ShareDialog } from './components/dialogs.jsx'
import { Icon } from './components/Icon.jsx'
import { Panel } from './components/Panel.jsx'
import { ToastRegion, TripButton } from './components/ui.jsx'
import { useActions } from './hooks/useActions.js'
import { DEFAULT_VIEW, useChart } from './hooks/useChart.js'
import { useGps } from './hooks/useGps.js'
import { useNavigationData } from './hooks/useNavigationData.js'
import { usePointDraft } from './hooks/usePointDraft.js'
import { useSharing } from './hooks/useSharing.js'
import { useToast } from './hooks/useToast.js'
import { CHART_STYLES } from './lib/chart.js'
import { plural, readStored, uid, writeStored } from './lib/data.js'
import { distanceMeters, formatDistance, pathLengthMeters } from './lib/geo.js'

function useMediaQuery(query) {
  const subscribe = useCallback((onChange) => {
    const list = window.matchMedia(query)
    list.addEventListener('change', onChange)
    return () => list.removeEventListener('change', onChange)
  }, [query])
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches)
}

// List updaters. An Undo puts things back where they were, and only once.
const without = (id) => (list) => list.filter((item) => item.id !== id)
const putBack = (item, index = Infinity) => (list) => list.some((other) => other.id === item.id) ? list : list.toSpliced(index, 0, item)

function Navigator() {
  const isMobile = useMediaQuery('(max-width: 768px)')
  const touch = useMediaQuery('(pointer: coarse)')
  const tapWord = touch ? 'Tap' : 'Click'

  const map = useRef(null)
  const fileInput = useRef(null)
  const { toast, notify, dismissToast } = useToast()
  const data = useNavigationData(notify)
  const { markers, markerById, destinations, trips, markerRoutes, activeDestination, activeDestinationId, activeTripId, recording } = data
  const gps = useGps({ data, map, notify })
  const { fix, setFollowVessel } = gps

  const [mapStyle, setMapStyle] = useState(() => {
    const style = readStored('mapStyle', 'satellite')
    return CHART_STYLES.some((item) => item.id === style) ? style : 'satellite'
  })
  const [depthUnits, setDepthUnits] = useState(() => readStored('noaaDepthUnits', 'feet') === 'meters' ? 'meters' : 'feet')
  useEffect(() => { writeStored('mapStyle', mapStyle) }, [mapStyle])
  useEffect(() => { writeStored('noaaDepthUnits', depthUnits) }, [depthUnits])

  const [courseUp, setCourseUp] = useState(false)
  const [selection, setSelection] = useState(null) // { kind: 'marker' | 'route', id }
  const [routeStops, setRouteStops] = useState(null) // marker ids while building a route
  const [menuOpen, setMenuOpen] = useState(false)
  const [openSection, setOpenSection] = useState('destinations')
  const [layersOpen, setLayersOpen] = useState(false)
  const [depthPanelOpen, setDepthPanelOpen] = useState(false)

  const selected = (kind) => selection?.kind === kind ? selection.id : null
  const selectedMarker = markerById.get(selected('marker'))
  const selectedRoute = markerRoutes.find((route) => route.id === selected('route'))

  // ── Moving the chart ──────────────────────────────────────────────────────
  // Looking somewhere else stops the chart from following the boat.

  function flyTo(coords, minZoom) {
    setFollowVessel(false)
    map.current.flyTo(coords, Math.max(map.current.getZoom(), minZoom), { duration: 0.9 })
  }
  function flyToAll(points, padding, maxZoom) {
    setFollowVessel(false)
    map.current.flyToBounds(L.latLngBounds(points), { padding: [padding, padding], maxZoom, duration: 1 })
  }
  function frameDestination({ coords }) {
    if (fix && distanceMeters(fix.coords, coords) > 30) flyToAll([fix.coords, coords], 80, 15)
    else flyTo(coords, 14)
  }
  // Brings a just-saved spot into view if it landed off-screen (typed coordinates).
  function reveal(coords) {
    if (!map.current.getBounds().pad(-0.1).contains(coords)) flyTo(coords, 14)
  }
  function center() {
    const { lat, lng } = map.current?.getCenter() ?? { lat: DEFAULT_VIEW.center[0], lng: DEFAULT_VIEW.center[1] }
    return [lat, lng]
  }

  const points = usePointDraft({ data, gps, view: { frameDestination, reveal, center }, notify })
  const { picking } = points
  const sharing = useSharing({
    data, touch, notify,
    onLoaded: (coords, replaced) => {
      if (replaced) {
        setSelection(null)
        setRouteStops(null)
      }
      if (coords.length) flyToAll(coords, 60, 15)
    },
  })

  // ── Destinations and trips ────────────────────────────────────────────────

  function selectDestination(id) {
    if (recording && id !== activeDestinationId) {
      notify('End the current trip before switching destinations.')
      return
    }
    data.setActiveDestinationId(id)
    setMenuOpen(false)
    frameDestination(destinations.find((item) => item.id === id))
  }

  function startTrip() {
    // Without a destination the button reads "Choose destination", so go straight to it.
    if (activeDestination) {
      gps.beginRecording(activeDestination)
    } else if (!destinations.length) {
      openNewPoint('destination')
    } else {
      notify('Pick one of your destinations. Trips are saved to where you’re headed.')
      setOpenSection('destinations')
      if (isMobile) setMenuOpen(true)
      else document.getElementById('side-destinations-heading')?.scrollIntoView({ behavior: 'smooth' })
    }
  }

  function deleteDestination(id) {
    if (recording && id === activeDestinationId) {
      notify('End the current trip before deleting its destination.')
      return
    }
    const index = destinations.findIndex((item) => item.id === id)
    const destination = destinations[index]
    const removedTrips = trips.filter((trip) => trip.destinationId === id)
    const wasActive = id === activeDestinationId
    data.setDestinations(without(id))
    data.setTrips((list) => list.filter((trip) => trip.destinationId !== id))
    if (wasActive) data.setActiveDestinationId(null)
    notify(`Deleted ${destination.name}${removedTrips.length ? ` and ${plural(removedTrips.length, 'trip')}` : ''}`, {
      action: {
        label: 'Undo',
        undo: true,
        run: () => {
          data.setDestinations(putBack(destination, index))
          removedTrips.forEach((trip) => data.setTrips(putBack(trip)))
          if (wasActive) data.setActiveDestinationId(id)
        },
      },
    })
  }

  function deleteTrip(id) {
    const index = trips.findIndex((item) => item.id === id)
    const trip = trips[index]
    data.setTrips(without(id))
    notify('Trip deleted', { action: { label: 'Undo', undo: true, run: () => data.setTrips(putBack(trip, index)) } })
  }

  // ── Markers and routes ────────────────────────────────────────────────────

  function focusMarker(id) {
    setSelection({ kind: 'marker', id })
    setMenuOpen(false)
    flyTo(markerById.get(id).coords, 15)
  }

  function deleteMarker(id) {
    const index = markers.findIndex((item) => item.id === id)
    const marker = markers[index]
    const removedRoutes = markerRoutes.filter((route) => route.markerIds.includes(id))
    data.setMarkers(without(id))
    data.setMarkerRoutes((list) => list.filter((route) => !route.markerIds.includes(id)))
    if (routeStops?.includes(id)) setRouteStops(null)
    setSelection(null)
    notify(`Deleted ${marker.name}${removedRoutes.length ? ` and ${plural(removedRoutes.length, 'route')}` : ''}`, {
      action: {
        label: 'Undo',
        undo: true,
        run: () => {
          data.setMarkers(putBack(marker, index))
          removedRoutes.forEach((route) => data.setMarkerRoutes(putBack(route)))
        },
      },
    })
  }

  function finishRoute() {
    const stops = routeStops.filter((id) => markerById.has(id)) // another tab may have deleted one
    if (stops.length < 2) {
      notify('Add at least one more marker to make a route.')
      return
    }
    const route = { id: uid(), markerIds: stops, points: stops.map((id) => markerById.get(id).coords), createdAt: Date.now() }
    data.setMarkerRoutes((list) => [...list, route])
    setRouteStops(null)
    notify(`Route saved · ${formatDistance(pathLengthMeters(route.points))}`)
  }

  function deleteRoute(id) {
    const index = markerRoutes.findIndex((item) => item.id === id)
    const route = markerRoutes[index]
    data.setMarkerRoutes(without(id))
    setSelection(null)
    notify('Route deleted', { action: { label: 'Undo', undo: true, run: () => data.setMarkerRoutes(putBack(route, index)) } })
  }

  function focusRoute(id) {
    setSelection({ kind: 'route', id })
    setMenuOpen(false)
    flyToAll(markerRoutes.find((item) => item.id === id).points, 70, 16)
  }

  // ── Adding and editing ────────────────────────────────────────────────────

  function openNewPoint(kind) {
    setMenuOpen(false)
    setLayersOpen(false)
    points.openNewPoint(kind)
  }

  function editPoint(kind, id) {
    setMenuOpen(false)
    setSelection(null)
    points.editPoint(kind, id)
  }

  function deleteEditedPoint() {
    const { kind, id } = points.draft
    points.closeDraft()
    if (kind === 'destination') deleteDestination(id)
    else deleteMarker(id)
  }

  function toggleCourseUp() {
    setCourseUp(!courseUp)
    if (courseUp) notify('North-up chart')
    else notify(recording || gps.course != null ? 'Chart turns with your course' : 'Chart will turn with your course once you’re underway')
  }

  const actions = useActions({
    startTrip, stopTrip: gps.stopTrip, deleteTrip, locate: gps.locate,
    selectDestination,
    clearDestination: () => {
      data.setActiveDestinationId(null)
      notify('Destination cleared', { action: { label: 'Undo', run: () => data.setActiveDestinationId(activeDestinationId) } })
    },
    focusMarker, focusRoute, deleteRoute, finishRoute,
    startRoute: (markerId) => {
      setRouteStops([markerId])
      setSelection(null)
    },
    undoRouteStop: () => setRouteStops(routeStops.slice(0, -1)),
    cancelRoute: () => setRouteStops(null),
    clearSelection: () => setSelection(null),
    openNewPoint, editPoint, toggleCourseUp,
    startManualPosition: () => {
      setMenuOpen(false)
      points.startManualPosition()
    },
    toggleDepthReport: () => {
      setDepthPanelOpen(!depthPanelOpen)
      setMenuOpen(false)
    },
    closeMenu: () => setMenuOpen(false),
    sendEverything: () => sharing.sendPoints({ markers, destinations, trips, markerRoutes }),
    sendMarker: (marker) => sharing.sendPoints({ markers: [marker], destinations: [], trips: [], markerRoutes: [] }),
    sendRoute: (route) => sharing.sendPoints({ markers: route.markerIds.map((id) => markerById.get(id)).filter(Boolean), destinations: [], trips: [], markerRoutes: [route] }),
    exportBackup: sharing.exportBackup,
    chooseBackup: () => fileInput.current.click(),

    // Presses on the chart
    onUserPan: () => setFollowVessel(false),
    onMapClick: (coords) => {
      if (points.pickOnChart(coords) || routeStops) return
      setSelection(null)
      setLayersOpen(false)
    },
    onMarkerClick: (id) => {
      if (picking) return
      if (!routeStops) {
        setSelection({ kind: 'marker', id })
        setDepthPanelOpen(false)
      } else if (routeStops.at(-1) !== id) {
        setRouteStops([...routeStops, id])
      }
    },
    onDestinationClick: (id) => { if (!picking && !routeStops) selectDestination(id) },
    onRouteClick: (id) => { if (!picking && !routeStops) setSelection({ kind: 'route', id }) },

    onEscape: (event) => {
      if (layersOpen) setLayersOpen(false)
      else if (picking) {
        event.preventDefault() // or the same key press closes the form this brings back
        points.cancelPicking()
      } else if (routeStops) setRouteStops(null)
      else if (depthPanelOpen) setDepthPanelOpen(false)
      else setSelection(null)
    },
  })

  useEffect(() => {
    // An open dialog closes itself on Escape.
    const onKeyDown = (event) => { if (event.key === 'Escape' && !document.querySelector('dialog[open]')) actions.onEscape(event) }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [actions])

  const { areaRef, nodeRef, creditsRef } = useChart({
    map, markers, markerById, destinations, trips, markerRoutes, activeDestination, routeStops,
    selectedMarkerId: selected('marker'), selectedRouteId: selected('route'),
    fix, heading: gps.heading, courseUp: courseUp && !picking,
    mapStyle, depthUnits, actions, notify,
  })

  const sheetOpen = menuOpen && isMobile
  // Everything outside an open modal dialog is inert, so a toast behind one
  // (an Undo after deleting from the phone sheet) couldn't be reached. The toast
  // renders inside whichever surface is on top instead.
  const toastHost = sharing.shareLink ? 'share' : sharing.pendingImport ? 'import' : points.draftOpen ? 'point' : sheetOpen ? 'sheet' : 'chart'
  const toastFor = (host) => ({ toast: toastHost === host ? toast : null, onDismissToast: dismissToast })

  const panel = (variant) => (
    <Panel
      variant={variant} openSection={openSection} onToggleSection={(id) => setOpenSection(openSection === id ? null : id)}
      data={data} gps={gps} actions={actions}
      selectedMarkerId={selected('marker')} selectedRouteId={selected('route')} depthPanelOpen={depthPanelOpen}
      sharing={sharing.sharing} lastBackupAt={sharing.lastBackupAt}
    />
  )

  return (
    <main className="app-shell">
      {!isMobile && <aside className="sidebar" aria-label="Navigation panel">{panel('side')}</aside>}

      <section className={`map-area${picking ? ' is-picking' : ''}`} ref={areaRef} aria-label="Chart">
        {/* Leaflet owns this element's classes, so React must never change its className. */}
        <div ref={nodeRef} className="map" />
        <div ref={creditsRef} className="attribution-slot" />

        <div className="hud-top">
          {isMobile && activeDestination && <NavHud destination={activeDestination} trip={data.activeTrip} gps={gps} actions={actions} />}
          {picking && <PickBar picking={picking} draft={points.draft} tapWord={tapWord} onCancel={points.cancelPicking} />}
          {routeStops && <RouteBar stops={routeStops} markerById={markerById} tapWord={tapWord} actions={actions} />}
        </div>

        <MapControls
          map={map} gps={gps} actions={actions} courseUp={courseUp} layersOpen={layersOpen} onLayersOpen={setLayersOpen}
          mapStyle={mapStyle} onMapStyle={setMapStyle} depthUnits={depthUnits} onDepthUnits={setDepthUnits}
        />

        <div className="hud-bottom">
          {selectedMarker && !routeStops && <MarkerCard marker={selectedMarker} fix={fix} sharing={sharing.sharing} actions={actions} />}
          {selectedRoute && !routeStops && <RouteCard route={selectedRoute} markerById={markerById} sharing={sharing.sharing} actions={actions} />}
          {depthPanelOpen && <DepthReport markers={markers} actions={actions} />}
          <ToastRegion toast={toastFor('chart').toast} onDismiss={dismissToast} />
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
          <TripButton recording={activeTripId !== null} acquiring={gps.acquiring} hasDestination={Boolean(activeDestination)} actions={actions} className="dock-primary" />
        </nav>
      )}

      <input ref={fileInput} type="file" accept=".zip,application/zip" hidden onChange={(event) => { setMenuOpen(false); sharing.importBackupFile(event) }} />

      <Dialog open={sheetOpen} onClose={() => setMenuOpen(false)} labelledBy="sheet-title" className="sheet">
        <div className="sheet-handle" aria-hidden="true" />
        {sheetOpen && panel('sheet')}
        <ToastRegion toast={toastFor('sheet').toast} onDismiss={dismissToast} />
      </Dialog>
      <PointDialog points={points} fix={fix} onDelete={deleteEditedPoint} {...toastFor('point')} />
      <ImportDialog request={sharing.pendingImport} data={data} onApply={sharing.applyImport} onCancel={sharing.cancelImport} {...toastFor('import')} />
      <ShareDialog link={sharing.shareLink} onCopy={sharing.copyShareUrl} onShare={sharing.shareFromDialog} onClose={sharing.closeShareLink} {...toastFor('share')} />
    </main>
  )
}

class ErrorBoundary extends Component {
  state = { error: null }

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
