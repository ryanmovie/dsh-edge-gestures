import assert from 'node:assert/strict'
import { test } from 'node:test'

let plugin
globalThis.window = {
  __ModuleLoader__: {
    load({ id, factory }) {
      assert.equal(id, 'dsh-edge-gestures')
      plugin = factory(() => { throw new Error('Unexpected dependency') })
    },
  },
}
await import('../client.js')

const { allowedActions, meetsThreshold } = plugin.__test

class EventTargetStub {
  listeners = new Map()

  addEventListener(type, handler, options) {
    const list = this.listeners.get(type) ?? []
    list.push({ handler, options })
    this.listeners.set(type, list)
  }

  removeEventListener(type, handler, options) {
    const list = this.listeners.get(type) ?? []
    const index = list.findIndex(item => item.handler === handler && item.options === options)
    assert.notEqual(index, -1, 'removal must match registration')
    list.splice(index, 1)
    if (!list.length) this.listeners.delete(type)
  }

  emit(type, fields = {}) {
    const event = {
      cancelable: true,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true
      },
      ...fields,
    }
    for (const { handler, options } of this.listeners.get(type) ?? []) {
      handler(event)
      if (options?.passive) assert.equal(event.defaultPrevented, false)
    }
    return event
  }
}

class ElementStub {
  constructor(selectors = [], parentElement = null) {
    this.selectors = new Set(selectors)
    this.parentElement = parentElement
    this.scrollWidth = 100
    this.clientWidth = 100
    this.overflowX = 'visible'
    this.visible = true
  }

  hasAttribute(attribute) {
    return this.selectors.has(`[${attribute}]`)
  }

  closest(selector) {
    const selectors = selector.split(',').map(part => part.trim())
    for (let element = this; element; element = element.parentElement) {
      if (selectors.some(part => element.selectors.has(part))) return element
    }
    return null
  }

  getClientRects() {
    return this.visible ? [{}] : []
  }
}

function setup(t, options = {}) {
  const state = {
    drawer: true, frameExists: true, leftOpen: false, rightOpen: false,
    selection: false, mounted: 'session-id', ...options,
  }
  const frame = new ElementStub()
  frame.hasAttribute = attribute => ({
    'data-sidebar-drawer': state.drawer,
    'data-sidebar-collapsed': !state.leftOpen,
  })[attribute] ?? false
  frame.getBoundingClientRect = () => ({ left: state.left ?? 0, right: state.right ?? 390 })
  const col = new ElementStub(['[data-rightbar-col]'], frame)
  const body = new ElementStub([], frame)
  const leftDrawer = new ElementStub(['[data-shortcut-modal="sidebar"]', '[aria-modal="true"]'], frame)
  const rightPanel = new ElementStub(['[data-sidebar-right-panel]', '[data-sidebar-right-open]'], col)
  const overlays = []
  const document = new EventTargetStub()
  document.hidden = false
  document.querySelector = selector => ({
    '[data-rightbar-col]': state.frameExists ? col : null,
    '[data-shortcut-modal="sidebar"]': state.leftOpen ? leftDrawer : null,
    '[data-sidebar-right-panel]': rightPanel,
  })[selector] ?? null
  document.querySelectorAll = selector => {
    assert.equal(selector, '[aria-modal="true"], [role="menu"]')
    return [...(state.leftOpen ? [leftDrawer] : []), ...overlays]
  }
  const window = new EventTargetStub()
  window.getSelection = () => ({ isCollapsed: !state.selection })
  window.getComputedStyle = element => ({ overflowX: element.overflowX })
  globalThis.document = document
  globalThis.window = window

  const calls = []
  const sidebarRight = {
    isExpanded: () => state.rightOpen,
    mounted: { getSnapshot: () => state.mounted },
    toggleExpanded() {
      calls.push('right')
      state.rightOpen = !state.rightOpen
    },
  }
  let cleanup
  plugin.apply({
    layout: {
      toggleSidebar() {
        calls.push('left')
        state.leftOpen = !state.leftOpen
      },
    },
    get(name) {
      assert.equal(name, 'sidebarRight')
      return sidebarRight
    },
    effect(fn) {
      cleanup = fn()
    },
  })
  function dispose() {
    if (cleanup) {
      cleanup()
      cleanup = null
    }
  }
  t.after(dispose)

  const point = (clientX, clientY = 100, identifier = 1) => ({ clientX, clientY, identifier })
  const start = (x, target = body) => document.emit('touchstart', { target, touches: [point(x)] })
  const move = (x, y = 100, fields = {}) => document.emit('touchmove', { touches: [point(x, y)], ...fields })
  const end = (x, y = 100) => document.emit('touchend', { touches: [], changedTouches: [point(x, y)] })
  function swipe(x, dx, dy = 0, target = body) {
    assert.equal(start(x, target).defaultPrevented, false)
    const event = move(x + dx, 100 + dy)
    assert.equal(end(x + dx, 100 + dy).defaultPrevented, false)
    return event.defaultPrevented
  }

  return { state, frame, body, leftDrawer, rightPanel, overlays, document, window, calls, start, move, end, swipe, point, dispose }
}

test('pure boundary and threshold calculations', () => {
  const base = { left: 10, right: 400, leftOpen: false, rightOpen: false, mounted: true }
  assert.deepEqual(allowedActions({ ...base, x: 41.99 }), ['openLeft'])
  assert.deepEqual(allowedActions({ ...base, x: 42 }), [])
  assert.deepEqual(allowedActions({ ...base, x: 368 }), [])
  assert.deepEqual(allowedActions({ ...base, x: 368.01 }), ['openRight'])
  assert.deepEqual(allowedActions({ ...base, x: 9 }), [])
  assert.deepEqual(allowedActions({ ...base, x: 401 }), [])
  assert.equal(meetsThreshold(56, 0), true)
  assert.equal(meetsThreshold(-56, 0), true)
  assert.equal(meetsThreshold(55.99, 0), false)
  assert.equal(meetsThreshold(60, 40), true)
  assert.equal(meetsThreshold(60, 41), false)
})

test('edge opens left and right, with exactly 56 px accepted', t => {
  const h = setup(t)
  assert.equal(h.swipe(31, 56), true)
  assert.deepEqual(h.calls, ['left'])
  h.state.leftOpen = false
  assert.equal(h.swipe(359, -56), true)
  assert.deepEqual(h.calls, ['left', 'right'])
})

test('center and exact 32 px boundaries never open', t => {
  const h = setup(t)
  for (const x of [32, 195, 358]) {
    for (const dx of [-100, 100]) assert.equal(h.swipe(x, dx), false)
  }
  assert.deepEqual(h.calls, [])
})

test('wrong direction, insufficient distance, vertical and diagonal gestures', t => {
  const h = setup(t)
  assert.equal(h.swipe(15, -80), false)
  assert.equal(h.swipe(375, 80), false)
  assert.equal(h.swipe(15, 55), true)
  assert.equal(h.swipe(15, 60, 80), false)
  assert.equal(h.swipe(15, 60, 41), true)
  assert.deepEqual(h.calls, [])
})

test('dead zone does not prevent default; vertical rejection is permanent', t => {
  const h = setup(t)
  h.start(10)
  assert.equal(h.move(22).defaultPrevented, false)
  assert.equal(h.move(24, 120).defaultPrevented, false)
  assert.equal(h.move(100).defaultPrevented, false)
  h.end(100)
  assert.deepEqual(h.calls, [])
})

test('lock prevents only cancelable moves; commit once on end using final displacement', t => {
  const h = setup(t)
  h.start(10)
  assert.equal(h.move(30, 100, { cancelable: false }).defaultPrevented, false)
  assert.equal(h.move(100).defaultPrevented, true)
  assert.deepEqual(h.calls, [])
  h.end(60)
  assert.deepEqual(h.calls, [])
  h.start(10)
  h.move(100)
  h.end(0)
  assert.deepEqual(h.calls, [])
  h.start(10)
  h.move(100)
  h.end(100)
  h.end(100)
  assert.deepEqual(h.calls, ['left'])
})

test('right panel closes from center or edge only in the rightward direction', t => {
  const h = setup(t, { rightOpen: true })
  assert.equal(h.swipe(180, -80, 0, h.rightPanel), false)
  h.frame.selectors.add('[data-sidebar-right-open]')
  assert.equal(h.swipe(180, 80, 0, h.body), false)
  assert.equal(h.swipe(15, 80, 0, h.body), false)
  assert.equal(h.swipe(180, 80, 0, h.rightPanel), true)
  h.state.rightOpen = true
  assert.equal(h.swipe(15, 80, 0, h.rightPanel), true)
  assert.deepEqual(h.calls, ['right', 'right'])
})

test('left closes anywhere including own visible modal and backdrop', t => {
  const h = setup(t, { leftOpen: true })
  assert.equal(h.swipe(180, 80, 0, h.leftDrawer), false)
  assert.equal(h.swipe(180, -80, 0, h.leftDrawer), true)
  h.state.leftOpen = true
  assert.equal(h.swipe(375, -80, 0, h.body), true)
  assert.deepEqual(h.calls, ['left', 'left'])
})

test('desktop and missing frame disable every action', t => {
  const h = setup(t, { drawer: false })
  for (const state of [{ drawer: false }, { drawer: true, frameExists: false }]) {
    Object.assign(h.state, state)
    assert.equal(h.swipe(15, 80), false)
    assert.equal(h.swipe(375, -80), false)
    h.state.leftOpen = true
    assert.equal(h.swipe(180, -80), false)
    h.state.leftOpen = false
    h.state.rightOpen = true
    assert.equal(h.swipe(180, 80, 0, h.rightPanel), false)
    h.state.rightOpen = false
  }
  assert.deepEqual(h.calls, [])
})

test('selection present at start, selectionchange or selectstart cancel gestures', t => {
  const h = setup(t, { selection: true })
  assert.equal(h.swipe(15, 80), false)
  h.state.selection = false
  h.start(15)
  h.move(35)
  h.state.selection = true
  h.document.emit('selectionchange')
  h.state.selection = false
  assert.equal(h.move(100).defaultPrevented, false)
  h.end(100)
  h.start(15)
  h.document.emit('selectstart')
  assert.equal(h.move(100).defaultPrevented, false)
  h.end(100)
  assert.deepEqual(h.calls, [])
})

test('all listed interactive elements guard descendants', t => {
  const h = setup(t)
  const selectors = [
    'input', 'textarea', 'select', 'button', 'a',
    '[contenteditable]:not([contenteditable="false"])', '[role="textbox"]',
    '[role="slider"]', '[data-dockkit-float]', '[data-dockkit-divider]',
    'iframe', 'canvas', '[draggable="true"]', '[data-dockkit-tab]',
    '[data-side="sidebar"]', '[data-side="rightbar"]', '[data-width-handle]',
  ]
  for (const selector of selectors) {
    const parent = new ElementStub([selector], h.body)
    assert.equal(h.swipe(15, 80, 0, new ElementStub([], parent)), false, selector)
  }
  assert.deepEqual(h.calls, [])
})

test('opening from button, link or canvas at either edge is still blocked', t => {
  const h = setup(t)
  for (const selector of ['button', 'a', 'canvas']) {
    const parent = new ElementStub([selector], h.body)
    const target = new ElementStub([], parent)
    assert.equal(h.swipe(15, 80, 0, target), false, `left ${selector}`)
    assert.equal(h.swipe(375, -80, 0, target), false, `right ${selector}`)
  }
  assert.deepEqual(h.calls, [])
})

test('closing left and right works from button, link and canvas', t => {
  const h = setup(t, { leftOpen: true })
  for (const selector of ['button', 'a', 'canvas']) {
    h.state.leftOpen = true
    const parent = new ElementStub([selector], h.body)
    const target = new ElementStub([], parent)
    assert.equal(h.swipe(180, -80, 0, target), true, `left ${selector}`)
    assert.equal(h.state.leftOpen, false)
  }

  h.state.leftOpen = false
  h.state.rightOpen = true
  const outsideButton = new ElementStub(['button'], h.body)
  assert.equal(h.swipe(180, 80, 0, outsideButton), false)
  assert.equal(h.state.rightOpen, true)

  for (const selector of ['button', 'a', 'canvas']) {
    h.state.rightOpen = true
    const parent = new ElementStub([selector], h.rightPanel)
    const target = new ElementStub([], parent)
    assert.equal(h.swipe(180, 80, 0, target), true, `right ${selector}`)
    assert.equal(h.state.rightOpen, false)
  }
  assert.deepEqual(h.calls, ['left', 'left', 'left', 'right', 'right', 'right'])
})

test('closing gestures still reject reduced close blockers', t => {
  const h = setup(t, { leftOpen: true })
  const blockers = [
    'input', 'textarea', 'select',
    '[contenteditable]:not([contenteditable="false"])',
    '[role="textbox"]', '[role="slider"]',
    '[data-dockkit-float]', '[data-dockkit-divider]', 'iframe',
    '[data-width-handle]', '[draggable="true"]', '[data-dockkit-tab]',
    '[data-side="sidebar"]', '[data-side="rightbar"]',
  ]

  for (const selector of blockers) {
    const parent = new ElementStub([selector], h.body)
    const target = new ElementStub([], parent)
    assert.equal(h.start(180, target).defaultPrevented, false, selector)
    assert.equal(h.move(100).defaultPrevented, false, `move ${selector}`)
    h.end(100)
    assert.equal(h.state.leftOpen, true, `left ${selector}`)
  }

  h.state.leftOpen = false
  h.state.rightOpen = true
  for (const selector of blockers) {
    const parent = new ElementStub([selector], h.rightPanel)
    const target = new ElementStub([], parent)
    assert.equal(h.swipe(180, 80, 0, target), false, `right ${selector}`)
    assert.equal(h.state.rightOpen, true, `right ${selector}`)
  }
  assert.deepEqual(h.calls, [])
})

test('horizontal scrollers and selections still block closing gestures', t => {
  const h = setup(t, { leftOpen: true })

  const scroller = new ElementStub([], h.body)
  scroller.scrollWidth = 200
  scroller.clientWidth = 100
  scroller.overflowX = 'auto'
  const scrollerChild = new ElementStub([], scroller)
  assert.equal(h.swipe(180, -80, 0, scrollerChild), false)
  assert.equal(h.state.leftOpen, true)

  h.state.leftOpen = false
  h.state.rightOpen = true
  const panelScroller = new ElementStub([], h.rightPanel)
  panelScroller.scrollWidth = 200
  panelScroller.clientWidth = 100
  panelScroller.overflowX = 'scroll'
  const panelScrollerChild = new ElementStub([], panelScroller)
  assert.equal(h.swipe(180, 80, 0, panelScrollerChild), false)
  assert.equal(h.state.rightOpen, true)

  h.state.rightOpen = false
  h.state.leftOpen = true
  h.state.selection = true
  assert.equal(h.swipe(180, -80), false)
  assert.equal(h.state.leftOpen, true)

  h.state.selection = false
  h.start(180, h.body)
  assert.equal(h.move(150).defaultPrevented, true)
  h.state.selection = true
  h.document.emit('selectionchange')
  h.state.selection = false
  assert.equal(h.move(100).defaultPrevented, false)
  h.end(100)
  assert.equal(h.state.leftOpen, true)

  h.start(180, h.body)
  assert.equal(h.move(150).defaultPrevented, true)
  h.document.emit('selectstart')
  assert.equal(h.move(100).defaultPrevented, false)
  h.end(100)
  assert.equal(h.state.leftOpen, true)

  h.state.leftOpen = false
  h.state.rightOpen = true
  h.state.selection = true
  assert.equal(h.swipe(180, 80, 0, h.rightPanel), false)
  assert.equal(h.state.rightOpen, true)

  assert.deepEqual(h.calls, [])
})

test('horizontal overflow ancestors guard scrolling; frame itself is excluded', t => {
  const h = setup(t)
  const parent = new ElementStub([], h.body)
  parent.scrollWidth = 200
  const child = new ElementStub([], parent)
  for (const overflowX of ['auto', 'scroll', 'overlay']) {
    parent.overflowX = overflowX
    assert.equal(h.swipe(15, 80, 0, child), false)
  }
  parent.overflowX = 'hidden'
  assert.equal(h.swipe(15, 80, 0, child), true)
  h.state.leftOpen = false
  parent.overflowX = 'auto'
  parent.scrollWidth = 101
  h.frame.scrollWidth = 1000
  h.frame.overflowX = 'auto'
  assert.equal(h.swipe(15, 80, 0, child), true)
  assert.deepEqual(h.calls, ['left', 'left'])
})

test('visible overlays guard opening and closing, including nested menus in left drawer', t => {
  const h = setup(t)
  const overlay = new ElementStub(['[aria-modal="true"]'])
  h.overlays.push(overlay)
  assert.equal(h.swipe(15, 80), false)
  overlay.visible = false
  assert.equal(h.swipe(15, 80), true)
  const menu = new ElementStub(['[role="menu"]'], h.leftDrawer)
  h.overlays.push(menu)
  assert.equal(h.swipe(180, -80, 0, h.leftDrawer), false)
  menu.visible = false
  assert.equal(h.swipe(180, -80, 0, h.leftDrawer), true)
  h.state.rightOpen = true
  overlay.visible = true
  assert.equal(h.swipe(180, 80, 0, h.rightPanel), false)
  assert.deepEqual(h.calls, ['left', 'left'])
})

test('right opening requires foreground session', t => {
  const h = setup(t)
  h.state.mounted = undefined
  assert.equal(h.swipe(375, -80), false)
  assert.deepEqual(h.calls, [])
})

test('state, foreground session, overlay, selection and layout rechecked at commit', t => {
  const h = setup(t)
  const cases = [
    { change: () => { h.state.rightOpen = true }, reset: () => { h.state.rightOpen = false } },
    { change: () => { h.state.mounted = undefined }, reset: () => { h.state.mounted = 'session-id' } },
    { change: () => { h.state.drawer = false }, reset: () => { h.state.drawer = true } },
    { change: () => { h.state.selection = true }, reset: () => { h.state.selection = false } },
    { change: () => { h.overlays.push(new ElementStub(['[role="menu"]'])) }, reset: () => { h.overlays.pop() } },
  ]
  for (const { change, reset } of cases) {
    h.start(375)
    assert.equal(h.move(300).defaultPrevented, true)
    change()
    h.end(290)
    reset()
  }
  assert.deepEqual(h.calls, [])
  h.start(15)
  h.state.leftOpen = true
  assert.equal(h.move(100).defaultPrevented, false)
  h.end(100)
  assert.deepEqual(h.calls, [])
})

test('multi-touch, mismatched identifier, cancel, blur and hidden document abort locks', t => {
  const h = setup(t)
  const aborts = [
    () => h.document.emit('touchstart', { target: h.body, touches: [h.point(35), h.point(70, 100, 2)] }),
    () => h.document.emit('touchmove', { touches: [h.point(35), h.point(70, 100, 2)] }),
    () => h.document.emit('touchmove', { touches: [h.point(35, 100, 2)] }),
    () => h.document.emit('touchcancel'),
    () => h.window.emit('blur'),
    () => { h.document.hidden = true; h.document.emit('visibilitychange'); h.document.hidden = false },
  ]
  for (const abort of aborts) {
    h.start(15)
    assert.equal(h.move(35).defaultPrevented, true)
    abort()
    assert.equal(h.move(100).defaultPrevented, false)
    h.end(100)
  }
  assert.deepEqual(h.calls, [])
})

test('dispose removes all listeners and discards pending gesture', t => {
  const h = setup(t)
  h.start(15)
  h.move(60)
  h.dispose()
  assert.equal(h.document.listeners.size, 0)
  assert.equal(h.window.listeners.size, 0)
  assert.equal(h.move(100).defaultPrevented, false)
  h.end(100)
  assert.equal(h.swipe(15, 80), false)
  assert.deepEqual(h.calls, [])
})
