import { useEffect, useRef } from 'react'
import { Icon } from './Icon.jsx'
import { Badge, IconButton, MarkerBadge, Readout, Segmented, TripClock } from './ui.jsx'
import { CHART_STYLES } from '../lib/chart.js'
import { plural, routeName } from '../lib/data.js'
import { bearingDegrees, distanceMeters, formatBearing, formatDistance, formatLatLon, pathLengthMeters } from '../lib/geo.js'

const DEPTH_UNITS = [{ id: 'meters', label: 'Meters' }, { id: 'feet', label: 'Feet' }]

/** Phones only (the sidebar shows this on wider screens). */
export function NavHud({ destination, trip, gps, actions }) {
  return (
    <div className="hud-card nav-hud">
      <div className="nav-hud-dest">
        <Icon name="flag" size={16} />
        <span className="nav-hud-name">{destination.name}</span>
        {trip && <span className="nav-hud-rec"><span className="rec-dot" aria-hidden="true" /><TripClock since={trip.createdAt} /></span>}
      </div>
      {gps.nav ? <Readout nav={gps.nav} className="nav-hud-values" /> : (
        <button type="button" className="link-btn nav-hud-locate" onClick={actions.locate} disabled={gps.locating}>
          {gps.locating ? 'Finding your position…' : 'Find your position for distance and ETA'}
        </button>
      )}
    </div>
  )
}

export function PickBar({ picking, draft, tapWord, onCancel }) {
  const name = draft?.name.trim()
  const what = name ? `“${name}”` : `the ${draft?.kind}`
  return (
    <div className="mode-bar" role="status">
      <Icon name="crosshair" size={18} />
      <span className="mode-text">{tapWord} the chart {picking === 'position' ? 'where your boat is' : `to place ${what}`}</span>
      <button type="button" className="btn btn-quiet btn-sm" onClick={onCancel}>Cancel</button>
    </div>
  )
}

export function RouteBar({ stops, markerById, tapWord, actions }) {
  const length = pathLengthMeters(stops.map((id) => markerById.get(id)?.coords).filter(Boolean))
  return (
    <div className="mode-bar is-route" role="status">
      <Icon name="route" size={18} />
      <span className="mode-text">{stops.length < 2 ? `${tapWord} the next marker on the chart` : `${plural(stops.length, 'stop')} · ${formatDistance(length)}`}</span>
      <IconButton icon="undo" small label="Remove the last stop" title="Remove the last stop" disabled={stops.length < 2} onClick={actions.undoRouteStop} />
      <button type="button" className="btn btn-primary btn-sm" disabled={stops.length < 2} onClick={actions.finishRoute}>Save route</button>
      <IconButton icon="x" small label="Cancel route" onClick={actions.cancelRoute} />
    </div>
  )
}

function LayersPanel({ mapStyle, onMapStyle, depthUnits, onDepthUnits, onClose }) {
  const charted = mapStyle !== 'satellite'
  return (
    <div className="layers-panel" id="layers-panel" role="dialog" aria-label="Chart style and key">
      <div className="layers-head">
        <h2>Chart</h2>
        <IconButton icon="x" small label="Close chart settings" onClick={onClose} />
      </div>
      <Segmented name="chart-style" label="Chart style" value={mapStyle} onChange={onMapStyle} options={CHART_STYLES} />
      <p className="layers-desc">{CHART_STYLES.find((item) => item.id === mapStyle).description}</p>
      {charted && (
        <div className="layers-row">
          <span className="layers-label">Soundings</span>
          <Segmented name="depth-units" label="Sounding units" small value={depthUnits} onChange={onDepthUnits} options={DEPTH_UNITS} />
        </div>
      )}
      <div className="legend">
        <h3 className="subhead">Key</h3>
        <ul className="legend-list">
          <li><svg className="key-vessel" width="16" height="16" viewBox="0 0 28 28" aria-hidden="true"><polygon points="14,2 23,26 14,20 5,26" fill="#e7fffb" stroke="#001a17" strokeWidth="1.5" /></svg>Your boat</li>
          <li><i className="key-line key-trip" />Recorded trip</li>
          <li><i className="key-line key-course" />Course to destination</li>
          <li><i className="key-line key-route" />Marker route</li>
          {charted && <li><span className="key-sounding num">14</span>Charted depth, in {depthUnits}</li>}
        </ul>
      </div>
    </div>
  )
}

export function MapControls({ map, layersOpen, onLayersOpen, courseUp, gps, actions, ...layers }) {
  const anchor = useRef(null)
  const { fix, course, locating, followVessel } = gps
  useEffect(() => {
    if (!layersOpen) return undefined
    const onPointerDown = (event) => { if (!anchor.current.contains(event.target)) onLayersOpen(false) }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [layersOpen, onLayersOpen])

  const locateLabel = fix ? 'Center on your boat' : 'Find your position'
  return (
    <div className="map-controls">
      <div className="control-group" ref={anchor}>
        <button type="button" className="map-btn" aria-label="Chart style and key" aria-expanded={layersOpen} aria-controls="layers-panel" title="Chart style" onClick={() => onLayersOpen(!layersOpen)}>
          <Icon name="layers" />
        </button>
        {layersOpen && <LayersPanel {...layers} onClose={() => onLayersOpen(false)} />}
      </div>
      <div className="control-group">
        <button type="button" className={`map-btn${courseUp ? ' is-on' : ''}`} aria-pressed={courseUp} aria-label={courseUp ? 'Turn chart north-up' : 'Turn chart with your course'} title={courseUp ? `Course-up${course != null ? ` · COG ${formatBearing(course)}` : ''}` : 'North-up'} onClick={actions.toggleCourseUp}>
          <Icon name="compass" className="compass" />
        </button>
        <button type="button" className={`map-btn${fix && followVessel ? ' is-on' : ''}`} aria-label={locateLabel} title={locateLabel} onClick={actions.locate}>
          <Icon name="locate" busy={locating && !fix} />
        </button>
      </div>
      <div className="control-group">
        <button type="button" className="map-btn" aria-label="Zoom in" onClick={() => map.current.zoomIn()}><Icon name="plus" /></button>
        <button type="button" className="map-btn" aria-label="Zoom out" onClick={() => map.current.zoomOut()}><Icon name="minus" /></button>
      </div>
    </div>
  )
}

function Card({ id, badge, title, subtitle, closeLabel, onClose, className = 'context-card', children }) {
  return (
    <section className={`hud-card ${className}`} aria-labelledby={id}>
      <div className="cc-head">
        {badge}
        <div className="cc-title">
          <h2 id={id}>{title}</h2>
          <p>{subtitle}</p>
        </div>
        <IconButton icon="x" small label={closeLabel} onClick={onClose} />
      </div>
      {children}
    </section>
  )
}

export function MarkerCard({ marker, fix, sharing, actions }) {
  return (
    <Card id="selected-marker-title" badge={<MarkerBadge type={marker.type} size={36} />} title={marker.name} subtitle={marker.depth ? `${marker.type} · ${marker.depth} ft` : marker.type} closeLabel="Close marker details" onClose={actions.clearSelection}>
      <p className="cc-meta num">
        {formatLatLon(marker.coords)}
        {fix && <><br />{formatDistance(distanceMeters(fix.coords, marker.coords))} away · bearing {formatBearing(bearingDegrees(fix.coords, marker.coords))}T</>}
      </p>
      <div className="cc-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => actions.sendMarker(marker)} disabled={sharing}><Icon name="share" size={16} busy={sharing} />Send</button>
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => actions.startRoute(marker.id)}><Icon name="route" size={16} />Create route</button>
        <button type="button" className="btn btn-quiet btn-sm" onClick={() => actions.editPoint('marker', marker.id)}><Icon name="edit" size={16} />Edit</button>
      </div>
    </Card>
  )
}

export function RouteCard({ route, markerById, sharing, actions }) {
  return (
    <Card id="selected-route-title" badge={<Badge kind="route" icon="route" size={36} />} title={routeName(route, markerById)} subtitle={`${plural(route.markerIds.length, 'stop')} · ${formatDistance(pathLengthMeters(route.points))}`} closeLabel="Close route details" onClose={actions.clearSelection}>
      <div className="cc-actions">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => actions.sendRoute(route)} disabled={sharing}><Icon name="share" size={16} busy={sharing} />Send route</button>
        <button type="button" className="btn btn-danger-quiet btn-sm" onClick={() => actions.deleteRoute(route.id)}><Icon name="trash" size={16} />Delete route</button>
      </div>
    </Card>
  )
}

export function DepthReport({ markers, actions }) {
  const points = markers.filter((marker) => marker.depth).sort((a, b) => a.depth - b.depth)
  const deepest = points.at(-1)?.depth
  return (
    <Card id="depth-title" className="depth-panel" badge={<Badge kind="depth" icon="depth" size={36} />} title="Depth report" subtitle={points.length ? `${plural(points.length, 'marker')}, shallowest first` : 'No depths recorded yet'} closeLabel="Close depth report" onClose={actions.toggleDepthReport}>
      {points.length ? (
        <ul className="depth-bars">
          {points.map(({ id, name, depth }) => (
            <li key={id}>
              <button type="button" className="depth-row" onClick={() => actions.focusMarker(id)}>
                <span className="depth-name">{name}</span>
                <span className="depth-track" aria-hidden="true"><i style={{ width: `${Math.max(6, depth / deepest * 100)}%` }} /></span>
                <span className="depth-value num">{depth} ft</span>
              </button>
            </li>
          ))}
        </ul>
      ) : <p className="empty">Add a depth when you save or edit a marker to build this report.</p>}
      <p className="fine">Depths are the ones you entered for each marker, not charted soundings.</p>
    </Card>
  )
}
