import { useEffect, useRef } from 'react'
import L from 'leaflet'
import { createNoaaLayer, createSatelliteLayer, destinationIcon, markerIcon, vesselIcon } from '../lib/chart.js'
import { readStored, writeStored } from '../lib/data.js'
import { angleDelta, isValidCoords } from '../lib/geo.js'

export const DEFAULT_VIEW = { center: [27.6448, -82.5691], zoom: 13 }
const LABEL_ZOOM = 14 // marker names show from here in

const TRACK_COLOR = '#46dcb9'
const TRACK_COLOR_MUTED = '#7fb0ff'
const ROUTE_COLOR = '#f5b45c'
const ROUTE_COLOR_SELECTED = '#ffe08a'
const CASING_COLOR = '#03171a'

const line = (points, color, weight, options) => L.polyline(points, { pane: 'routesPane', color, weight, lineCap: 'round', lineJoin: 'round', interactive: false, ...options })

/**
 * Owns the Leaflet map: base chart, everything drawn on it, and course-up
 * rotation. Puts the map in `map`. `areaRef` is the visible chart area, `nodeRef` the element Leaflet
 * draws in, and `creditsRef` holds the map credits.
 */
export function useChart({
  map, markers, markerById, destinations, trips, markerRoutes, activeDestination,
  selectedMarkerId, selectedRouteId, routeStops, fix, heading, courseUp,
  mapStyle, depthUnits, actions, notify,
}) {
  const areaRef = useRef(null)
  const nodeRef = useRef(null)
  const creditsRef = useRef(null)
  const drawn = useRef(null)
  const turn = useRef(0) // chart rotation without the 0/360 wrap, so it turns the short way past north
  const activeDestinationId = activeDestination?.id ?? null

  // Runs before every effect below, so they can count on the map being there.
  useEffect(() => {
    const saved = readStored('view', null)
    const view = saved && isValidCoords(saved.center) && Number.isFinite(saved.zoom) ? saved : DEFAULT_VIEW
    const chart = L.map(nodeRef.current, { zoomControl: false, zoomSnap: 0.5, wheelPxPerZoomLevel: 90 }).setView(view.center, view.zoom)
    chart.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noreferrer">Leaflet</a>')
    // Credits live outside the chart element, so course-up rotation (which
    // enlarges and turns that element) never carries them off-screen.
    const credits = chart.attributionControl.getContainer()
    creditsRef.current.append(credits)
    chart.createPane('routesPane').style.zIndex = 450
    const group = () => L.layerGroup().addTo(chart)
    map.current = chart
    drawn.current = {
      trips: group(), tripLines: new Map(),
      routes: group(),
      course: [
        line([], CASING_COLOR, 5, { opacity: 0.5 }).addTo(chart),
        line([], '#f2fbf9', 2, { opacity: 0.95, dashArray: '2 8' }).addTo(chart),
      ],
      destinations: group(), destinationPins: new Map(),
      markers: group(), markerPins: new Map(),
      vessel: null,
    }
    chart.on('click', (event) => actions.onMapClick([event.latlng.lat, event.latlng.lng]))
    chart.on('dragstart', () => actions.onUserPan())
    chart.on('moveend', () => {
      const center = chart.getCenter()
      writeStored('view', { center: [center.lat, center.lng], zoom: chart.getZoom() })
    })
    const syncLabels = () => chart.getContainer().classList.toggle('show-labels', chart.getZoom() >= LABEL_ZOOM)
    chart.on('zoomend', syncLabels)
    syncLabels()
    return () => {
      chart.remove()
      credits.remove()
      map.current = null
      drawn.current = null
    }
  }, [map, actions])

  // Base chart: satellite imagery or a NOAA chart in the chosen sounding units.
  useEffect(() => {
    const layer = mapStyle === 'satellite'
      ? createSatelliteLayer({ onError: () => notify('Satellite imagery isn’t loading. Check your connection.', { tone: 'error' }) })
      : createNoaaLayer({ style: mapStyle, units: depthUnits, onError: () => notify('NOAA charts aren’t responding. Try again, or switch to Satellite.', { tone: 'error' }) })
    layer.addTo(map.current)
    layer.bringToBack()
    return () => { layer.remove() }
  }, [map, mapStyle, depthUnits, notify])

  // Course-up: the chart element grows to the container's diagonal so rotating
  // it never exposes empty corners, then turns opposite to the heading.
  useEffect(() => {
    const area = areaRef.current
    const node = nodeRef.current
    const apply = () => {
      if (courseUp) {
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
  }, [map, courseUp])

  // CSS turns the chart by --chart-turn, and turns pins and the compass back.
  useEffect(() => {
    // Off course-up, park on the nearest full turn so the chart unwinds the short way.
    turn.current = courseUp ? turn.current + angleDelta(turn.current, heading) : Math.round(turn.current / 360) * 360
    areaRef.current.style.setProperty('--chart-turn', `${turn.current}deg`)
  }, [heading, courseUp])

  // ── What's drawn ──────────────────────────────────────────────────────────

  useEffect(() => {
    const { markers: group, markerPins } = drawn.current
    group.clearLayers()
    markerPins.clear()
    markers.forEach((marker) => {
      const pin = L.marker(marker.coords, { icon: markerIcon(marker), title: `${marker.name} (${marker.type})`, riseOnHover: true })
      pin.on('click', () => actions.onMarkerClick(marker.id))
      markerPins.set(marker.id, pin)
      group.addLayer(pin)
    })
  }, [markers, actions])

  // Selecting only restyles the pins already there.
  useEffect(() => {
    const inRoute = new Set(routeStops)
    drawn.current.markerPins.forEach((pin, id) => {
      const selected = id === selectedMarkerId
      const { classList } = pin.getElement()
      if (classList.contains('is-selected') !== selected) pin.setZIndexOffset(selected ? 600 : 0)
      classList.toggle('is-selected', selected)
      classList.toggle('in-route', inRoute.has(id))
    })
  }, [markers, selectedMarkerId, routeStops])

  useEffect(() => {
    const { destinations: group, destinationPins } = drawn.current
    group.clearLayers()
    destinationPins.clear()
    destinations.forEach((destination) => {
      const pin = L.marker(destination.coords, { icon: destinationIcon(destination), title: `${destination.name} (destination)`, zIndexOffset: 200 })
      pin.on('click', () => actions.onDestinationClick(destination.id))
      destinationPins.set(destination.id, pin)
      group.addLayer(pin)
    })
  }, [destinations, actions])

  useEffect(() => {
    drawn.current.destinationPins.forEach((pin, id) => {
      const active = id === activeDestinationId
      pin.setZIndexOffset(active ? 800 : 200)
      pin.getElement().classList.toggle('is-active', active)
    })
  }, [destinations, activeDestinationId])

  // A recording adds a point every second or two, so lines are kept and only
  // the one that grew is redrawn.
  useEffect(() => {
    const { trips: group, tripLines } = drawn.current
    const emphasized = activeDestinationId !== null
    const visible = trips.filter((trip) => trip.points.length > 1 && (!emphasized || trip.destinationId === activeDestinationId))
    const ids = new Set(visible.map((trip) => trip.id))
    tripLines.forEach((entry, id) => {
      if (ids.has(id)) return
      entry.lines.forEach((item) => group.removeLayer(item))
      tripLines.delete(id)
    })
    visible.forEach((trip) => {
      const entry = tripLines.get(trip.id)
      if (!entry) {
        const lines = [line(trip.points, CASING_COLOR, 0, { opacity: 0.45 }), line(trip.points, TRACK_COLOR, 0, { opacity: 0.95 })]
        lines.forEach((item) => group.addLayer(item))
        tripLines.set(trip.id, { lines, points: trip.points })
      } else if (entry.points !== trip.points) {
        entry.lines.forEach((item) => item.setLatLngs(trip.points))
        entry.points = trip.points
      }
    })
    tripLines.forEach((entry) => {
      if (entry.emphasized === emphasized) return
      entry.emphasized = emphasized
      entry.lines[0].setStyle({ weight: emphasized ? 9 : 7 })
      entry.lines[1].setStyle({ weight: emphasized ? 5 : 3.5, color: emphasized ? TRACK_COLOR : TRACK_COLOR_MUTED })
    })
  }, [trips, activeDestinationId])

  useEffect(() => {
    const group = drawn.current.routes
    group.clearLayers()
    markerRoutes.forEach((route) => {
      const selected = route.id === selectedRouteId
      group.addLayer(line(route.points, CASING_COLOR, selected ? 11 : 8, { opacity: 0.45 }))
      const track = line(route.points, selected ? ROUTE_COLOR_SELECTED : ROUTE_COLOR, selected ? 6 : 4, { opacity: 0.95, dashArray: '10 8', interactive: true, bubblingMouseEvents: false })
      track.on('click', () => actions.onRouteClick(route.id))
      group.addLayer(track)
    })
    const draftPoints = (routeStops || []).map((id) => markerById.get(id)?.coords).filter(Boolean)
    if (draftPoints.length > 1) group.addLayer(line(draftPoints, ROUTE_COLOR_SELECTED, 4, { opacity: 0.95, dashArray: '4 8' }))
  }, [markerRoutes, selectedRouteId, routeStops, markerById, actions])

  // Course line from the boat to the destination.
  useEffect(() => {
    const points = fix && activeDestination ? [fix.coords, activeDestination.coords] : []
    drawn.current.course.forEach((item) => item.setLatLngs(points).bringToFront())
  }, [fix, activeDestination])

  useEffect(() => {
    if (!fix) return
    const radius = fix.manual ? 0 : Math.max(fix.accuracy || 0, 3)
    if (!drawn.current.vessel) {
      drawn.current.vessel = {
        circle: L.circle(fix.coords, { radius, color: '#58e1c4', weight: 1, fillColor: '#58e1c4', fillOpacity: 0.12, interactive: false }).addTo(map.current),
        boat: L.marker(fix.coords, { icon: vesselIcon(heading), interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(map.current),
      }
      return
    }
    const { boat, circle } = drawn.current.vessel
    boat.setLatLng(fix.coords)
    boat.getElement().querySelector('svg').style.transform = `rotate(${heading}deg)`
    circle.setLatLng(fix.coords).setRadius(radius)
  }, [map, fix, heading])

  return { areaRef, nodeRef, creditsRef }
}
