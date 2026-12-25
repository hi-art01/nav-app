import { createElement } from 'react'
import { ICONS } from '../lib/icons.js'

/** `busy` swaps the icon for a spinner while something is loading. */
export function Icon({ name, size = 20, strokeWidth = 1.8, className = '', busy = false, ...rest }) {
  return (
    <svg
      className={`icon ${busy ? 'spin' : ''} ${className}`}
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
      {ICONS[busy ? 'loader' : name].map(([tag, attributes], index) => createElement(tag, { key: index, ...attributes }))}
    </svg>
  )
}
