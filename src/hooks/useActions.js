import { useLayoutEffect, useRef, useState } from 'react'

/**
 * Gives a set of functions a fixed identity while each call still runs the
 * latest version. Leaflet and GPS callbacks can hold on to them for good, and
 * memoized components don't re-render because a handler was re-created.
 */
export function useActions(latest) {
  const current = useRef(latest)
  useLayoutEffect(() => { current.current = latest })
  const [actions] = useState(() => Object.fromEntries(
    Object.keys(latest).map((name) => [name, (...args) => current.current[name](...args)]),
  ))
  return actions
}
