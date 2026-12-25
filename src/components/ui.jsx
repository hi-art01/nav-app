import { useEffect, useState } from 'react'
import { Icon } from './Icon.jsx'
import { markerTypeMeta } from '../lib/data.js'
import { formatBearing, formatClock, formatDistance, formatDuration, formatSpeed } from '../lib/geo.js'

export function IconButton({ icon, label, small = false, danger = false, ...rest }) {
  return (
    <button type="button" className={`icon-btn${small ? ' sm' : ''}${danger ? ' danger' : ''}`} aria-label={label} {...rest}>
      <Icon name={icon} size={small ? 18 : 20} />
    </button>
  )
}

export function Badge({ kind, icon, size = 32 }) {
  return <span className={`type-badge type-${kind}`} style={{ width: size, height: size }}><Icon name={icon} size={Math.round(size * 0.55)} strokeWidth={2} /></span>
}

export function MarkerBadge({ type, size }) {
  const meta = markerTypeMeta(type)
  return <Badge kind={meta.key} icon={meta.icon} size={size} />
}

export function Segmented({ name, label, options, value, onChange, small = false }) {
  return (
    <fieldset className={`segmented${small ? ' segmented-sm' : ''}`}>
      <legend className="sr-only">{label}</legend>
      {options.map((option) => (
        <label key={option.id} className="segment">
          <input type="radio" name={name} value={option.id} checked={value === option.id} onChange={() => onChange(option.id)} />
          <span>{option.label}</span>
        </label>
      ))}
    </fieldset>
  )
}

/** Time since a trip began. Ticks on its own so nothing around it re-renders. */
export function TripClock({ since }) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return <span className="num">{formatClock(now - since)}</span>
}

/** Distance, bearing, speed and ETA. The unit is set smaller, like an instrument. */
export function Readout({ nav, className }) {
  const items = [
    ['Distance', ...formatDistance(nav.distance).split(' ')],
    ['Bearing', formatBearing(nav.bearing), 'T'],
    ['Speed', ...formatSpeed(nav.speed).split(' ')],
    ['ETA', formatDuration(nav.eta)],
  ]
  return (
    <dl className={className}>
      {items.map(([label, value, unit]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd className="num">{value}{unit && <span className="unit"> {unit}</span>}</dd>
        </div>
      ))}
    </dl>
  )
}

export function TripButton({ recording, acquiring, hasDestination, actions, className }) {
  const [icon, label] = recording ? ['stop', 'End trip'] : hasDestination ? ['play', 'Start trip'] : ['flag', 'Choose destination']
  return (
    <button type="button" className={`btn btn-primary ${className}${recording ? ' is-recording' : ''}`} onClick={recording ? actions.stopTrip : actions.startTrip} disabled={acquiring}>
      <Icon name={icon} size={18} busy={acquiring} />
      <span>{acquiring ? 'Getting GPS fix…' : label}</span>
    </button>
  )
}

export function ToastRegion({ toast, onDismiss }) {
  return (
    <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">
      {toast && (
        <div key={toast.id} className={`toast tone-${toast.tone}`}>
          <span className="toast-message">{toast.message}</span>
          {toast.action && (
            <button type="button" className="toast-action" onClick={() => { toast.action.run(); onDismiss() }}>
              <Icon name={toast.action.icon || 'undo'} size={16} />{toast.action.label}
            </button>
          )}
          <button type="button" className="toast-close" aria-label="Dismiss" onClick={onDismiss}><Icon name="x" size={16} /></button>
        </div>
      )}
    </div>
  )
}
