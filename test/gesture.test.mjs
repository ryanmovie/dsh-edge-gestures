import assert from 'node:assert/strict'
import { test } from 'node:test'

let plugin
let reactStub
globalThis.window = {
  __ModuleLoader__: {
    load({ id, factory }) {
      assert.equal(id, 'dsh-edge-gestures')
      plugin = factory(name => {
        assert.equal(name, 'react')
        assert.ok(reactStub)
        return reactStub
      })
    },
  },
}
await import('../client.js')

const { allowedActions, meetsThreshold, readConfig } = plugin.__test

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

  setAttribute(attribute) {
    this.selectors.add(`[${attribute}]`)
  }

  removeAttribute(attribute) {
    this.selectors.delete(`[${attribute}]`)
  }

  contains(target) {
    for (let element = target; element; element = element.parentElement) {
      if (element === this) return true
    }
    return false
  }

  closest(selector) {
    const selectors = selector.split(',').map(part => part.trim())
    for (let element = this; element; element = element.parentElement) {
      if (selectors.some(part => element.selectors.has(part) ||
        (part === '[data-sidebar-drawer]' && element.hasAttribute('data-sidebar-drawer')))) return element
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
  const inputs = []
  const document = new EventTargetStub()
  document.hidden = false
  document.activeElement = body
  document.querySelector = selector => ({
    '[data-rightbar-col]': state.frameExists ? col : null,
    '[data-shortcut-modal="sidebar"]': state.leftOpen ? leftDrawer : null,
    '[data-sidebar-right-panel]': rightPanel,
  })[selector] ?? null
  document.querySelectorAll = selector => {
    if (selector === '[data-composer-input], [data-composer-card] textarea') return inputs
    assert.equal(selector, '[aria-modal="true"], [role="menu"]')
    return [...(state.leftOpen ? [leftDrawer] : []), ...overlays]
  }
  const window = new EventTargetStub()
  window.getSelection = () => ({ isCollapsed: !state.selection })
  window.getComputedStyle = element => ({ overflowX: element.overflowX })
  globalThis.document = document
  globalThis.window = window

  const calls = []
  const configListeners = new Set()
  let snapshot = options.snapshot ?? { status: 'ready', value: {
    leftGesture: true, rightGesture: true, autoFocusOnSwitch: false,
  }, writable: true }
  const form = {
    getSnapshot: () => snapshot,
    subscribe(listener) {
      configListeners.add(listener)
      return () => configListeners.delete(listener)
    },
    async set(field, value) {
      if (options.rejectSave) return false
      setSnapshot({ ...snapshot, value: { ...snapshot.value, [field]: value } })
      return true
    },
  }
  function setSnapshot(next) {
    snapshot = next
    for (const listener of configListeners) listener()
  }
  const configForms = { get(id) {
    assert.equal(id, 'dsh-edge-gestures')
    return form
  } }
  function makeInput(parent = body, selectors = ['[data-composer-input]']) {
    const input = new ElementStub(selectors, parent)
    input.blurCount = 0
    input.blur = () => {
      input.blurCount++
      if (document.activeElement === input) document.activeElement = body
    }
    inputs.push(input)
    return input
  }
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
    configForms: options.noConfig ? undefined : configForms,
    slots: options.slots,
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

  return { state, frame, body, leftDrawer, rightPanel, overlays, document, window, calls,
    start, move, end, swipe, point, dispose, configForms, setSnapshot, makeInput, configListeners }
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

test('config defaults survive absent, loading, unavailable and partial snapshots', t => {
  const defaults = { leftGesture: true, rightGesture: true, autoFocusOnSwitch: false }
  const h = setup(t)
  assert.deepEqual(readConfig({}), defaults)
  for (const status of ['loading', 'unavailable']) {
    h.setSnapshot({ status, value: { leftGesture: false, autoFocusOnSwitch: true } })
    assert.deepEqual(readConfig(h), defaults)
  }
  h.setSnapshot({ status: 'ready' })
  assert.deepEqual(readConfig(h), defaults)
  h.setSnapshot({ status: 'ready', value: { rightGesture: false, autoFocusOnSwitch: true } })
  assert.deepEqual(readConfig(h), { ...defaults, rightGesture: false, autoFocusOnSwitch: true })
})

test('settings slot exposes three switches, reads snapshots and reports rejected saves', async t => {
  const hookState = []
  let hookIndex = 0
  let SettingsPage
  reactStub = {
    createElement: (type, props, ...children) => ({ type, props, children }),
    useCallback: callback => callback,
    useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
    useState(initial) {
      const index = hookIndex++
      if (index >= hookState.length) hookState.push(initial)
      return [hookState[index], value => { hookState[index] = value }]
    },
  }
  t.after(() => { reactStub = undefined })
  const options = {
    slots: {
      inject(name, register) {
        assert.equal(name, 'settings.section')
        register()
      },
      register(metadata, component) {
        assert.deepEqual(metadata, {
          name: 'settings.section', id: 'dsh-edge-gestures', label: '手势与输入法', order: 81,
        })
        SettingsPage = component
      },
    },
  }
  const h = setup(t, options)
  function render() {
    hookIndex = 0
    return SettingsPage()
  }
  function switches(tree) {
    return tree.children.filter(child => child?.type === 'div')
      .flatMap(child => child.children ?? [])
      .filter(child => child?.props?.role === 'switch')
  }
  let controls = switches(render())
  assert.equal(controls.length, 3)
  assert.deepEqual(controls.map(control => control.props['aria-checked']), [true, true, false])
  assert.ok(controls.every(control => !control.props.disabled))
  await controls[0].props.onClick()
  assert.equal(readConfig(h).leftGesture, false)
  controls = switches(render())
  assert.equal(controls[0].props['aria-checked'], false)

  options.rejectSave = true
  await controls[1].props.onClick()
  const failed = render()
  assert.ok(failed.children.some(child => child?.props?.role === 'alert'))
  assert.equal(readConfig(h).rightGesture, true)
  h.setSnapshot({ status: 'loading' })
  assert.ok(switches(render()).every(control => control.props.disabled))
  h.setSnapshot({ status: 'ready', value: {}, writable: false })
  assert.ok(switches(render()).every(control => control.props.disabled))
})

test('left and right gesture settings independently disable both actions immediately', t => {
  const h = setup(t)
  const configure = (leftGesture, rightGesture) => h.setSnapshot({
    status: 'ready', value: { leftGesture, rightGesture },
  })

  configure(false, true)
  assert.equal(h.swipe(15, 80), false)
  h.state.leftOpen = true
  assert.equal(h.swipe(180, -80), false)
  assert.equal(h.swipe(375, -80), false)
  h.state.leftOpen = false
  assert.equal(h.swipe(375, -80), true)
  assert.equal(h.swipe(180, 80, 0, h.rightPanel), true)

  configure(true, false)
  assert.equal(h.swipe(375, -80), false)
  h.state.rightOpen = true
  assert.equal(h.swipe(180, 80, 0, h.rightPanel), false)
  assert.equal(h.swipe(15, 80), false)
  h.state.rightOpen = false
  assert.equal(h.swipe(15, 80), true)
  assert.equal(h.swipe(180, -80), true)

  configure(false, false)
  assert.equal(h.swipe(15, 80), false)
  assert.equal(h.swipe(375, -80), false)
  h.state.leftOpen = true
  assert.equal(h.swipe(180, -80), false)
  h.state.leftOpen = false
  h.state.rightOpen = true
  assert.equal(h.swipe(180, 80, 0, h.rightPanel), false)
  h.state.rightOpen = false

  configure(true, true)
  h.start(15)
  assert.equal(h.move(45).defaultPrevented, true)
  configure(false, true)
  h.end(100)
  assert.deepEqual(h.calls, ['right', 'right', 'left', 'left'])
})

test('session touch blurs main composer, blocks new focus and restores only its own inert', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = setup(t)
  const row = new ElementStub(['[data-row-key^="session:"]'], h.leftDrawer)
  const input = h.makeInput()
  const preInert = h.makeInput()
  preInert.setAttribute('inert', '')
  const legacy = h.makeInput(h.body, ['[data-composer-card] textarea'])
  const sideChat = new ElementStub(['[data-sidenote-chat-session]'], h.body)
  const sideInput = h.makeInput(sideChat)
  h.document.activeElement = input
  const event = h.document.emit('pointerdown', { pointerType: 'touch', target: new ElementStub([], row) })
  assert.equal(event.defaultPrevented, false)
  assert.equal(input.blurCount, 1)
  assert.equal(input.hasAttribute('inert'), true)
  assert.equal(legacy.hasAttribute('inert'), true)
  assert.equal(sideInput.hasAttribute('inert'), false)
  assert.equal(h.document.listeners.get('focusin').length, 1)

  const replacement = h.makeInput()
  h.document.activeElement = replacement
  h.document.emit('focusin', { target: replacement })
  assert.equal(replacement.blurCount, 1)
  h.document.activeElement = sideInput
  h.document.emit('focusin', { target: sideInput })
  assert.equal(sideInput.blurCount, 0)
  t.mock.timers.tick(499)
  assert.equal(input.hasAttribute('inert'), true)
  t.mock.timers.tick(1)
  assert.equal(input.hasAttribute('inert'), false)
  assert.equal(legacy.hasAttribute('inert'), false)
  assert.equal(preInert.hasAttribute('inert'), true)
  assert.equal(h.document.listeners.has('focusin'), false)
  h.document.emit('focusin', { target: replacement })
  assert.equal(replacement.blurCount, 1)
})

test('guard ignores unrelated pointer targets and respects live autofocus setting', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = setup(t)
  const row = new ElementStub(['[data-row-key^="session:"]'], h.leftDrawer)
  const input = h.makeInput()
  h.document.activeElement = input
  const pointer = (target, pointerType = 'touch') => h.document.emit('pointerdown', { target, pointerType })
  pointer(row, 'mouse')
  pointer(h.leftDrawer)
  pointer(new ElementStub(['button'], row))
  pointer(new ElementStub(['[role="menuitem"]'], row))
  pointer(new ElementStub(['[data-row-key^="session:"]']))
  h.state.drawer = false
  pointer(row)
  h.state.drawer = true
  h.setSnapshot({ status: 'ready', value: { autoFocusOnSwitch: true } })
  pointer(row)
  assert.equal(input.blurCount, 0)
  assert.equal(input.hasAttribute('inert'), false)
  assert.equal(h.document.listeners.has('focusin'), false)

  h.setSnapshot({ status: 'ready', value: { autoFocusOnSwitch: false } })
  pointer(row, 'pen')
  assert.equal(input.hasAttribute('inert'), true)
  h.setSnapshot({ status: 'ready', value: { autoFocusOnSwitch: true } })
  assert.equal(input.hasAttribute('inert'), false)
  assert.equal(h.document.listeners.has('focusin'), false)
  assert.equal(input.blurCount, 1)
})

test('repeated session taps extend one guard and disposal restores inert and subscriptions', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = setup(t)
  const row = new ElementStub(['[data-row-key^="session:"]'], h.leftDrawer)
  const input = h.makeInput()
  const pointer = () => h.document.emit('pointerdown', { pointerType: 'touch', target: row })
  pointer()
  t.mock.timers.tick(400)
  const replacement = h.makeInput()
  pointer()
  assert.equal(h.document.listeners.get('focusin').length, 1)
  t.mock.timers.tick(100)
  assert.equal(input.hasAttribute('inert'), true)
  assert.equal(replacement.hasAttribute('inert'), true)
  t.mock.timers.tick(400)
  assert.equal(input.hasAttribute('inert'), false)
  assert.equal(replacement.hasAttribute('inert'), false)
  pointer()
  h.dispose()
  assert.equal(input.hasAttribute('inert'), false)
  assert.equal(replacement.hasAttribute('inert'), false)
  assert.equal(h.document.listeners.size, 0)
  assert.equal(h.configListeners.size, 0)
  t.mock.timers.tick(500)
})

test('session input guard defaults on without config forms', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = setup(t, { noConfig: true })
  const row = new ElementStub(['[data-row-key^="session:"]'], h.leftDrawer)
  const input = h.makeInput()
  h.document.emit('pointerdown', { pointerType: 'touch', target: row })
  assert.equal(input.hasAttribute('inert'), true)
  t.mock.timers.tick(500)
  assert.equal(input.hasAttribute('inert'), false)
})
