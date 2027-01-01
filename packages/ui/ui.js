// What the components of stinger.ui need beyond the browser's own dialogs, popovers and selects:
// arrow keys, search, right clicks, tooltips and the theme. It finds them by their attributes and
// listens on the window, so a page may redraw at any time. What it writes into the page itself is
// written again by `sync` after a drawing has removed it.
{
  const root = document.documentElement
  const up = (node, selector) => node instanceof Element ? node.closest(selector) : null
  const all = (selector, within = document) => [...within.querySelectorAll(selector)]
  const set = (node, name, value) => { if (node.getAttribute(name) !== value) value === null ? node.removeAttribute(name) : node.setAttribute(name, value) }
  const lost = () => !document.activeElement || document.activeElement === document.body

  // A busy button keeps the focus, so it is not `disabled`, and its clicks end here.
  addEventListener('click', event => {
    if (up(event.target, '[aria-disabled="true"]')) { event.preventDefault(); event.stopImmediatePropagation() }
  }, true)

  addEventListener('click', event => {
    const button = up(event.target, '[commandfor]')
    if (button && !('commandForElement' in button)) {
      const dialog = document.getElementById(button.getAttribute('commandfor'))
      if (button.getAttribute('command') === 'close') dialog?.close()
      else if (dialog && !dialog.open) dialog.showModal()
    }
    if (up(event.target, '[data-closes]')) up(event.target, 'dialog')?.close()
    const item = up(event.target, '[role^="menuitem"], [role="option"]')
    if (item) up(item, '[popover]')?.hidePopover()
  })

  /* Dialogs. One with `data-open` belongs to the page: it closes when the page says so, and every
     way out presses the button that tells the page. */

  const leave = dialog => dialog.dataset.open ? dialog.querySelector('[data-closer]')?.click() : dialog.close()
  addEventListener('cancel', event => {
    if (event.target.matches?.('dialog[data-open]')) { event.preventDefault(); leave(event.target) }
  }, true)
  addEventListener('close', event => {
    // A browser may close it against our will, for example at the second Escape. This event comes
    // late, so the page may also have opened it again.
    if (event.target.dataset?.open === 'true' && !event.target.open) leave(event.target)
    // What opened it is gone.
    if (lost()) document.querySelector('main')?.focus({ preventScroll: true })
  }, true)

  const beside = ({ target, clientX: x, clientY: y }) => {
    if (!target.matches?.('dialog:modal:not([data-keep])')) return false
    const box = target.getBoundingClientRect()
    return x < box.left || x > box.right || y < box.top || y > box.bottom
  }
  // Both ends of the click count: selecting text may end outside.
  let began = false
  addEventListener('pointerdown', event => { began = beside(event) })
  addEventListener('click', event => { if (began && beside(event)) leave(event.target) })

  /* Menus */

  const hasPlace = CSS.supports('position-area', 'bottom')
  let placing = false

  function place(menu, x, y, above = y) {
    const put = (x, y) => { root.style.setProperty('--place-x', `${x}px`); root.style.setProperty('--place-y', `${y}px`) }
    // In the corner it has the size it likes.
    root.dataset.place = ''
    put(0, 0)
    const { width, height } = menu.getBoundingClientRect()
    put(Math.max(8, Math.min(x, innerWidth - width - 8)), Math.max(8, y + height + 8 > innerHeight ? above - height : y))
  }

  function openAt(menu, x, y) {
    if (menu.matches(':popover-open')) menu.hidePopover()
    placing = true
    menu.showPopover()
    placing = false
    place(menu, x, y)
  }

  const items = menu => all('[role^="menuitem"]:not(:disabled)', menu)
  const opener = menu => document.querySelector(`[popovertarget="${CSS.escape(menu.id)}"]`)

  // The browser tells of an opening only after the next key may have come, so this can run twice.
  const enter = box => { if (!box.contains(document.activeElement)) ('finder' in box.dataset ? box.querySelector('input') : items(box)[0])?.focus() }

  addEventListener('beforetoggle', event => {
    if (event.newState === 'open' && event.target.matches('.float') && !placing) delete root.dataset.place
  }, true)
  addEventListener('toggle', event => {
    const box = event.target
    if (!box.matches('.float')) return
    const open = box.matches(':popover-open'), finder = 'finder' in box.dataset
    if (!open && finder) { box.querySelector('input').value = ''; active = '' }
    if (!open) { if (lost()) opener(box)?.focus({ preventScroll: true }); return }
    if (finder) find(box)
    const from = opener(box)?.getBoundingClientRect()
    if (!hasPlace && from && !('place' in root.dataset)) place(box, from.left, from.bottom + 4, from.top - 4)
    enter(box)
  }, true)

  addEventListener('contextmenu', event => {
    const area = up(event.target, '[data-context]'), menu = area && document.getElementById(area.dataset.context)
    if (!menu || up(event.target, 'input, textarea')) return
    event.preventDefault()
    const show = () => openAt(menu, event.clientX, event.clientY)
    if (!event.buttons) return show()
    // The button is still down, and letting go of it beside a popover closes the popover.
    const ended = new AbortController()
    for (const end of ['pointerup', 'pointercancel']) addEventListener(end, () => { ended.abort(); setTimeout(show) }, { signal: ended.signal })
  })

  let typed = '', typedAt = 0
  function menuKey(event, menu) {
    const list = items(menu), at = list.indexOf(document.activeElement)
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[event.key]
    if (to !== undefined) { event.preventDefault(); list.at(to % list.length)?.focus() }
    else if (event.key === 'Tab') menu.hidePopover()
    else if (event.key.length === 1 && event.key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      typed = (event.timeStamp - typedAt < 700 ? typed : '') + event.key.toLowerCase()
      typedAt = event.timeStamp
      // The same letter again goes on to the next item.
      const wanted = new Set(typed).size === 1 ? typed[0] : typed
      const from = at + (wanted.length === 1 ? 1 : 0)
      const after = [...list.slice(from), ...list.slice(0, from)]
      after.find(item => item.textContent.trim().toLowerCase().startsWith(wanted))?.focus()
    }
  }

  /* Radio buttons, toggle groups and tabs: the arrow keys move and choose. */

  function rove(event, group) {
    const list = all('[role="radio"]:not(:disabled), [role="tab"]:not(:disabled)', group), at = list.indexOf(document.activeElement)
    const step = { ArrowRight: 1, ArrowLeft: -1, ...(group.role !== 'tablist' && { ArrowDown: 1, ArrowUp: -1 }) }[event.key]
    const to = event.key === 'Home' ? 0 : event.key === 'End' ? -1 : step && at + step
    if (to === undefined || at < 0) return
    event.preventDefault()
    const next = list.at(to % list.length)
    next.focus()
    next.click()
  }

  /* The select with a search field. Only one is open at a time, and `active` is its current row. */

  let active = ''
  function find(box) {
    const input = box.querySelector('input'), words = input.value.toLowerCase().split(/\s+/)
    const rows = all('[role="option"]', box)
    for (const row of rows) {
      const text = `${row.textContent} ${row.dataset.words}`.toLowerCase()
      set(row, 'hidden', words.every(word => text.includes(word)) ? null : '')
    }
    const shown = rows.filter(row => !row.hidden)
    const row = shown.find(row => row.id === active) ?? shown.find(row => row.ariaSelected === 'true') ?? shown[0]
    for (const other of rows) set(other, 'data-active', other === row ? '' : null)
    set(input, 'aria-activedescendant', row?.id ?? null)
    return { shown, row }
  }

  function finderKey(event, box) {
    if (event.isComposing) return
    if (event.key === 'Tab') return box.hidePopover()
    const { shown, row } = find(box), step = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (event.key === 'Enter') { event.preventDefault(); row?.click() }
    if (!step || !row) return
    event.preventDefault()
    active = shown.at((shown.indexOf(row) + step) % shown.length).id
    find(box).row.scrollIntoView({ block: 'nearest' })
  }

  addEventListener('input', event => {
    const box = up(event.target, '[data-finder]')
    if (box) { active = ''; find(box).row?.scrollIntoView({ block: 'nearest' }) }
  })
  // The focus stays in the search field.
  addEventListener('mousedown', event => { if (up(event.target, '[role="option"]')) event.preventDefault() })

  addEventListener('keydown', event => {
    if (event.key === 'Escape') hush()
    if (event.defaultPrevented) return
    const { target } = event
    const menu = up(target, '[role="menu"]'), box = up(target, '[data-finder]'), group = up(target, '[data-rove]')
    if (menu) menuKey(event, menu)
    else if (box) finderKey(event, box)
    else if (group) rove(event, group)
    else if (up(target, '[popovertarget]') && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
      event.preventDefault()
      const box = document.getElementById(target.getAttribute('popovertarget'))
      if (!box.matches(':popover-open')) target.click()
      enter(box)
    }
    else if (up(target, '[data-context]') && (event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) {
      event.preventDefault()
      const { left, bottom } = target.getBoundingClientRect()
      openAt(document.getElementById(up(target, '[data-context]').dataset.context), left, bottom)
    }
  })

  /* Tooltips. There is one, outside of what pages draw. It is for the eyes only: `aria-description`
     or the name of the control says the same. */

  const tip = Object.assign(document.createElement('div'), { className: 'tooltip', popover: 'manual', ariaHidden: 'true' })
  root.append(tip)
  let told = null, later = 0

  function hush() {
    clearTimeout(later)
    told = null
    if (tip.matches(':popover-open')) tip.hidePopover()
  }
  function tell(control, wait) {
    hush()
    told = control
    later = setTimeout(() => {
      if (!control.isConnected) return hush()
      tip.textContent = control.dataset.tip
      tip.showPopover()
      seat()
    }, wait)
  }
  function seat() {
    const at = told.getBoundingClientRect(), { width, height } = tip.getBoundingClientRect()
    tip.style.left = `${Math.max(8, Math.min(at.left + at.width / 2 - width / 2, innerWidth - width - 8))}px`
    tip.style.top = `${at.top > height + 12 ? at.top - height - 6 : at.bottom + 6}px`
  }
  addEventListener('pointerover', event => {
    if (event.pointerType === 'touch' || tip.contains(event.target)) return clearTimeout(later)
    const control = up(event.target, '[data-tip]')
    if (control === told) return clearTimeout(tip.matches(':popover-open') ? later : 0)
    if (control) tell(control, 400)
    // There is time to move the pointer onto the tooltip.
    else if (told && !told.matches(':focus-visible')) { clearTimeout(later); later = setTimeout(hush, 150) }
  })
  addEventListener('focusin', event => {
    const control = up(event.target, '[data-tip]')
    if (control?.matches(':focus-visible')) tell(control, 0)
    else if (!control) hush()
  })
  addEventListener('pointerdown', event => { if (!tip.contains(event.target)) hush() }, true)
  // The focus itself may scroll the page.
  addEventListener('scroll', () => { if (tip.matches(':popover-open')) seat() }, true)

  /* Toasts go after six seconds in which nobody points at them or is inside. */

  const ages = new WeakMap()
  setInterval(() => {
    if (document.hidden || document.querySelector('.toasts:is(:hover, :focus-within)')) return
    for (const toast of all('.toast[data-passes]')) {
      const age = (ages.get(toast) ?? 0) + 1
      ages.set(toast, age)
      if (age === 6) toast.querySelector('[data-closer]').click()
    }
  }, 1000)

  /* The theme. The server may read the cookie too, so that the first paint is right. */

  const theme = () => document.cookie.match(/(?:^|; )theme=(light|dark)/)?.[1] ?? ''
  addEventListener('click', event => {
    const button = up(event.target, '[data-theme-choice]')
    if (!button) return
    const choice = button.dataset.themeChoice
    document.cookie = `theme=${choice}; Path=/; SameSite=Lax; Max-Age=${choice ? 31536000 : 0}${location.protocol === 'https:' ? '; Secure' : ''}`
    sync()
  })

  function sync() {
    const choice = theme()
    set(root, 'data-theme', choice || null)
    for (const button of all('[data-theme-choice]')) set(button, 'aria-pressed', `${button.dataset.themeChoice === choice}`)
    for (const dialog of all('dialog[data-open]')) {
      const open = dialog.dataset.open === 'true'
      if (open && !dialog.matches(':modal')) { dialog.open = false; dialog.showModal() }
      else if (!open && dialog.open) dialog.close()
    }
    const box = document.querySelector('[data-finder]:popover-open')
    if (box) find(box)
    if (told && !told.isConnected) hush()
  }
  sync()
  new MutationObserver(sync).observe(root, { subtree: true, childList: true, attributeFilter: ['data-open', 'hidden', 'data-active', 'aria-activedescendant', 'aria-pressed'] })
}
