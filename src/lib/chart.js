import L from 'leaflet'
import { iconMarkup } from './icons.js'
import { markerTypeMeta } from './data.js'

const NOAA_EXPORT_URL = 'https://gis.charttools.noaa.gov/arcgis/rest/services/MCS/NOAAChartDisplay/MapServer/exts/MaritimeChartService/MapServer/export'
const ESRI_IMAGERY_URL = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'

export const CHART_STYLES = [
  { id: 'satellite', label: 'Satellite', description: 'Esri satellite imagery of the water and shoreline.' },
  { id: 'nautical', label: 'Depth chart', description: 'NOAA soundings and depth contours. Zoom in for more numbers.' },
  { id: 'enc', label: 'NOAA ENC', description: 'Official electronic navigational chart: buoys, lights, channels and soundings.' },
]

/** ArcGIS Maritime Chart Service reads sounding units from display_params. */
function displayParams(units) {
  return JSON.stringify({
    ECDISParameters: {
      DynamicParameters: { Parameter: [{ name: 'DisplayDepthUnits', value: units === 'meters' ? 1 : 2 }] },
    },
  })
}

/**
 * NOAA chart tiles rendered on demand by the Maritime Chart Service.
 * 512px tiles cut the request count by four; on high-density screens the
 * image is requested at 2× with a matching dpi so soundings stay sharp
 * without shrinking.
 */
export function createNoaaLayer({ style, units, onError }) {
  const layers = style === 'enc' ? 'show:0,1,2,3,4,5,6,7' : 'show:2'
  const scale = Math.min(2, Math.max(1, Math.round(window.devicePixelRatio || 1)))
  const NoaaLayer = L.GridLayer.extend({
    createTile(coords, done) {
      const tile = document.createElement('img')
      tile.alt = ''
      tile.setAttribute('role', 'presentation')
      tile.decoding = 'async'
      const size = this.getTileSize()
      const map = this._map
      const northWest = map.options.crs.project(map.unproject(coords.scaleBy(size), coords.z))
      const southEast = map.options.crs.project(map.unproject(coords.add([1, 1]).scaleBy(size), coords.z))
      const params = new URLSearchParams({
        bbox: `${northWest.x},${southEast.y},${southEast.x},${northWest.y}`,
        bboxSR: '3857',
        imageSR: '3857',
        size: `${size.x * scale},${size.y * scale}`,
        dpi: String(96 * scale),
        format: 'png32',
        transparent: 'false',
        layers,
        f: 'image',
        display_params: displayParams(units),
      })
      tile.onload = () => done(null, tile)
      tile.onerror = () => done(new Error('NOAA chart export failed'), tile)
      tile.src = `${NOAA_EXPORT_URL}?${params}`
      return tile
    },
  })
  const layer = new NoaaLayer({ tileSize: 512, maxZoom: 19, updateWhenIdle: true, keepBuffer: 2, attribution: 'NOAA Office of Coast Survey' })
  let reported = false
  layer.on('tileerror', () => {
    if (reported) return
    reported = true
    onError?.()
  })
  return layer
}

export function createSatelliteLayer({ onError } = {}) {
  const layer = L.tileLayer(ESRI_IMAGERY_URL, { maxZoom: 19, attribution: 'Imagery © Esri' })
  let reported = false
  layer.on('tileerror', () => {
    if (reported) return
    reported = true
    onError?.()
  })
  return layer
}

// ── Map symbols ─────────────────────────────────────────────────────────────

export function markerIcon(type, { selected = false, inRoute = false } = {}) {
  const meta = markerTypeMeta(type)
  return L.divIcon({
    className: `map-pin pin-${meta.key}${selected ? ' is-selected' : ''}${inRoute ? ' in-route' : ''}`,
    html: `<span class="pin-dot">${iconMarkup(meta.icon, { size: 16, strokeWidth: 2 })}</span>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  })
}

export function destinationIcon({ active = false } = {}) {
  return L.divIcon({
    className: `map-pin pin-destination${active ? ' is-active' : ''}`,
    html: `<span class="pin-dot">${iconMarkup('flag', { size: 16, strokeWidth: 2 })}</span>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
  })
}

export function vesselIcon(heading) {
  return L.divIcon({
    className: 'vessel-pin',
    html: `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 28 28" style="transform:rotate(${heading}deg)"><polygon points="14,2 23,26 14,20 5,26" fill="#e7fffb" stroke="#001a17" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  })
}

/** A text-only label element, so names from share links never render as HTML. */
export function textLabel(text) {
  const element = document.createElement('span')
  element.textContent = text
  return element
}
