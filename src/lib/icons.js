// One authored icon family: 24px grid, round 1.8px strokes.
// Each icon is a list of [tag, attributes] so it can render as React or as
// markup for Leaflet's divIcons.

export const ICONS = {
  helm: [
    ['circle', { cx: 12, cy: 12, r: 6.5 }],
    ['circle', { cx: 12, cy: 12, r: 1.8 }],
    ['path', { d: 'M12 2v8.2M12 13.8V22M2 12h8.2M13.8 12H22M4.9 4.9l5.8 5.8M13.3 13.3l5.8 5.8M4.9 19.1l5.8-5.8M13.3 10.7l5.8-5.8' }],
  ],
  menu: [['path', { d: 'M4 7h16M4 12h16M4 17h16' }]],
  x: [['path', { d: 'M18 6 6 18M6 6l12 12' }]],
  plus: [['path', { d: 'M12 5v14M5 12h14' }]],
  minus: [['path', { d: 'M5 12h14' }]],
  check: [['path', { d: 'm5 12.5 4.5 4.5L19 7.5' }]],
  chevronDown: [['path', { d: 'm6 9 6 6 6-6' }]],
  play: [['path', { d: 'M7 4.8v14.4a.8.8 0 0 0 1.2.7l11.5-7.2a.8.8 0 0 0 0-1.4L8.2 4.1a.8.8 0 0 0-1.2.7Z', fill: 'currentColor' }]],
  stop: [['rect', { x: 6, y: 6, width: 12, height: 12, rx: 2, fill: 'currentColor' }]],
  loader: [['path', { d: 'M21 12a9 9 0 1 1-6.2-8.6' }]],
  layers: [
    ['path', { d: 'm12 3 9 4.5-9 4.5-9-4.5L12 3Z' }],
    ['path', { d: 'm3 12 9 4.5 9-4.5' }],
    ['path', { d: 'm3 16.5 9 4.5 9-4.5' }],
  ],
  compass: [
    ['circle', { cx: 12, cy: 12, r: 9.5 }],
    ['path', { d: 'M12 5.5 14.6 12h-5.2L12 5.5Z', fill: 'currentColor' }],
    ['path', { d: 'M9.4 12h5.2L12 18.5 9.4 12Z' }],
  ],
  locate: [
    ['circle', { cx: 12, cy: 12, r: 7 }],
    ['circle', { cx: 12, cy: 12, r: 2.6, fill: 'currentColor' }],
    ['path', { d: 'M12 2v3M12 19v3M2 12h3M19 12h3' }],
  ],
  crosshair: [
    ['circle', { cx: 12, cy: 12, r: 8.5 }],
    ['path', { d: 'M12 1.5v6M12 16.5v6M1.5 12h6M16.5 12h6' }],
  ],
  pin: [
    ['path', { d: 'M19 10c0 4.8-5.2 9.6-6.4 10.7a.9.9 0 0 1-1.2 0C10.2 19.6 5 14.8 5 10a7 7 0 0 1 14 0Z' }],
    ['circle', { cx: 12, cy: 10, r: 2.5 }],
  ],
  flag: [['path', { d: 'M5.5 21V4M5.5 4.5h11.8a.6.6 0 0 1 .5.9L15.5 9l2.3 3.6a.6.6 0 0 1-.5.9H5.5' }]],
  fish: [
    ['path', { d: 'M6.5 12c2.2-3.6 5.2-5.5 8.5-5.5 3.1 0 5.6 2.2 6.8 5.5-1.2 3.3-3.7 5.5-6.8 5.5-3.3 0-6.3-1.9-8.5-5.5Z' }],
    ['path', { d: 'M6.5 12 2.2 8.2v7.6L6.5 12Z' }],
    ['circle', { cx: 16.6, cy: 11, r: 0.9, fill: 'currentColor' }],
  ],
  buoy: [
    ['path', { d: 'M12 2.8V7' }],
    ['path', { d: 'M9 7h6l1.6 9H7.4L9 7Z' }],
    ['path', { d: 'M8.3 11.5h7.4' }],
    ['path', { d: 'M3 20c1.6 0 1.6-1.2 3-1.2s1.5 1.2 3 1.2 1.5-1.2 3-1.2 1.5 1.2 3 1.2 1.5-1.2 3-1.2 1.4 1.2 3 1.2' }],
  ],
  alert: [
    ['path', { d: 'M10.3 4.1 2.6 17.5A2 2 0 0 0 4.3 20.5h15.4a2 2 0 0 0 1.7-3L13.7 4.1a2 2 0 0 0-3.4 0Z' }],
    ['path', { d: 'M12 9.5v4' }],
    ['circle', { cx: 12, cy: 16.9, r: 0.6, fill: 'currentColor' }],
  ],
  anchor: [
    ['circle', { cx: 12, cy: 5, r: 2.5 }],
    ['path', { d: 'M12 7.5V21' }],
    ['path', { d: 'M8 11h8' }],
    ['path', { d: 'M4.5 13.5a7.5 7.5 0 0 0 15 0' }],
    ['path', { d: 'm3 15 1.5-1.5L6 15M18 15l1.5-1.5L21 15' }],
  ],
  edit: [
    ['path', { d: 'M4 20h4L18.6 9.4a2.1 2.1 0 0 0-3-3L5 17v3Z' }],
    ['path', { d: 'm13.8 8.2 2 2' }],
  ],
  trash: [
    ['path', { d: 'M4 7h16M9.5 7V4.8h5V7M6.2 7l.9 12.2a1.5 1.5 0 0 0 1.5 1.3h6.8a1.5 1.5 0 0 0 1.5-1.3L17.8 7' }],
    ['path', { d: 'M10 11v5.5M14 11v5.5' }],
  ],
  download: [['path', { d: 'M12 3.5v11M7.5 10.5 12 15l4.5-4.5M4.5 20.5h15' }]],
  upload: [['path', { d: 'M12 15V4M7.5 8.5 12 4l4.5 4.5M4.5 20.5h15' }]],
  share: [
    ['circle', { cx: 18, cy: 5.5, r: 2.5 }],
    ['circle', { cx: 6, cy: 12, r: 2.5 }],
    ['circle', { cx: 18, cy: 18.5, r: 2.5 }],
    ['path', { d: 'm8.3 13.3 7.4 4M15.7 6.8l-7.4 4' }],
  ],
  copy: [
    ['rect', { x: 8.5, y: 8.5, width: 12, height: 12, rx: 2.5 }],
    ['path', { d: 'M15.5 8.5V6A2.5 2.5 0 0 0 13 3.5H6A2.5 2.5 0 0 0 3.5 6v7A2.5 2.5 0 0 0 6 15.5h2.5' }],
  ],
  route: [
    ['circle', { cx: 6, cy: 18.5, r: 2.5 }],
    ['circle', { cx: 18, cy: 5.5, r: 2.5 }],
    ['path', { d: 'M8.5 18.5h8a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7h8' }],
  ],
  // Soundings hanging from the waterline: the depth report.
  depth: [['path', { d: 'M3 4.5h18M6 4.5v6M10 4.5v12M14 4.5v8M18 4.5v15' }]],
  move: [['path', { d: 'M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3' }]],
  search: [
    ['circle', { cx: 11, cy: 11, r: 6.5 }],
    ['path', { d: 'm16 16 4.5 4.5' }],
  ],
  undo: [['path', { d: 'M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11' }]],
  // Graticule: typed latitude and longitude.
  globe: [
    ['circle', { cx: 12, cy: 12, r: 9 }],
    ['path', { d: 'M3.5 9h17M3.5 15h17' }],
    ['path', { d: 'M12 3c-2.4 2.5-3.6 5.5-3.6 9s1.2 6.5 3.6 9c2.4-2.5 3.6-5.5 3.6-9S14.4 5.5 12 3Z' }],
  ],
}

const escapeAttribute = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** SVG markup for Leaflet divIcons. Built only from the static table above. */
export function iconMarkup(name, { size = 18, strokeWidth = 1.8 } = {}) {
  const parts = ICONS[name] || []
  const body = parts.map(([tag, attributes]) => `<${tag} ${Object.entries(attributes).map(([key, value]) => `${key}="${escapeAttribute(value)}"`).join(' ')}/>`).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`
}
