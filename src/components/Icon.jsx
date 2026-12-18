import { createElement } from 'react'
import { ICONS } from '../lib/icons.js'

export function Icon({ name, size = 20, strokeWidth = 1.8, className = '', ...rest }) {
  const parts = ICONS[name]
  if (!parts) return null
  return (
    <svg
      className={`icon ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {parts.map(([tag, attributes], index) => createElement(tag, { key: index, ...attributes }))}
    </svg>
  )
}
