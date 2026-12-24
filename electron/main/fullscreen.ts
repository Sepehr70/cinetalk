export interface Rectangle {
  x: number
  y: number
  width: number
  height: number
}

export interface Point {
  x: number
  y: number
}

/** Height of the bottom strip that reveals the controls in fullscreen, in DIP. */
export const BOTTOM_CONTROLS_ZONE = 100

/**
 * Hidden controls appear only after a cursor move inside the bottom strip.
 * A cursor parked in the strip without moving for longer than this does not
 * bring them up again.
 */
export const FULLSCREEN_CONTROLS_MOVE_WINDOW_MS = 2500

/** Older name kept for callers and tests. */
export const FULLSCREEN_CONTROLS_IDLE_MS = FULLSCREEN_CONTROLS_MOVE_WINDOW_MS

/** True when the cursor is inside the window and within `zone` px of its bottom edge. */
export function isCursorInBottomZone(
  point: Point,
  bounds: Rectangle,
  zone = BOTTOM_CONTROLS_ZONE
): boolean {
  return (
    point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y + bounds.height - zone &&
    point.y <= bounds.y + bounds.height
  )
}

/** Hidden controls show when the cursor has moved into the bottom strip recently. */
export function shouldRevealControls(
  point: Point,
  bounds: Rectangle,
  lastMoveAt: number,
  now: number,
  zone = BOTTOM_CONTROLS_ZONE,
  idleMs = FULLSCREEN_CONTROLS_MOVE_WINDOW_MS
): boolean {
  return isCursorInBottomZone(point, bounds, zone) && now - lastMoveAt <= idleMs
}

export interface ControlsVisibility {
  /** Whether the controls are on screen right now. */
  visible?: boolean
  /** Height of the visible controls bar, in DIP. */
  barHeight?: number
  /** Height of the strip that reveals hidden controls, in DIP. */
  revealZone?: number
  /** Time window for a move to count as "recent", in ms. */
  idleMs?: number
}

/**
 * Whether the fullscreen controls should be on screen now.
 *
 * Hidden controls come up when the cursor moves into the bottom strip. Visible
 * controls stay while the cursor rests anywhere on the bar, including the seek
 * slider in its top rows, and hide as soon as the cursor leaves the bar.
 */
export function shouldShowControls(
  point: Point,
  bounds: Rectangle,
  lastMoveAt: number,
  now: number,
  { visible = false, barHeight = 0, revealZone = BOTTOM_CONTROLS_ZONE, idleMs = FULLSCREEN_CONTROLS_MOVE_WINDOW_MS }: ControlsVisibility = {}
): boolean {
  if (visible) {
    return isCursorInBottomZone(point, bounds, Math.max(revealZone, barHeight))
  }
  return shouldRevealControls(point, bounds, lastMoveAt, now, revealZone, idleMs)
}
