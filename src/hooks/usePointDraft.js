import { useEffect, useState } from 'react'
import { MARKER_TYPES, keepStorage, uid } from '../lib/data.js'
import { isValidCoords, parseCoordinate, parseCoordinatePair, roundCoords } from '../lib/geo.js'

const boatSpot = (fix) => ({ coords: fix.coords, source: fix.manual ? 'manual-position' : 'position' })

/**
 * The marker or destination being added or edited, and picking a spot on the
 * chart (for the draft, or to place the boat by hand). While picking for the
 * draft its dialog steps aside, then comes back with what was typed.
 */
export function usePointDraft({ data, gps, view, notify }) {
  const { fix, locating } = gps
  const [draft, setDraft] = useState(null)
  const [picking, setPicking] = useState(null) // 'draft' | 'position' | null

  function openNewPoint(kind) {
    // Markers default to where the boat is; destinations to the middle of the chart.
    const spot = kind === 'marker' && fix ? boatSpot(fix) : { coords: view.center(), source: 'center' }
    setDraft({ kind, id: null, name: '', type: MARKER_TYPES[0].value, depth: '', manualOpen: false, latText: '', lonText: '', errors: {}, awaitingFix: false, ...spot })
    setPicking(null)
  }

  function editPoint(kind, id) {
    const item = (kind === 'marker' ? data.markers : data.destinations).find((entry) => entry.id === id)
    if (!item) return
    setDraft({
      kind, id, name: item.name, type: item.type || MARKER_TYPES[0].value, depth: item.depth != null ? String(item.depth) : '',
      coords: item.coords, source: 'saved', manualOpen: false, latText: '', lonText: '', errors: {}, awaitingFix: false,
    })
    setPicking(null)
  }

  function closeDraft() {
    setDraft(null)
    setPicking(null)
  }

  // Changing a field clears its error. Coordinates have one error between them.
  const updateDraft = (patch) => setDraft((current) => {
    if (!current) return current
    const errors = { ...current.errors }
    Object.keys(patch).forEach((key) => { delete errors[key] })
    return { ...current, ...patch, errors }
  })

  function fillBoatPosition() {
    if (fix) {
      updateDraft({ ...boatSpot(fix), manualOpen: false })
      return
    }
    updateDraft({ awaitingFix: true })
    gps.locate()
  }
  useEffect(() => {
    if (fix) setDraft((current) => current?.awaitingFix ? { ...current, ...boatSpot(fix), awaitingFix: false, manualOpen: false } : current)
  }, [fix])
  useEffect(() => {
    if (!locating) setDraft((current) => current?.awaitingFix ? { ...current, awaitingFix: false } : current)
  }, [locating])

  function toggleManualCoords() {
    const [lat, lon] = draft.coords
    updateDraft(draft.manualOpen
      ? { coords: draft.coords, manualOpen: false }
      : { manualOpen: true, latText: lat.toFixed(6), lonText: lon.toFixed(6) })
  }

  // A "lat, lon" pair in Latitude is split on paste or when leaving the field.
  // Splitting while typing would fire too early ("27 36.2 N, 8" already reads as a pair).
  function updateCoordText(axis, text, { allowPair = false } = {}) {
    if (!draft) return
    const pair = axis === 'lat' && allowPair ? parseCoordinatePair(text) : null
    if (pair) {
      updateDraft({ latText: pair[0].toFixed(6), lonText: pair[1].toFixed(6), coords: pair, source: 'manual' })
      return
    }
    const patch = { [axis === 'lat' ? 'latText' : 'lonText']: text }
    const { latText, lonText } = { ...draft, ...patch }
    const coords = [parseCoordinate(latText, 'lat'), parseCoordinate(lonText, 'lon')]
    updateDraft({ ...patch, ...(isValidCoords(coords) ? { source: 'manual' } : {}), coords: isValidCoords(coords) ? coords : draft.coords })
  }

  function checkDraft() {
    const errors = {}
    const name = draft.name.replace(/\s+/g, ' ').trim()
    if (!name) errors.name = `Give this ${draft.kind} a name.`
    let { coords } = draft
    if (draft.manualOpen) {
      coords = parseCoordinatePair(draft.latText) || [parseCoordinate(draft.latText, 'lat'), parseCoordinate(draft.lonText, 'lon')]
      if (!isValidCoords(coords)) errors.coords = 'Check the coordinates. Latitude runs 0–90° N or S, longitude 0–180° E or W.'
    } else if (!isValidCoords(coords)) {
      errors.coords = 'Choose a location: pick it on the chart or enter coordinates.'
    }
    let depth = null
    if (draft.kind === 'marker' && draft.depth.trim() !== '') {
      depth = Number(draft.depth.replace(',', '.'))
      if (!Number.isFinite(depth) || depth <= 0) errors.depth = 'Enter the depth in feet, or leave it blank.'
    }
    return { errors, name, depth, coords }
  }

  function saveDraft(event) {
    event.preventDefault()
    const { errors, name, depth, coords: exact } = checkDraft()
    if (Object.keys(errors).length) {
      setDraft((current) => ({ ...current, errors }))
      requestAnimationFrame(() => document.querySelector('.point-dialog [aria-invalid="true"]')?.focus())
      return
    }
    const coords = roundCoords(exact)
    const { kind, id, type } = draft
    if (kind === 'destination') {
      if (id) {
        data.setDestinations((list) => list.map((item) => item.id === id ? { ...item, name, coords } : item))
        view.reveal(coords)
        notify(`${name} updated`)
      } else {
        const destination = { id: uid(), name, coords }
        data.setDestinations((list) => [...list, destination])
        if (data.recording) {
          notify(`${name} saved. Switch to it after this trip.`)
        } else {
          data.setActiveDestinationId(destination.id)
          view.frameDestination(destination)
          notify(`Heading to ${name}`)
        }
      }
    } else {
      if (id) {
        data.setMarkers((list) => list.map((item) => item.id === id ? { ...item, name, type, depth, coords } : item))
        data.setMarkerRoutes((list) => list.map((route) => route.markerIds.includes(id)
          ? { ...route, points: route.markerIds.map((stop) => stop === id ? coords : data.markerById.get(stop)?.coords).filter(Boolean) }
          : route))
      } else {
        data.setMarkers((list) => [...list, { id: uid(), name, type, coords, depth }])
      }
      view.reveal(coords)
      notify(`${name} ${id ? 'updated' : 'saved'}`)
    }
    keepStorage()
    closeDraft()
  }

  /** A press on the chart. Returns false if nothing was being picked. */
  function pickOnChart(coords) {
    if (!picking) return false
    if (picking === 'position') {
      gps.applyPosition({ coords: { latitude: coords[0], longitude: coords[1], accuracy: 0 }, timestamp: Date.now() }, { manual: true, recenter: 'none' })
      notify('Boat position set by hand')
    } else {
      updateDraft({ coords, source: 'chart', manualOpen: false })
    }
    setPicking(null)
    return true
  }

  return {
    draft, picking,
    draftOpen: Boolean(draft) && picking !== 'draft',
    openNewPoint, editPoint, closeDraft, updateDraft, fillBoatPosition, toggleManualCoords, updateCoordText, saveDraft, pickOnChart,
    pickDraftOnChart: () => setPicking('draft'),
    startManualPosition: () => { setDraft(null); setPicking('position') },
    cancelPicking: () => setPicking(null),
  }
}
