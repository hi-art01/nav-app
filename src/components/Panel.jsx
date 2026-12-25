import { memo, useMemo, useState } from 'react'
import { Icon } from './Icon.jsx'
import { Badge, IconButton, MarkerBadge, Readout, TripButton, TripClock } from './ui.jsx'
import { plural, routeName } from '../lib/data.js'
import { distanceMeters, formatDistance, formatDuration, formatLatLon, pathLengthMeters } from '../lib/geo.js'

const RECENT_TRIPS_SHOWN = 3
const tripDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const dayFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })
const timeOfDay = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })

// `onAdd` puts an Add button in the header on desktop. In the phone sheet the
// header stays a clean accordion row and the button sits under the list instead.
// An empty section shows its own Add button, so neither appears until there's a list.
function PanelSection({ id, title, count, onAdd, addLabel, collapsible, open, onToggle, children }) {
  const headingId = `${id}-heading`
  const heading = <><span>{title}</span>{' '}{count != null && <span className="count">{count}</span>}</>
  return (
    <section className={`panel-section${collapsible ? ' is-collapsible' : ''}`} aria-labelledby={headingId}>
      <div className="section-head">
        <h2 className="section-title" id={collapsible ? undefined : headingId}>
          {collapsible ? (
            <button id={headingId} type="button" className="section-toggle" aria-expanded={open} onClick={onToggle}>
              {heading}<Icon name="chevronDown" size={18} className="chev" />
            </button>
          ) : heading}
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

// Rows are memoized: during a trip only the ones whose distance text changed re-render.
const PointRow = memo(function PointRow({ kind, id, name, type, meta, active, actions }) {
  return (
    <li className={`item${active ? ' is-active' : ''}`}>
      <button type="button" className="item-main" aria-current={active ? 'true' : undefined} onClick={() => kind === 'marker' ? actions.focusMarker(id) : actions.selectDestination(id)}>
        {kind === 'marker' ? <MarkerBadge type={type} /> : <Badge kind="destination" icon="flag" />}
        <span className="item-text">
          <span className="item-title">{name}</span>
          <span className="item-meta">{meta}</span>
        </span>
      </button>
      <div className="item-actions">
        <IconButton icon="edit" small label={`Edit or delete ${name}`} title="Edit" onClick={() => actions.editPoint(kind, id)} />
      </div>
    </li>
  )
})

const TripRow = memo(function TripRow({ trip, live, actions }) {
  const date = tripDate.format(trip.createdAt)
  const endedAt = trip.endedAt ?? trip.updatedAt
  return (
    <li className="trip-row">
      <span className="trip-date">{date}</span>
      <span className="trip-meta num">{formatDistance(pathLengthMeters(trip.points))}{!live && endedAt ? ` · ${formatDuration((endedAt - trip.createdAt) / 1000)}` : ''}</span>
      {live ? <span className="trip-live">Recording</span> : (
        <IconButton icon="trash" small danger label={`Delete trip from ${date}`} onClick={() => actions.deleteTrip(trip.id)} />
      )}
    </li>
  )
})

function Voyage({ variant, data, gps, actions }) {
  const [showAllTrips, setShowAllTrips] = useState(false)
  const { trips, activeDestination, activeTrip, recording } = data
  const { fix, nav, locating, acquiring } = gps
  const destinationId = activeDestination?.id
  const logged = useMemo(() => trips.filter((trip) => trip.destinationId === destinationId).sort((a, b) => b.createdAt - a.createdAt), [trips, destinationId])

  return (
    <section className="voyage" aria-labelledby={`${variant}-voyage-title`}>
      <div className="voyage-head">
        <span className={`voyage-icon${activeDestination ? '' : ' is-empty'}`}><Icon name="flag" /></span>
        <div className="voyage-text">
          <h2 className="voyage-title" id={`${variant}-voyage-title`}>{activeDestination ? activeDestination.name : 'No destination set'}</h2>
          <p className="voyage-sub">
            {recording && activeTrip ? (
              <><span className="rec-dot" aria-hidden="true" />Recording · <TripClock since={activeTrip.createdAt} /> · <span className="num">{formatDistance(pathLengthMeters(activeTrip.points))}</span></>
            ) : activeDestination ? (
              logged.length ? `${plural(logged.length, 'trip')} · ${formatDistance(logged.reduce((total, trip) => total + pathLengthMeters(trip.points), 0))} logged` : 'No trips recorded yet'
            ) : 'Choose where you’re headed to see distance, bearing and ETA.'}
          </p>
        </div>
        {activeDestination && !recording && (
          <IconButton icon="x" small label={`Stop navigating to ${activeDestination.name}`} title="Clear destination" onClick={actions.clearDestination} />
        )}
      </div>

      {/* Empty readings say nothing until there's a position, so show the way to get one instead. */}
      {nav && <Readout nav={nav} className="readout" />}
      {activeDestination && !fix && (
        <p className="voyage-hint">
          <button type="button" className="link-btn" onClick={actions.locate} disabled={locating}>{locating ? 'Finding your position…' : 'Find your position'}</button> to see distance, bearing and ETA.
        </p>
      )}

      <TripButton recording={recording} acquiring={acquiring} hasDestination={Boolean(activeDestination)} actions={actions} className="btn-lg btn-block" />

      {logged.length > 0 && (
        <div className="trip-list">
          <h3 className="subhead">Recorded trips</h3>
          <ul className="item-list compact">
            {(showAllTrips ? logged : logged.slice(0, RECENT_TRIPS_SHOWN)).map((trip) => <TripRow key={trip.id} trip={trip} live={trip === activeTrip} actions={actions} />)}
          </ul>
          {logged.length > RECENT_TRIPS_SHOWN && (
            <button type="button" className="btn btn-quiet btn-sm trips-toggle" aria-expanded={showAllTrips} onClick={() => setShowAllTrips((all) => !all)}>
              {showAllTrips ? 'Show recent trips only' : `Show all ${logged.length} trips`}
            </button>
          )}
        </div>
      )}
    </section>
  )
}

function GpsFooter({ fix, live, locating, actions }) {
  const label = !fix ? (locating ? 'Finding your position…' : 'No position yet')
    : fix.manual ? 'Position set by hand'
      : live ? `GPS ±${Math.round(fix.accuracy ?? 0)} m` : `Last fix at ${timeOfDay.format(fix.time)}`
  const dot = !fix ? '' : fix.manual ? ' is-manual' : live ? ' is-live' : ' is-stale'
  return (
    <footer className="panel-footer">
      <span className={`gps-dot${dot}`} aria-hidden="true" />
      <div className="gps-text">
        <strong>{label}</strong>
        {fix ? <span className="num">{formatLatLon(fix.coords)}</span> : <span className="gps-hint">{navigator.geolocation ? 'Use the locate button to find your boat' : 'GPS isn’t available in this browser'}</span>}
      </div>
      <button type="button" className="btn btn-quiet btn-sm" onClick={actions.startManualPosition} title="Place your boat on the chart by hand">
        <Icon name="move" size={16} />Set
      </button>
    </footer>
  )
}

/** The desktop sidebar, and on phones the contents of the menu sheet. */
export function Panel({ variant, openSection, onToggleSection, data, gps, selectedMarkerId, selectedRouteId, depthPanelOpen, sharing, lastBackupAt, actions }) {
  const [filter, setFilter] = useState('')
  const { markers, destinations, trips, markerRoutes, activeDestinationId } = data
  const { fix } = gps
  const sheet = variant === 'sheet'
  const section = (id) => ({ id: `${variant}-${id}`, collapsible: sheet, open: openSection === id, onToggle: () => onToggleSection(id) })

  const tripCounts = useMemo(() => {
    const counts = new Map()
    trips.forEach((trip) => counts.set(trip.destinationId, (counts.get(trip.destinationId) || 0) + 1))
    return counts
  }, [trips])
  const away = (coords) => fix && formatDistance(distanceMeters(fix.coords, coords))
  const details = (...parts) => parts.filter(Boolean).join(' · ')
  const query = filter.trim().toLowerCase()
  const shownMarkers = query ? markers.filter((marker) => `${marker.name} ${marker.type}`.toLowerCase().includes(query)) : markers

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
        {sheet && <IconButton icon="x" label="Close menu" onClick={actions.closeMenu} />}
      </header>

      <Voyage variant={variant} data={data} gps={gps} actions={actions} />

      {/* With no destinations yet, the Choose destination button above is the way in. */}
      {destinations.length > 0 && (
        <PanelSection {...section('destinations')} title="Destinations" count={destinations.length} onAdd={() => actions.openNewPoint('destination')} addLabel="destination">
          <ul className="item-list">
            {destinations.map(({ id, name, coords }) => (
              <PointRow key={id} kind="destination" id={id} name={name} active={id === activeDestinationId} actions={actions}
                meta={details(id === activeDestinationId && 'Heading here', away(coords), plural(tripCounts.get(id) || 0, 'trip'))} />
            ))}
          </ul>
        </PanelSection>
      )}

      <PanelSection {...section('markers')} title="Markers" count={markers.length} onAdd={() => actions.openNewPoint('marker')} addLabel="marker">
        {markers.length > 6 && (
          <label className="search-field">
            <Icon name="search" size={17} />
            <span className="sr-only">Filter markers</span>
            <input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Filter by name or type" />
          </label>
        )}
        {!markers.length ? (
          <div className="empty">
            <p>Save fishing spots, pots, hazards and anchorages.</p>
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => actions.openNewPoint('marker')}><Icon name="pin" size={16} />Add marker</button>
          </div>
        ) : shownMarkers.length ? (
          <ul className="item-list">
            {shownMarkers.map(({ id, name, type, depth, coords }) => (
              <PointRow key={id} kind="marker" id={id} name={name} type={type} active={id === selectedMarkerId} actions={actions}
                meta={details(type, depth && `${depth} ft`, away(coords))} />
            ))}
          </ul>
        ) : <p className="empty">No markers match “{filter.trim()}”.</p>}
        {markers.some((marker) => marker.depth) && (
          <button type="button" className={`btn btn-secondary btn-sm section-extra${depthPanelOpen ? ' is-on' : ''}`} aria-pressed={depthPanelOpen} onClick={actions.toggleDepthReport}>
            <Icon name="depth" size={16} />Depth report
          </button>
        )}
      </PanelSection>

      {markerRoutes.length > 0 && (
        <PanelSection {...section('routes')} title="Marker routes" count={markerRoutes.length}>
          <ul className="item-list">
            {markerRoutes.map((route) => (
              <li key={route.id} className={`item${route.id === selectedRouteId ? ' is-active' : ''}`}>
                <button type="button" className="item-main" onClick={() => actions.focusRoute(route.id)}>
                  <Badge kind="route" icon="route" />
                  <span className="item-text">
                    <span className="item-title">{routeName(route, data.markerById)}</span>
                    <span className="item-meta">{plural(route.markerIds.length, 'stop')} · {formatDistance(pathLengthMeters(route.points))}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </PanelSection>
      )}

      <PanelSection {...section('data')} title="Share & backup">
        <button type="button" className="btn btn-secondary btn-block" onClick={actions.sendEverything} disabled={sharing}>
          <Icon name="share" size={17} busy={sharing} />Send your points
        </button>
        <div className="backup-actions">
          <button type="button" className="btn btn-quiet btn-sm" onClick={actions.exportBackup}><Icon name="download" size={16} />Save backup</button>
          <button type="button" className="btn btn-quiet btn-sm" onClick={actions.chooseBackup}><Icon name="upload" size={16} />Open backup</button>
        </div>
        <p className="fine storage-note">
          Saved on this device only. {lastBackupAt ? `Last backup ${dayFormat.format(lastBackupAt)}.` : 'No backup yet.'}
        </p>
      </PanelSection>

      <GpsFooter fix={fix} live={gps.live} locating={gps.locating} actions={actions} />
    </div>
  )
}
