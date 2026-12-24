import test from 'node:test'
import assert from 'node:assert/strict'

import { isCursorInBottomZone, shouldRevealControls, shouldShowControls } from '../electron/main/fullscreen.ts'

test('fullscreen controls zone is the bottom strip of the window', () => {
  const bounds = { x: 0, y: 0, width: 1920, height: 1080 }
  assert.equal(isCursorInBottomZone({ x: 960, y: 1075 }, bounds), true)
  assert.equal(isCursorInBottomZone({ x: 960, y: 1000 }, bounds), true)
  assert.equal(isCursorInBottomZone({ x: 960, y: 900 }, bounds), false)
  assert.equal(isCursorInBottomZone({ x: 2000, y: 1070 }, bounds), false)
  assert.equal(isCursorInBottomZone({ x: -5, y: 1070 }, bounds), false)

  const secondScreen = { x: 100, y: 50, width: 800, height: 600 }
  assert.equal(isCursorInBottomZone({ x: 900, y: 640 }, secondScreen), true)
  assert.equal(isCursorInBottomZone({ x: 900, y: 500 }, secondScreen), false)
  assert.equal(isCursorInBottomZone({ x: 900, y: 660 }, secondScreen), false)
})

test('hidden fullscreen controls need a recent move inside the bottom strip', () => {
  const bounds = { x: 0, y: 0, width: 1366, height: 768 }
  const bottom = { x: 700, y: 750 }
  const middle = { x: 700, y: 500 }
  assert.equal(shouldRevealControls(bottom, bounds, 1000, 1200), true)
  assert.equal(shouldRevealControls(bottom, bounds, 1000, 3600), false)
  assert.equal(shouldRevealControls(middle, bounds, 1000, 1100), false)

  // The reveal strip is the bottom 100 px: y = 668 is inside, y = 667 is not.
  assert.equal(shouldShowControls({ x: 700, y: 668 }, bounds, 1000, 1100), true)
  assert.equal(shouldShowControls({ x: 700, y: 667 }, bounds, 1000, 1100), false)
  // Without a recent move nothing appears.
  assert.equal(shouldShowControls({ x: 700, y: 750 }, bounds, 0, 5000), false)
})

test('visible fullscreen controls stay on the whole bar and hide above it', () => {
  const bounds = { x: 0, y: 0, width: 1366, height: 768 }
  const barHeight = 128 // controls bar from y = 640 to y = 768
  const visibleOpts = { visible: true, barHeight }

  // Resting still on the seek slider (top row of the bar) keeps them on screen.
  assert.equal(shouldShowControls({ x: 683, y: 650 }, bounds, 1000, 999999, visibleOpts), true)
  // Resting still near the bottom edge keeps them on screen.
  assert.equal(shouldShowControls({ x: 683, y: 760 }, bounds, 1000, 999999, visibleOpts), true)
  // Just on the top edge of the bar keeps them on screen.
  assert.equal(shouldShowControls({ x: 683, y: 640 }, bounds, 1000, 999999, visibleOpts), true)
  // Leaving the bar hides them, with no waiting time.
  assert.equal(shouldShowControls({ x: 683, y: 639 }, bounds, 999999, 1000000, visibleOpts), false)
  assert.equal(shouldShowControls({ x: 683, y: 500 }, bounds, 999999, 1000000, visibleOpts), false)
  // Without a measured bar the bottom strip still keeps them visible.
  assert.equal(shouldShowControls({ x: 683, y: 750 }, bounds, 0, 999999, { visible: true }), true)
  assert.equal(shouldShowControls({ x: 683, y: 600 }, bounds, 0, 999999, { visible: true }), false)
})
