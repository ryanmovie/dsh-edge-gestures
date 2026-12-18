window.__ModuleLoader__.load({
  id: 'dsh-edge-gestures',
  factory(require) {
    const EDGE_BAND = 32
    const DEAD_ZONE = 12
    const TRIGGER_DISTANCE = 56
    const HORIZONTAL_RATIO = 1.5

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

    function allowedActions({ x, left, right, leftOpen, rightOpen, inRightPanel, mounted }) {
      const actions = []
      if (leftOpen || rightOpen) {
        if (leftOpen) actions.push('closeLeft')
        if (rightOpen && inRightPanel) actions.push('closeRight')
        return actions
      }
      if (x >= left && x - left < EDGE_BAND) actions.push('openLeft')
      if (mounted && x <= right && right - x < EDGE_BAND) actions.push('openRight')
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
            ['auto', 'scroll', 'overlay'].includes(window.getComputedStyle(element).overflowX)) {
          return true
        }
      }
      return false
    }

    function apply(ctx) {
      const sidebarRight = ctx.get('sidebarRight')

      ctx.effect(() => {
        let gesture = null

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

          const blockers = actions.some(action => action === 'openLeft' || action === 'openRight')
            ? OPEN_BLOCKERS
            : CLOSE_BLOCKERS
          if (target.closest(blockers) || isHorizontalScroller(target, frame)) return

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

            const action = Math.abs(dy) <= Math.abs(dx)
              ? actions.find(candidate => DIRECTIONS[candidate] === Math.sign(dx))
              : undefined
            if (!action) {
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
          for (const [target, type, handler, options] of listeners) {
            target.removeEventListener(type, handler, options)
          }
        }
      })
    }

    return {
      inject: ['layout', 'sidebarRight'],
      apply,
      __test: { allowedActions, meetsThreshold },
    }
  },
})
