import { useEffect, useRef } from 'react'

/**
 * Native <dialog> shown with showModal(): focus is contained, Escape closes it,
 * and the page behind becomes inert. Children mount only while open.
 */
export function Dialog({ open, onClose, labelledBy, className = '', children }) {
  const ref = useRef(null)
  // A click counts as "outside" only if the press also started on the backdrop,
  // so dragging a text selection out of an input doesn't close the dialog.
  const pressedBackdrop = useRef(false)

  useEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    if (open && !dialog.open) {
      dialog.showModal()
      dialog.querySelector('[data-autofocus]')?.focus()
    } else if (!open && dialog.open) {
      dialog.close()
    }
  }, [open])

  return (
    <dialog
      ref={ref}
      className={`dialog ${className}`.trim()}
      aria-labelledby={labelledBy}
      onCancel={(event) => { event.preventDefault(); onClose?.() }}
      onPointerDown={(event) => { pressedBackdrop.current = event.target === event.currentTarget }}
      onClick={(event) => {
        if (event.target === event.currentTarget && pressedBackdrop.current) onClose?.()
        pressedBackdrop.current = false
      }}
    >
      {open ? children : null}
    </dialog>
  )
}
