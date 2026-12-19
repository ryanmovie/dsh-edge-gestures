if (typeof window !== 'undefined' && window.__ModuleLoader__) {
  window.__ModuleLoader__.load({
    id: 'dsh-edge-probe',
    factory(require) {
      const module = { exports: {} }

      const START_DELAY_MS = 1800
      const RESIZE_SETTLE_MS = 500
      const PANEL_SETTLE_MS = 120
      const GESTURE_SETTLE_MS = 150
      const SELECTION_SETTLE_MS = 50
      const RESTORE_SETTLE_MS = 300
      const RESULT_HOLD_MS = 1500
      const NARROW_WIDTH = 520
      const NARROW_HEIGHT = 800
      const CONFIG_POLL_MS = 50
      const CONFIG_TIMEOUT_MS = 2000
      const DEFAULT_CONFIG = { leftGesture: true, rightGesture: true, autoFocusOnSwitch: false }

      function wait(delayMs) {
        return new Promise(resolve => setTimeout(resolve, delayMs))
      }

      function point(x, y) {
        return { clientX: x, clientY: y, identifier: 1 }
      }

      function createTouch(target, coords) {
        return new Touch({
          identifier: coords.identifier,
          target,
          clientX: coords.clientX,
          clientY: coords.clientY,
        })
      }

      function dispatchTouch(target, type, coords, active) {
        const touch = createTouch(target, coords)
        target.dispatchEvent(new TouchEvent(type, {
          bubbles: true,
          cancelable: true,
          touches: active ? [touch] : [],
          targetTouches: active ? [touch] : [],
          changedTouches: [touch],
        }))
      }

      function swipe(target, fromX, fromY, toX, toY) {
        if (!(target instanceof Element)) return false

        const start = point(fromX, fromY)
        const middle = point(
          fromX + (toX - fromX) / 2,
          fromY + (toY - fromY) / 2
        )
        const end = point(toX, toY)

        dispatchTouch(target, 'touchstart', start, true)
        dispatchTouch(target, 'touchmove', middle, true)
        dispatchTouch(target, 'touchmove', end, true)
        dispatchTouch(target, 'touchend', end, false)
        return true
      }

      function getFrame() {
        const column = document.querySelector('[data-rightbar-col]')
        return column ? column.parentElement : null
      }

      function readState(sidebarRight) {
        const frame = getFrame()
        return {
          frame,
          leftOpen: frame ? !frame.hasAttribute('data-sidebar-collapsed') : false,
          rightOpen: Boolean(sidebarRight && sidebarRight.isExpanded()),
          drawer: frame ? frame.hasAttribute('data-sidebar-drawer') : false,
        }
      }

      function getChatTarget() {
        return document.querySelector('[data-chat-flow]')
          || document.querySelector('[data-conversation-scroll]')
          || document.body
      }

      function getRightPanelTarget() {
        const openNode = document.querySelector('[data-sidebar-right-open]')
        if (openNode && openNode.closest('[data-sidebar-right-panel]')) {
          return openNode
        }
        return document.querySelector('[data-sidebar-right-panel]')
      }

      function getSelection() {
        return typeof window.getSelection === 'function' ? window.getSelection() : null
      }

      function selectChatText() {
        const containers = [
          document.querySelector('[data-chat-flow]'),
          document.querySelector('[data-conversation-scroll]'),
        ].filter(Boolean)
        const selection = getSelection()
        if (!selection) return null

        for (const container of containers) {
          const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT)
          let textNode
          while ((textNode = walker.nextNode())) {
            const text = textNode.nodeValue || ''
            const start = text.search(/\S/)
            if (start === -1) continue

            const range = document.createRange()
            range.setStart(textNode, start)
            range.setEnd(textNode, Math.min(text.length, start + 3))
            selection.removeAllRanges()
            selection.addRange(range)
            if (!selection.isCollapsed) return selection
          }
        }
        return null
      }

      async function closePanels(layout, sidebarRight, settleMs) {
        let state = readState(sidebarRight)

        if (state.frame && state.leftOpen && layout && typeof layout.toggleSidebar === 'function') {
          layout.toggleSidebar()
          await wait(settleMs)
          state = readState(sidebarRight)
        }

        if (state.rightOpen && sidebarRight && typeof sidebarRight.toggleExpanded === 'function') {
          sidebarRight.toggleExpanded()
          await wait(settleMs)
          state = readState(sidebarRight)
        }

        return state
      }

      async function prepareClosed(layout, sidebarRight) {
        const state = readState(sidebarRight)
        if (!state.leftOpen && !state.rightOpen) return state
        return closePanels(layout, sidebarRight, PANEL_SETTLE_MS)
      }

      async function waitForSnapshot(form, predicate) {
        if (!form) return null
        const attempts = Math.floor(CONFIG_TIMEOUT_MS / CONFIG_POLL_MS) + 1
        for (let attempt = 0; attempt < attempts; attempt++) {
          const snapshot = form.getSnapshot()
          if (predicate(snapshot)) return snapshot
          if (attempt + 1 < attempts) await wait(CONFIG_POLL_MS)
        }
        return null
      }

      async function setConfig(form, field, value) {
        if (!form) return false
        const snapshot = form.getSnapshot()
        if (snapshot?.status === 'ready') {
          if (snapshot.value?.[field] === value) return true
          if (!snapshot.writable) return false
        }
        if (!(await form.set(field, value))) return false
        const updated = await waitForSnapshot(form, item =>
          item?.status === 'ready' && item.value?.[field] === value)
        return Boolean(updated)
      }

      async function restoreDefaults(form) {
        let restored = true
        for (const [field, value] of Object.entries(DEFAULT_CONFIG)) {
          try {
            if (!(await setConfig(form, field, value))) restored = false
          } catch {
            restored = false
          }
        }
        return restored
      }

      function mainComposer() {
        return Array.from(document.querySelectorAll('[data-composer-input], [data-composer-card] textarea'))
          .find(input => !input.closest('[data-sidenote-chat-session]'))
      }

      async function sessionPointerDown(layout, sidebarRight) {
        const state = readState(sidebarRight)
        if (!state.frame || !state.drawer) return false
        if (!state.leftOpen) {
          layout.toggleSidebar()
          await wait(PANEL_SETTLE_MS)
        }
        const row = document.querySelector('[data-sidebar-drawer] [data-row-key^="session:"]')
        if (!row || !mainComposer()) return false
        row.dispatchEvent(new PointerEvent('pointerdown', {
          bubbles: true, cancelable: true, pointerType: 'touch',
        }))
        // Close the drawer without switching sessions so the composer can be tested directly.
        await closePanels(layout, sidebarRight, PANEL_SETTLE_MS)
        return true
      }

      async function testSwitchGuard(form, layout, sidebarRight, results) {
        if (!(await setConfig(form, 'autoFocusOnSwitch', false))) return
        if (!(await sessionPointerDown(layout, sidebarRight))) return
        const input = mainComposer()
        if (!input) return
        input.focus()
        results.switchGuard = document.activeElement !== input || input.hasAttribute('inert')
        await wait(600)
        const restored = mainComposer()
        if (restored) {
          restored.focus()
          results.switchGuardReleased = !restored.hasAttribute('inert') && document.activeElement === restored
          restored.blur()
        }

        if (!(await setConfig(form, 'autoFocusOnSwitch', true))) return
        if (await sessionPointerDown(layout, sidebarRight)) {
          const unguarded = mainComposer()
          if (unguarded) {
            unguarded.focus()
            results.autoFocusEnabled = !unguarded.hasAttribute('inert') && document.activeElement === unguarded
            unguarded.blur()
          }
        }
      }

      async function runProbe(ctx) {
        const results = {
          narrow: false,
          centerRight: false,
          centerLeft: false,
          edgeOpenLeft: false,
          edgeCloseLeft: false,
          edgeCloseLeftPanel: false,
          edgeOpenRight: false,
          wrongDir: false,
          edgeCloseRight: false,
          selectionGuard: false,
          shortAndVertical: false,
          configDefaults: false,
          leftGestureDisabled: false,
          leftGestureRestored: false,
          switchGuard: false,
          switchGuardReleased: false,
          autoFocusEnabled: false,
          configRestored: false,
          pageScrollerCloseRight: false,
          restoredClosed: false,
        }

        const root = document.documentElement
        const origTitle = document.title
        const origWidth = window.outerWidth || window.innerWidth
        const origHeight = window.outerHeight || window.innerHeight
        const hadWindowsTitlebar = root.hasAttribute('data-windows-titlebar')
        const windowsTitlebarValue = root.getAttribute('data-windows-titlebar')
        const layout = ctx.get('layout')
        const sidebarRight = ctx.get('sidebarRight')
        const form = ctx.configForms?.get('dsh-edge-gestures')

        try {
          root.removeAttribute('data-windows-titlebar')
          window.resizeTo(NARROW_WIDTH, NARROW_HEIGHT)
          await wait(RESIZE_SETTLE_MS)

          const snapshot = await waitForSnapshot(form, item => item?.status === 'ready')
          results.configDefaults = Boolean(snapshot) &&
            Object.entries(DEFAULT_CONFIG).every(([field, value]) => snapshot.value?.[field] === value)
          await restoreDefaults(form)

          let state = await closePanels(layout, sidebarRight, PANEL_SETTLE_MS)
          results.narrow = Boolean(
            state.frame && state.drawer && !state.leftOpen && !state.rightOpen
          )

          getSelection()?.removeAllRanges()
          await wait(SELECTION_SETTLE_MS)

          if (state.frame && state.drawer) {
            state = await prepareClosed(layout, sidebarRight)
            if (state.frame && state.drawer && !state.leftOpen && !state.rightOpen) {
              const target = getChatTarget()
              if (swipe(target, 260, 200, 160, 200)) {
                await wait(GESTURE_SETTLE_MS)
                const after = readState(sidebarRight)
                results.centerRight = !after.leftOpen && !after.rightOpen
              }
            }

            state = await prepareClosed(layout, sidebarRight)
            if (state.frame && state.drawer && !state.leftOpen && !state.rightOpen) {
              const target = getChatTarget()
              if (swipe(target, 260, 200, 360, 200)) {
                await wait(GESTURE_SETTLE_MS)
                const after = readState(sidebarRight)
                results.centerLeft = !after.leftOpen && !after.rightOpen
              }
            }

            state = await prepareClosed(layout, sidebarRight)
            if (state.frame && state.drawer && !state.leftOpen && !state.rightOpen) {
              const target = getChatTarget()
              if (swipe(target, 16, 200, 96, 200)) {
                await wait(GESTURE_SETTLE_MS)
                results.edgeOpenLeft = readState(sidebarRight).leftOpen
              }
            }

            state = readState(sidebarRight)
            if (!state.leftOpen) {
              state = await prepareClosed(layout, sidebarRight)
              if (layout && typeof layout.toggleSidebar === 'function') {
                layout.toggleSidebar()
                await wait(PANEL_SETTLE_MS)
                state = readState(sidebarRight)
              }
            }
            if (state.frame && state.drawer && state.leftOpen && !state.rightOpen) {
              if (swipe(document.body, 260, 200, 160, 200)) {
                await wait(GESTURE_SETTLE_MS)
                results.edgeCloseLeft = !readState(sidebarRight).leftOpen
              }
            }

            state = readState(sidebarRight)
            if (!state.leftOpen && layout && typeof layout.toggleSidebar === 'function') {
              layout.toggleSidebar()
              await wait(PANEL_SETTLE_MS)
              state = readState(sidebarRight)
            }
            if (state.frame && state.drawer && state.leftOpen) {
              const leftDrawer = document.querySelector('[data-shortcut-modal="sidebar"]')
              if (leftDrawer && swipe(leftDrawer, 260, 200, 160, 200)) {
                await wait(GESTURE_SETTLE_MS)
                results.edgeCloseLeftPanel = !readState(sidebarRight).leftOpen
              }
            }

            state = await prepareClosed(layout, sidebarRight)
            if (state.frame && state.drawer && !state.leftOpen && !state.rightOpen) {
              const target = getChatTarget()
              if (swipe(target, 504, 200, 424, 200)) {
                await wait(GESTURE_SETTLE_MS)
                results.edgeOpenRight = readState(sidebarRight).rightOpen
              }
            }

            let rightPanel = getRightPanelTarget()
            state = readState(sidebarRight)
            if (state.rightOpen && rightPanel) {
              if (swipe(rightPanel, 260, 200, 160, 200)) {
                await wait(GESTURE_SETTLE_MS)
                results.wrongDir = readState(sidebarRight).rightOpen
              }
            }

            rightPanel = getRightPanelTarget()
            state = readState(sidebarRight)
            if (state.rightOpen && rightPanel) {
              if (swipe(rightPanel, 260, 200, 360, 200)) {
                await wait(GESTURE_SETTLE_MS)
                results.edgeCloseRight = !readState(sidebarRight).rightOpen
              }
            }

            state = await prepareClosed(layout, sidebarRight)
            if (state.frame && state.drawer && !state.leftOpen && !state.rightOpen) {
              const selection = selectChatText()
              if (selection && !selection.isCollapsed) {
                const target = getChatTarget()
                if (swipe(target, 16, 200, 96, 200)) {
                  await wait(GESTURE_SETTLE_MS)
                  const after = readState(sidebarRight)
                  results.selectionGuard = !after.leftOpen && !after.rightOpen
                }
                selection.removeAllRanges()
                await wait(SELECTION_SETTLE_MS)
              } else {
                getSelection()?.removeAllRanges()
              }
            }

            state = await prepareClosed(layout, sidebarRight)
            if (state.frame && state.drawer && !state.leftOpen && !state.rightOpen) {
              let shortOk = false
              let verticalOk = false

              if (swipe(getChatTarget(), 16, 200, 40, 200)) {
                await wait(GESTURE_SETTLE_MS)
                const afterShort = readState(sidebarRight)
                shortOk = !afterShort.leftOpen && !afterShort.rightOpen
              }

              state = await prepareClosed(layout, sidebarRight)
              if (state.frame && state.drawer && !state.leftOpen && !state.rightOpen) {
                if (swipe(getChatTarget(), 16, 100, 96, 220)) {
                  await wait(GESTURE_SETTLE_MS)
                  const afterVertical = readState(sidebarRight)
                  verticalOk = !afterVertical.leftOpen && !afterVertical.rightOpen
                }
              }

              results.shortAndVertical = shortOk && verticalOk
            }

            state = await prepareClosed(layout, sidebarRight)
            if (state.frame && state.drawer && !state.leftOpen && !state.rightOpen &&
                await setConfig(form, 'leftGesture', false)) {
              if (swipe(getChatTarget(), 16, 200, 96, 200)) {
                await wait(GESTURE_SETTLE_MS)
                results.leftGestureDisabled = !readState(sidebarRight).leftOpen
              }
              results.leftGestureRestored = await setConfig(form, 'leftGesture', true)
            }

            await prepareClosed(layout, sidebarRight)
            await testSwitchGuard(form, layout, sidebarRight, results)

            state = await prepareClosed(layout, sidebarRight)
            if (state.frame && state.drawer && !state.leftOpen && !state.rightOpen &&
                typeof sidebarRight.toggleExpanded === 'function' &&
                sidebarRight.mounted?.getSnapshot?.() !== undefined) {
              sidebarRight.toggleExpanded()
              await wait(GESTURE_SETTLE_MS)
              state = readState(sidebarRight)
              const rightPanelTarget = state.rightOpen ? getRightPanelTarget() : null
              const panelHost = rightPanelTarget?.closest('[data-sidebar-right-panel]')
              const heightReference = rightPanelTarget?.closest('[data-dockkit-pane-body]')
                || rightPanelTarget?.closest('[data-sidebar-right-panel], [data-dockkit-pane], [data-dockkit-float]')
              if (panelHost && heightReference) {
                const panelRect = panelHost.getBoundingClientRect()
                const referenceRect = heightReference.getBoundingClientRect()
                const width = Math.max(Math.round(panelHost.clientWidth || panelRect.width), NARROW_WIDTH)
                const height = Math.max(
                  Math.round(heightReference.clientHeight || referenceRect.height),
                  NARROW_HEIGHT
                )
                const scroller = document.createElement('div')
                const content = document.createElement('div')
                scroller.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;overflow:auto;box-sizing:border-box;opacity:0;pointer-events:none;z-index:2147483647;`
                content.style.cssText = `width:${width + 120}px;height:${height + 100}px;`
                scroller.appendChild(content)
                rightPanelTarget.appendChild(scroller)
                try {
                  const ready = heightReference.clientHeight > 0 &&
                    scroller.clientHeight >= heightReference.clientHeight * 0.9 &&
                    scroller.clientWidth > 0 &&
                    scroller.scrollWidth > scroller.clientWidth + 1 &&
                    Boolean(scroller.closest('[data-sidebar-right-panel]')) &&
                    !scroller.closest('[data-dockkit-tab], [data-composer-card]')
                  if (ready && swipe(scroller, 180, 200, 260, 200)) {
                    results.pageScrollerCloseRight = !readState(sidebarRight).rightOpen
                  }
                } finally {
                  scroller.remove()
                }
              }
            }
          }
        } catch {
        } finally {
          results.configRestored = await restoreDefaults(form)
          try {
            getSelection()?.removeAllRanges()
            const finalState = await closePanels(layout, sidebarRight, PANEL_SETTLE_MS)
            results.restoredClosed = Boolean(
              finalState.frame && !finalState.leftOpen && !finalState.rightOpen
            )
          } catch {
            results.restoredClosed = false
          }

          try {
            window.resizeTo(origWidth, origHeight)
            if (hadWindowsTitlebar) {
              root.setAttribute('data-windows-titlebar', windowsTitlebarValue ?? '')
            }
          } catch {
          }
          await wait(RESTORE_SETTLE_MS)
        }

        document.title = 'EDGE_PROBE_RESULT ' + JSON.stringify(results)
        await wait(RESULT_HOLD_MS)
        document.title = origTitle
      }

      function apply(ctx) {
        setTimeout(() => {
          runProbe(ctx)
        }, START_DELAY_MS)
      }

      module.exports = { inject: ['layout', 'sidebarRight', 'configForms'], apply }
      return module.exports
    },
  })
}
