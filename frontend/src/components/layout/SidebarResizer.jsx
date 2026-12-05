import React, { useRef } from 'react'

// Menu widths (px). Dragged narrower than SNAP_W it becomes the icon rail.
export const RAIL_W = 64
export const MIN_W = 200
export const MAX_W = 360
export const DEFAULT_W = 248
export const SNAP_W = 150
const STEP = 16 // arrow keys

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/**
 * The menu's right border, as a drag handle (wide windows only): drag it to
 * make the menu wider or narrower. Narrower than SNAP_W shows the icon rail,
 * and letting go there snaps to it; dragging the rail out opens the menu
 * again. Double-click collapses / expands; with focus, ← / → resize and
 * Enter collapses / expands.
 *
 *   width:     the open menu's width; collapsed: showing the icon rail
 *   live:      the width while dragging (null otherwise) - AppLayout lays out with it
 *   onLive(w): dragging moved; onDone({ width, collapsed }): let go
 */
const SidebarResizer = ({ width, collapsed, live, onLive, onDone, onToggle }) => {
  const start = useRef(null) // { x, w } while dragging
  const shown = live ?? (collapsed ? RAIL_W : width)

  const finish = (w) => {
    if (w < SNAP_W) onDone({ width, collapsed: true }) // keep the last open width for expanding
    else onDone({ width: clamp(w, MIN_W, MAX_W), collapsed: false })
  }

  const onPointerDown = (e) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    start.current = { x: e.clientX, w: shown }
    document.body.classList.add('sidebar-resizing')
    onLive(shown)
  }
  const onPointerMove = (e) => {
    if (!start.current) return
    onLive(clamp(start.current.w + e.clientX - start.current.x, RAIL_W, MAX_W))
  }
  const onPointerUp = () => {
    if (!start.current) return
    start.current = null
    document.body.classList.remove('sidebar-resizing')
    finish(live ?? shown)
  }

  const onKeyDown = (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      const next = collapsed
        ? (e.key === 'ArrowRight' ? MIN_W : RAIL_W)
        : width + (e.key === 'ArrowRight' ? STEP : -STEP)
      finish(next < MIN_W && !collapsed ? RAIL_W : next)
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      onToggle()
    }
  }

  return (
    <div
      className={`sidebar-resizer${live != null ? ' dragging' : ''}`}
      style={{ left: shown - 4 }}
      role="separator" aria-orientation="vertical" aria-label="Resize menu"
      aria-valuemin={RAIL_W} aria-valuemax={MAX_W} aria-valuenow={Math.round(shown)}
      tabIndex={0}
      title="Drag to resize · double-click to collapse"
      onPointerDown={onPointerDown} onPointerMove={onPointerMove}
      onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
      onDoubleClick={onToggle} onKeyDown={onKeyDown}
    />
  )
}

export default SidebarResizer
