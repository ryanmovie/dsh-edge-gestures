window.__ModuleLoader__.load({
  id: 'dsh-edge-gestures',
  factory(require) {
    const EDGE_BAND = 32
    const DEAD_ZONE = 12
    const TRIGGER_DISTANCE = 56
    const HORIZONTAL_RATIO = 1.5
    const SWITCH_GUARD_MS = 500
    const ENTRY_ID = 'dsh-edge-gestures'
    const DEFAULT_CONFIG = {
      leftGesture: true,
      rightGesture: true,
      autoFocusOnSwitch: false,
    }
    const COMPOSER_SELECTOR = '[data-composer-input], [data-composer-card] textarea'
    const UNAVAILABLE_SNAPSHOT = { status: 'unavailable', writable: false }
    const HORIZONTAL_OVERFLOW = ['auto', 'scroll', 'overlay']
    const PAGE_CONTAINER_SELECTOR = '[data-sidebar-right-panel], [data-dockkit-pane], [data-dockkit-float]'
    const PAGE_BODY_SELECTOR = '[data-dockkit-pane-body]'
    const PAGE_CONTAINER_EXCLUSIONS = '[data-composer-card], [data-dockkit-tab]'
    const PAGE_CONTAINER_HEIGHT_RATIO = 0.9

    const OPEN_BLOCKERS = [
      'input', 'textarea', 'select', 'button', 'a',
      '[contenteditable]:not([contenteditable="false"])',
      '[role="textbox"]', '[role="slider"]',
      '[data-dockkit-float]', '[data-dockkit-divider]', 'iframe', 'canvas',
      '[draggable="true"]', '[data-dockkit-tab]',
      '[data-side="sidebar"]', '[data-side="rightbar"]', '[data-width-handle]',
    ].join(', ')

    const CLOSE_BLOCKERS = [
      'input', 'textarea', 'select',
      '[contenteditable]:not([contenteditable="false"])',
      '[role="textbox"]', '[role="slider"]',
      '[data-dockkit-float]', '[data-dockkit-divider]', 'iframe',
      '[data-width-handle]', '[draggable="true"]', '[data-dockkit-tab]',
      '[data-side="sidebar"]', '[data-side="rightbar"]',
    ].join(', ')

    const DIRECTIONS = {
      openLeft: 1,
      openRight: -1,
      closeLeft: -1,
      closeRight: 1,
    }

    function getForm(ctx) {
      return ctx.configForms?.get(ENTRY_ID)
    }

    function readConfig(ctx) {
      const snapshot = getForm(ctx)?.getSnapshot()
      const value = snapshot?.status === 'ready' ? snapshot.value : undefined
      return {
        leftGesture: value?.leftGesture ?? DEFAULT_CONFIG.leftGesture,
        rightGesture: value?.rightGesture ?? DEFAULT_CONFIG.rightGesture,
        autoFocusOnSwitch: value?.autoFocusOnSwitch ?? DEFAULT_CONFIG.autoFocusOnSwitch,
      }
    }

    function allowedActions({ x, left, right, leftOpen, rightOpen, inRightPanel, mounted,
      leftGesture = true, rightGesture = true }) {
      const actions = []
      if (leftOpen || rightOpen) {
        if (leftOpen && leftGesture) actions.push('closeLeft')
        if (rightOpen && inRightPanel && rightGesture) actions.push('closeRight')
        return actions
      }
      if (leftGesture && x >= left && x - left < EDGE_BAND) actions.push('openLeft')
      if (rightGesture && mounted && x <= right && right - x < EDGE_BAND) actions.push('openRight')
      return actions
    }

    function meetsThreshold(dx, dy) {
      return Math.abs(dx) >= Math.max(TRIGGER_DISTANCE, Math.abs(dy) * HORIZONTAL_RATIO)
    }

    function hasSelection() {
      return window.getSelection()?.isCollapsed === false
    }

    function hasOtherOverlay(excluded) {
      return Array.from(document.querySelectorAll('[aria-modal="true"], [role="menu"]'))
        .some(element => element !== excluded && element.getClientRects().length > 0)
    }

    function isHorizontalScroller(target, frame) {
      for (let element = target; element && element !== frame; element = element.parentElement) {
        if (element.scrollWidth > element.clientWidth + 1 &&
            HORIZONTAL_OVERFLOW.includes(window.getComputedStyle(element).overflowX)) {
          return true
        }
      }
      return false
    }

    function isPageContainer(element) {
      const host = element?.closest?.(PAGE_CONTAINER_SELECTOR)
      if (!host) return false
      if (element.closest(PAGE_CONTAINER_EXCLUSIONS)) return false
      if (element.matches?.(PAGE_BODY_SELECTOR)) return true
      if (element.parentElement?.matches?.('[data-sidebar-right-panel]')) return true
      const reference = element.closest(PAGE_BODY_SELECTOR) || host
      if (reference.clientHeight <= 0) return false
      return element.clientHeight >= reference.clientHeight * PAGE_CONTAINER_HEIGHT_RATIO
    }

    function canScrollToward(element, direction, overflowX) {
      if (!HORIZONTAL_OVERFLOW.includes(overflowX)) return false
      if (element.scrollWidth <= element.clientWidth + 1) return false
      if (isPageContainer(element)) return false
      if (direction > 0) {
        return element.scrollLeft + element.clientWidth < element.scrollWidth - 1
      }
      if (direction < 0) return element.scrollLeft > 0
      return false
    }

    function hasScrollableAncestorInDirection(target, frame, direction) {
      for (let element = target; element && element !== frame; element = element.parentElement) {
        const overflowX = window.getComputedStyle(element).overflowX
        if (canScrollToward(element, direction, overflowX)) return true
      }
      return false
    }

    function isMainComposer(target) {
      return Boolean(target?.closest?.(COMPOSER_SELECTOR) &&
        !target.closest('[data-sidenote-chat-session]'))
    }

    function createSwitchGuard(ctx) {
      const changedInputs = new Set()
      let timer = null

      function onFocusIn(event) {
        if (readConfig(ctx).autoFocusOnSwitch) {
          release()
          return
        }
        if (isMainComposer(event.target)) event.target.blur?.()
      }

      function release() {
        if (timer !== null) {
          clearTimeout(timer)
          timer = null
          document.removeEventListener('focusin', onFocusIn, true)
        }
        for (const input of changedInputs) input.removeAttribute('inert')
        changedInputs.clear()
      }

      function onPointerDown(event) {
        if (readConfig(ctx).autoFocusOnSwitch) {
          release()
          return
        }
        if (event.pointerType !== 'touch' && event.pointerType !== 'pen') return
        const target = event.target?.closest ? event.target : event.target?.parentElement
        const row = target?.closest('[data-row-key^="session:"]')
        if (!row?.closest('[data-sidebar-drawer]')) return
        const control = target.closest('button, a, input, [role="button"], [role="menu"], [role="menuitem"]')
        if (control && control !== row && row.contains(control)) return

        if (timer === null) document.addEventListener('focusin', onFocusIn, true)
        else clearTimeout(timer)
        timer = setTimeout(release, SWITCH_GUARD_MS)

        if (isMainComposer(document.activeElement)) document.activeElement.blur?.()
        for (const input of document.querySelectorAll(COMPOSER_SELECTOR)) {
          if (isMainComposer(input) && !input.hasAttribute('inert')) {
            input.setAttribute('inert', '')
            changedInputs.add(input)
          }
        }
      }

      const unsubscribe = getForm(ctx)?.subscribe(() => {
        if (readConfig(ctx).autoFocusOnSwitch) release()
      })
      return {
        onPointerDown,
        dispose() {
          release()
          unsubscribe?.()
        },
      }
    }

    function registerSettings(ctx) {
      if (!ctx.slots || !ctx.configForms) return
      const React = require('react')
      const fields = [
        ['leftGesture', '左侧栏手势', '从左边缘 32px 内向右滑打开；左栏展开后向左滑关闭'],
        ['rightGesture', '右侧栏手势', '从右边缘 32px 内向左滑打开；右栏展开后向右滑关闭'],
        ['autoFocusOnSwitch', '切换会话自动弹出输入法', '默认关闭：切换会话后不自动聚焦主输入框。打开则恢复 DSH 默认的焦点行为'],
      ]
      const h = React.createElement

      function SettingsPage() {
        const form = getForm(ctx)
        const subscribe = React.useCallback(listener => form?.subscribe(listener) ?? (() => {}), [form])
        const getSnapshot = React.useCallback(() => form?.getSnapshot() ?? UNAVAILABLE_SNAPSHOT, [form])
        const snapshot = React.useSyncExternalStore(subscribe, getSnapshot)
        const [saving, setSaving] = React.useState(false)
        const [error, setError] = React.useState('')
        const config = readConfig(ctx)
        const disabled = saving || snapshot.status !== 'ready' || !snapshot.writable

        async function save(field, value) {
          setSaving(true)
          setError('')
          try {
            if (!(await form.set(field, value))) setError('保存失败，请重试。')
          } catch {
            setError('保存失败，请重试。')
          } finally {
            setSaving(false)
          }
        }

        return h('div', { style: { display: 'grid', gap: 16 } },
          ...fields.map(([field, title, description]) => h('div', {
            key: field,
            style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 },
          },
          h('div', { style: { minWidth: 0 } },
            h('div', { style: { fontWeight: 500 } }, title),
            h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-text-secondary, inherit)', opacity: 0.75, marginTop: 4 } }, description)),
          h('button', {
            type: 'button', role: 'switch', 'aria-label': title, 'aria-checked': config[field],
            disabled,
            onClick: () => save(field, !config[field]),
            style: {
              width: 40, height: 24, flexShrink: 0, border: 0, borderRadius: 12, padding: 3,
              background: config[field] ? 'var(--dsw-alias-brand-primary, #4d6bfe)' : 'var(--dsw-alias-border-default, #888)',
              cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1,
              display: 'flex', justifyContent: config[field] ? 'flex-end' : 'flex-start',
            },
          }, h('span', { style: { width: 18, height: 18, borderRadius: '50%', background: '#fff' } })))),
          snapshot.status === 'loading' && h('div', { role: 'status' }, '正在加载设置…'),
          snapshot.status === 'unavailable' && h('div', { role: 'status' }, '设置暂不可用。'),
          snapshot.status === 'ready' && !snapshot.writable && h('div', { role: 'status' }, '当前设置为只读。'),
          saving && h('div', { role: 'status' }, '正在保存…'),
          error && h('div', { role: 'alert' }, error))
      }

      ctx.slots.inject('settings.section', () => ctx.slots.register({
        name: 'settings.section', id: ENTRY_ID, label: '手势与输入法', order: 81,
      }, SettingsPage))
    }

    function apply(ctx) {
      const sidebarRight = ctx.get('sidebarRight')
      registerSettings(ctx)

      ctx.effect(() => {
        let gesture = null
        const switchGuard = createSwitchGuard(ctx)

        function cancel() {
          gesture = null
        }

        function currentFrame() {
          const frame = document.querySelector('[data-rightbar-col]')?.parentElement
          return frame?.hasAttribute('data-sidebar-drawer') ? frame : null
        }

        function currentActions(frame, x, target) {
          const { left, right } = frame.getBoundingClientRect()
          const leftOpen = !frame.hasAttribute('data-sidebar-collapsed')
          const actions = allowedActions({
            ...readConfig(ctx),
            x, left, right, leftOpen,
            rightOpen: sidebarRight.isExpanded(),
            inRightPanel: Boolean(target?.closest('[data-sidebar-right-panel]')),
            mounted: sidebarRight.mounted.getSnapshot() !== undefined,
          })
          const leftDrawer = leftOpen ? document.querySelector('[data-shortcut-modal="sidebar"]') : null
          return actions.filter(action => !hasOtherOverlay(action === 'closeLeft' ? leftDrawer : null))
        }

        function validActions() {
          const frame = currentFrame()
          if (!gesture || frame !== gesture.frame || hasSelection()) return []
          return currentActions(frame, gesture.x, gesture.target)
            .filter(action => gesture.actions.includes(action))
        }

        function onStart(event) {
          cancel()
          if (event.touches.length !== 1 || hasSelection()) return
          const frame = currentFrame()
          if (!frame) return

          const target = event.target?.closest ? event.target : event.target?.parentElement
          if (!target) return

          const touch = event.touches[0]
          const actions = currentActions(frame, touch.clientX, target)
          if (actions.length === 0) return

          const isOpening = actions.some(action => action === 'openLeft' || action === 'openRight')
          if (target.closest(isOpening ? OPEN_BLOCKERS : CLOSE_BLOCKERS)) return
          if (isOpening && isHorizontalScroller(target, frame)) return

          gesture = {
            frame, target, actions,
            id: touch.identifier,
            x: touch.clientX,
            y: touch.clientY,
            locked: null,
          }
        }

        function onMove(event) {
          if (!gesture) return
          const touch = event.touches[0]
          if (event.touches.length !== 1 || touch.identifier !== gesture.id) {
            cancel()
            return
          }

          const actions = validActions()
          if (actions.length === 0 || (gesture.locked && !actions.includes(gesture.locked))) {
            cancel()
            return
          }

          if (!gesture.locked) {
            const dx = touch.clientX - gesture.x
            const dy = touch.clientY - gesture.y
            if (Math.max(Math.abs(dx), Math.abs(dy)) <= DEAD_ZONE) return

            const direction = Math.sign(dx)
            const action = Math.abs(dy) <= Math.abs(dx)
              ? actions.find(candidate => DIRECTIONS[candidate] === direction)
              : undefined
            if (!action) {
              cancel()
              return
            }
            if ((action === 'closeLeft' || action === 'closeRight') &&
                hasScrollableAncestorInDirection(gesture.target, gesture.frame, direction)) {
              cancel()
              return
            }
            gesture.locked = action
          }

          if (event.cancelable) event.preventDefault()
        }

        function onEnd(event) {
          if (!gesture) return
          const { id, x, y, locked } = gesture
          const touch = Array.from(event.changedTouches).find(item => item.identifier === id)
          const actions = validActions()
          cancel()

          if (event.touches.length !== 0 || !touch || !locked || !actions.includes(locked)) return
          const dx = touch.clientX - x
          const dy = touch.clientY - y
          if (!meetsThreshold(dx, dy) || Math.sign(dx) !== DIRECTIONS[locked]) return

          if (locked === 'openLeft' || locked === 'closeLeft') {
            ctx.layout.toggleSidebar()
          } else {
            sidebarRight.toggleExpanded()
          }
        }

        function onSelectionChange() {
          if (hasSelection()) cancel()
        }

        function onVisibilityChange() {
          if (document.hidden) cancel()
        }

        const listeners = [
          [document, 'pointerdown', switchGuard.onPointerDown, true],
          [document, 'touchstart', onStart, { capture: true, passive: true }],
          [document, 'touchmove', onMove, { capture: true, passive: false }],
          [document, 'touchend', onEnd, { capture: true, passive: true }],
          [document, 'touchcancel', cancel, { capture: true, passive: true }],
          [document, 'selectionchange', onSelectionChange, true],
          [document, 'selectstart', cancel, true],
          [window, 'blur', cancel, true],
          [document, 'visibilitychange', onVisibilityChange, true],
        ]

        for (const [target, type, handler, options] of listeners) {
          target.addEventListener(type, handler, options)
        }

        return () => {
          cancel()
          switchGuard.dispose()
          for (const [target, type, handler, options] of listeners) {
            target.removeEventListener(type, handler, options)
          }
        }
      })
    }

    return {
      inject: ['layout', 'sidebarRight', 'slots', 'configForms'],
      apply,
      __test: { allowedActions, meetsThreshold, readConfig, isPageContainer, canScrollToward },
    }
  },
})
