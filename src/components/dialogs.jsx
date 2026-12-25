import { Dialog } from './Dialog.jsx'
import { Icon } from './Icon.jsx'
import { Badge, IconButton, MarkerBadge, ToastRegion } from './ui.jsx'
import { MARKER_TYPES, countNavigation, describeCounts } from '../lib/data.js'
import { formatLatLon } from '../lib/geo.js'

function DialogHead({ id, title, closeLabel, onClose }) {
  return (
    <header className="dialog-head">
      <h2 id={id}>{title}</h2>
      <IconButton icon="x" label={closeLabel} onClick={onClose} />
    </header>
  )
}

/** `error` shows under the field. Fields whose message sits elsewhere pass `invalid` and `describedBy`. */
function Field({ id, label, error, invalid = Boolean(error), describedBy = error && `${id}-error`, ...input }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} autoComplete="off" aria-invalid={invalid} aria-describedby={describedBy} {...input} />
      {error && <p className="field-error" id={`${id}-error`}>{error}</p>}
    </div>
  )
}

const sourceLabel = (source, fix) => ({
  position: `Your position${fix?.accuracy ? ` · ±${Math.round(fix.accuracy)} m` : ''}`,
  'manual-position': 'Your position (set by hand)',
  center: 'Middle of the chart. Pick on chart to place it exactly.',
  chart: 'Picked on the chart',
  manual: 'From the coordinates you entered',
  saved: 'Saved location',
}[source])

export function PointDialog({ points, fix, onDelete, toast, onDismissToast }) {
  const { draft, draftOpen, updateDraft, updateCoordText } = points
  const isDestination = draft?.kind === 'destination'
  const errors = draft?.errors
  return (
    <Dialog open={draftOpen} onClose={points.closeDraft} labelledBy="point-title" className="modal point-dialog">
      {draftOpen && (
        <form className="dialog-body" onSubmit={points.saveDraft} noValidate>
          <DialogHead id="point-title" title={isDestination ? (draft.id ? 'Edit destination' : 'Where are you going?') : (draft.id ? 'Edit this spot' : 'Mark this water')} closeLabel="Close without saving" onClose={points.closeDraft} />

          <Field id="point-name" label="Name" error={errors.name} data-autofocus={draft.id ? undefined : ''} value={draft.name} onChange={(event) => updateDraft({ name: event.target.value })} placeholder={isDestination ? 'e.g. North Channel' : 'e.g. Productive reef'} maxLength={80} enterKeyHint="done" />

          {!isDestination && (
            <div className="field-row">
              <div className="field">
                <label htmlFor="point-type">Type</label>
                <select id="point-type" value={draft.type} onChange={(event) => updateDraft({ type: event.target.value })}>
                  {MARKER_TYPES.map((type) => <option key={type.value}>{type.value}</option>)}
                </select>
              </div>
              <Field id="point-depth" label="Depth (ft)" invalid={Boolean(errors.depth)} describedBy={errors.depth && 'point-depth-error'} inputMode="decimal" value={draft.depth} onChange={(event) => updateDraft({ depth: event.target.value })} placeholder="Optional" />
              {errors.depth && <p className="field-error field-row-error" id="point-depth-error">{errors.depth}</p>}
            </div>
          )}

          <fieldset className="field location-field">
            <legend>Location</legend>
            <div className="location-summary">
              {isDestination ? <Badge kind="destination" icon="flag" /> : <MarkerBadge type={draft.type} />}
              <div>
                <span className="num">{formatLatLon(draft.coords)}</span>
                <small>{sourceLabel(draft.source, fix)}</small>
              </div>
            </div>
            <div className="location-actions">
              <button type="button" className="btn btn-secondary btn-sm" onClick={points.pickDraftOnChart}><Icon name="crosshair" size={16} />Pick on chart</button>
              <button type="button" className="btn btn-secondary btn-sm" onClick={points.fillBoatPosition} disabled={draft.awaitingFix}><Icon name="locate" size={16} busy={draft.awaitingFix} />{draft.awaitingFix ? 'Finding…' : 'My position'}</button>
              <button type="button" className={`btn btn-secondary btn-sm${draft.manualOpen ? ' is-on' : ''}`} aria-expanded={draft.manualOpen} aria-controls="point-coords" onClick={points.toggleManualCoords}><Icon name="globe" size={16} />Coordinates</button>
            </div>
            {draft.manualOpen && (
              <div id="point-coords" className="coords-entry">
                <div className="field-row">
                  <Field id="point-lat" label="Latitude" invalid={Boolean(errors.coords)} describedBy="point-coords-hint" value={draft.latText} placeholder="27.6448 or 27 38.69 N" spellCheck={false}
                    onChange={(event) => updateCoordText('lat', event.target.value, { allowPair: /^insertFrom(Paste|Drop)$/.test(event.nativeEvent.inputType) })}
                    onBlur={(event) => updateCoordText('lat', event.target.value, { allowPair: true })} />
                  <Field id="point-lon" label="Longitude" invalid={Boolean(errors.coords)} describedBy="point-coords-hint" value={draft.lonText} placeholder="-82.5691 or 82 34.15 W" spellCheck={false}
                    onChange={(event) => updateCoordText('lon', event.target.value)} />
                </div>
                <p className="field-hint" id="point-coords-hint">Decimal degrees or degrees and minutes. Use S and W, or a minus sign, for south and west. You can paste “lat, lon” into Latitude.</p>
              </div>
            )}
            {errors.coords && <p className="field-error">{errors.coords}</p>}
          </fieldset>

          <footer className="dialog-foot">
            {draft.id && <button type="button" className="btn btn-danger-quiet" onClick={onDelete}><Icon name="trash" size={17} />Delete</button>}
            <button type="button" className="btn btn-quiet" onClick={points.closeDraft}>Cancel</button>
            <button type="submit" className="btn btn-primary">{draft.id ? 'Save changes' : `Save ${draft.kind}`}</button>
          </footer>
        </form>
      )}
      <ToastRegion toast={toast} onDismiss={onDismissToast} />
    </Dialog>
  )
}

export function ImportDialog({ request, data, onApply, onCancel, toast, onDismissToast }) {
  const fromLink = request?.source === 'link'
  return (
    <Dialog open={Boolean(request)} onClose={onCancel} labelledBy="import-title" className="modal">
      {request && (
        <div className="dialog-body">
          <DialogHead id="import-title" title={fromLink ? 'Add these shared points?' : 'Open this backup?'} closeLabel="Cancel" onClose={onCancel} />
          {/* Someone else's link only ever adds. Replacing everything is a restore, so it's offered for backup files only. */}
          {fromLink ? (
            <p className="dialog-text">This link has <strong>{describeCounts(request.counts)}</strong>. They’ll be added to your chart, and everything you already have stays.</p>
          ) : (
            <>
              <p className="dialog-text">This backup has <strong>{describeCounts(request.counts)}</strong>. This device has {describeCounts(countNavigation(data))}.</p>
              <p className="dialog-text subtle">Adding keeps everything you have. Replacing deletes what’s on this device first.</p>
            </>
          )}
          <footer className="dialog-foot stacked">
            <button type="button" className="btn btn-primary btn-lg" data-autofocus onClick={() => onApply(request, 'merge')}>Add to my chart</button>
            {!fromLink && <button type="button" className="btn btn-danger-quiet" onClick={() => onApply(request, 'replace')}>Replace with this backup</button>}
            <button type="button" className="btn btn-quiet" onClick={onCancel}>Cancel</button>
          </footer>
        </div>
      )}
      <ToastRegion toast={toast} onDismiss={onDismissToast} />
    </Dialog>
  )
}

export function ShareDialog({ link, onCopy, onShare, onClose, toast, onDismissToast }) {
  return (
    <Dialog open={Boolean(link)} onClose={onClose} labelledBy="share-title" className="modal">
      {link && (
        <div className="dialog-body">
          <DialogHead id="share-title" title="Send this link" closeLabel="Close" onClose={onClose} />
          <p className="dialog-text">Paste it into a text or email. Opening it adds <strong>{link.summary}</strong> to their chart.</p>
          {link.notes && <p className="dialog-text subtle">{link.notes}</p>}
          <textarea className="share-text num" readOnly value={link.url} onFocus={(event) => event.currentTarget.select()} aria-label="Link to send" />
          <footer className="dialog-foot">
            {typeof navigator.share === 'function' && <button type="button" className="btn btn-secondary" onClick={onShare}><Icon name="share" size={17} />Share…</button>}
            <button type="button" className="btn btn-primary" data-autofocus onClick={onCopy}><Icon name="copy" size={17} />Copy link</button>
          </footer>
        </div>
      )}
      <ToastRegion toast={toast} onDismiss={onDismissToast} />
    </Dialog>
  )
}
