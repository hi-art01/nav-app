import { useCallback, useEffect, useRef, useState } from 'react'

export function useToast() {
  const [toast, setToast] = useState(null)
  const timer = useRef(null)
  const shown = useRef(null) // the toast on screen, for folding repeated deletes

  const notify = useCallback((message, { tone = 'info', action = null, duration } = {}) => {
    clearTimeout(timer.current)
    const previous = shown.current
    let text = message
    let finalAction = action
    // A second delete while Undo is still showing folds both into one Undo. After
    // a delete the next row's delete button slides under the finger, so a double
    // tap shouldn't cost the first item. Newest is restored first so positions hold.
    if (action?.undo && previous?.action?.undo) {
      const count = (previous.action.count || 1) + 1
      finalAction = { ...action, count, run: () => { action.run(); previous.action.run() } }
      text = `Deleted ${count} items`
    }
    const next = { id: `${Date.now()}-${Math.random()}`, message: text, tone, action: finalAction }
    shown.current = next
    setToast(next)
    timer.current = setTimeout(() => {
      shown.current = null
      setToast(null)
    }, duration ?? (finalAction?.undo ? 10000 : finalAction || tone === 'error' ? 7000 : 4000))
  }, [])

  const dismissToast = useCallback(() => {
    clearTimeout(timer.current)
    shown.current = null
    setToast(null)
  }, [])

  useEffect(() => () => clearTimeout(timer.current), [])
  return { toast, notify, dismissToast }
}
