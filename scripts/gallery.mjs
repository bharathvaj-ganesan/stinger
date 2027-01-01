// Uses every component of stinger.ui in headless Chrome: with the keyboard, in both themes, on a phone and without
// scripts. scripts/gallery.sh starts it with CHECK=1.
//
//   node scripts/gallery.mjs http://127.0.0.1:8090 [FOLDER_FOR_SCREENSHOTS]
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { start } from './chrome.mjs'

const [base, shots] = process.argv.slice(2)
const { tab, step, stop } = await start(base, shots)

const focused = `(e => e.getAttribute('aria-label') ?? e.textContent.trim())(document.activeElement)`
const last = `document.querySelector('#last').textContent`
const KEYS = { ArrowDown: 40, ArrowUp: 38, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, Escape: 27, Tab: 9, Enter: 13 }

// What the page says about itself. These run in the page.
const names = () => {
  const ids = [...document.querySelectorAll('[id]')].map(e => e.id)
  const twice = ids.filter((id, i) => ids.indexOf(id) !== i)
  const broken = []
  for (const name of ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-activedescendant', 'popovertarget', 'commandfor', 'data-context'])
    for (const e of document.querySelectorAll(`[${name}]`)) for (const id of e.getAttribute(name).split(' ')) if (!document.getElementById(id)) broken.push(`${name}=${id}`)
  return { twice, broken }
}
// Text below 4.5:1, or 3:1 when it is large, and edges of controls below 3:1.
const contrast = () => {
  const context = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true })
  const rgba = color => { context.clearRect(0, 0, 1, 1); context.fillStyle = color; context.fillRect(0, 0, 1, 1); const [r, g, b, a] = context.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255] }
  const over = (top, under) => [0, 1, 2].map(i => top[i] * top[3] + under[i] * (1 - top[3])).concat(1)
  const behind = e => { const layers = []; for (let p = e; p; p = p.parentElement) layers.push(rgba(getComputedStyle(p).backgroundColor)); return layers.reverse().reduce((under, top) => over(top, under), [255, 255, 255, 1]) }
  const light = c => { const [r, g, b] = c.map(v => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
  const ratio = (a, b) => { const [x, y] = [light(a), light(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
  const bad = []
  for (const e of document.querySelectorAll('body *')) {
    if (!e.checkVisibility() || e.closest('.unseen, [aria-busy=true], [aria-disabled=true], :disabled, .choice:has(:disabled), script')) continue
    const style = getComputedStyle(e), back = behind(e)
    if ([...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())) {
      const got = ratio(over(rgba(style.color), back), back), size = parseFloat(style.fontSize)
      if (got < (size >= 24 || size >= 18.66 && style.fontWeight >= 700 ? 3 : 4.5)) bad.push(`${e.className || e.tagName} "${e.textContent.trim().slice(0, 30)}" ${got.toFixed(2)}`)
    }
    if (e.matches('input.input:not(.input-group > *), select, textarea, .opener, .input-group, .check:not(:checked, [aria-checked=true]), .radio:not(:checked, [aria-checked=true]), .switch:not(:checked, [aria-checked=true]), .button.outline')) {
      const under = behind(e.parentElement), got = ratio(over(rgba(style.borderTopColor), under), under)
      if (got < 3) bad.push(`edge of ${e.className} ${got.toFixed(2)}`)
    }
  }
  return bad
}

try {
  const t = await tab()
  const key = (name, text) => t.press(name, name, KEYS[name] ?? name.toUpperCase().charCodeAt(0), text)
  const keys = async list => { for (const k of list) await key(k) }
  const is = (code, want) => t.until(`${code} === ${JSON.stringify(want)}`)
  const focus = selector => t.run(`document.querySelector(${JSON.stringify(selector)}).focus()`)
  const shot = async name => { await new Promise(r => setTimeout(r, 250)); await t.shot(name) }
  const whole = async name => {
    if (!shots) return
    const [width, height] = await t.run(`[innerWidth, document.documentElement.scrollHeight]`)
    for (let y = 0, i = 1; y < height; y += 1600, i++) {
      const { data } = await t.cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { x: 0, y, width, height: Math.min(1600, height - y), scale: 0.5 } })
      writeFileSync(join(shots, `${name}-${i}.png`), Buffer.from(data, 'base64'))
    }
  }

  await t.look(1200, 'light')
  await t.open('/')
  await t.ready()

  await step('IDs are unique, references lead somewhere and every control has a name', async () => {
    assert.deepEqual(await t.run(`(${names})()`), { twice: [], broken: [] })
    await t.cdp('Accessibility.enable')
    const { nodes } = await t.cdp('Accessibility.getFullAXTree')
    const controls = ['button', 'link', 'textbox', 'searchbox', 'spinbutton', 'combobox', 'checkbox', 'switch', 'radio', 'tab', 'progressbar', 'radiogroup', 'tabpanel', 'list', 'table', 'region', 'menuitem', 'dialog', 'alertdialog']
    const list = nodes.filter(n => !n.ignored && controls.includes(n.role?.value))
    assert.ok(list.length > 80, `only ${list.length} controls`)
    // A plain <ul> of errors or pages needs no name.
    assert.deepEqual(list.filter(n => !n.name?.value && n.role.value !== 'list').map(n => n.role.value), [])
    await t.cdp('Accessibility.disable')
  })

  await step('text and edges have enough contrast in both themes', async () => {
    for (const scheme of ['light', 'dark']) {
      await t.look(1200, scheme)
      assert.deepEqual(await t.run(`(${contrast})()`), [], scheme)
      await whole(`page-${scheme}`)
    }
    await t.look(1200, 'light')
  })

  await step('a select and an input show what the page knows', async () => {
    assert.equal(await t.run(`document.querySelector('#field-due').selectedOptions[0].text`), 'This week')
    await t.run(`(e => { e.value = 'month'; e.dispatchEvent(new Event('input', { bubbles: true })) })(document.querySelector('#field-due'))`)
    await is(`document.querySelector('#field-due').selectedOptions[0].text`, 'This month')
  })

  await step('an error belongs to its field', async () => {
    await focus('#field-title'); await t.enter()
    await is(`document.querySelector('#field-title-error')?.textContent`, 'Must not be empty.')
    assert.equal(await t.run(`document.querySelector('#field-title').getAttribute('aria-describedby')`), 'field-title-about field-title-error')
    await t.type('Milk')
    await t.until(`!document.querySelector('#field-title-error')`)
  })

  await step('a busy button keeps the focus and does nothing', async () => {
    await t.enter()
    await t.until(`document.querySelector('#fields [type=submit]').ariaBusy === 'true'`)
    await focus('.button[aria-busy=true]'); await t.enter()
    assert.equal(await t.run(last), 'Nothing yet')
    assert.equal(await t.run(focused), 'Saving')
  })

  await step('a menu opens with the arrow keys, finds what is typed and gives the focus back', async () => {
    await focus('[popovertarget=job-7]')
    await key('ArrowDown')
    await is(focused, 'Retry⌘R')
    await shot('menu')
    await keys(['ArrowDown', 'ArrowDown'])
    await is(focused, 'When it fails') // The disabled item is left out.
    await keys(['End']); await is(focused, 'Delete…')
    await keys(['ArrowDown']); await is(focused, 'Retry⌘R')
    await keys(['ArrowUp']); await is(focused, 'Delete…')
    await key('w'); await is(focused, 'When it fails')
    await key('w'); await is(focused, 'When it is slow')
    await key('Escape')
    await is(focused, 'Actions for Send the weekly summary')
    await t.until(`!document.querySelector('.float:popover-open')`)
    await key('ArrowDown'); await is(focused, 'Retry⌘R')
    await t.enter()
    await is(last, 'Retry Send the weekly summary')
    await is(focused, 'Actions for Send the weekly summary')
    await key('ArrowDown'); await is(focused, 'Retry⌘R')
    await key('Tab')
    await t.until(`!document.querySelector('.float:popover-open') && ${focused} !== 'Retry⌘R'`)
  })

  await step('an open menu stays open while the page changes around it', async () => {
    await focus('[popovertarget=job-9]'); await key('ArrowDown'); await key('ArrowDown')
    await is(focused, 'Rename')
    await t.run(`document.querySelector('.stat[aria-pressed]').click()`)
    await t.until(`document.querySelector('.stat[aria-pressed]').ariaPressed === 'true'`)
    assert.equal(await t.run(focused), 'Rename')
    assert.equal(await t.run(`document.querySelector('.float:popover-open').id`), 'job-9')
    await key('Escape')
  })

  await step('a right click and Shift+F10 open the context menu at their place', async () => {
    await t.run(`document.querySelector('[data-context] button').scrollIntoView({ block: 'center' })`)
    const { x, y } = await t.run(`document.querySelector('[data-context] button').getBoundingClientRect().toJSON()`)
    for (const type of ['mousePressed', 'mouseReleased']) await t.cdp('Input.dispatchMouseEvent', { type, x: x + 20, y: y + 10, button: 'right', buttons: type === 'mousePressed' ? 2 : 0, clickCount: 1 })
    await is(focused, 'Copy')
    await new Promise(r => setTimeout(r, 200))
    const at = await t.run(`document.querySelector('.float:popover-open').getBoundingClientRect().toJSON()`)
    assert.ok(Math.abs(at.x - x - 20) < 1.5 && Math.abs(at.y - y - 10) < 1.5, JSON.stringify(at))
    await key('Escape')
    await focus('[data-context] button')
    await t.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: 'F10', code: 'F10', windowsVirtualKeyCode: 121, modifiers: 8 })
    await is(focused, 'Copy')
    await key('ArrowDown'); await t.enter()
    await is(last, 'Archive')
    await is(focused, 'Right click, or Shift+F10')
  })

  await step('a dialog opens from a menu, and gives the focus back to what opened it', async () => {
    await focus('[popovertarget=job-8]'); await key('ArrowDown'); await key('End'); await t.enter()
    await t.until(`document.querySelector('#delete-8').matches(':modal')`)
    await is(focused, 'Cancel')
    await shot('confirm')
    await key('Escape')
    await t.until(`!document.querySelector('dialog[open]')`)
    await is(focused, 'Actions for Import customers from the old system')
    // A click beside it does not close a question.
    await t.run(`document.querySelector('#delete-8').showModal()`)
    for (const type of ['mousePressed', 'mouseReleased']) await t.cdp('Input.dispatchMouseEvent', { type, x: 5, y: 5, button: 'left', clickCount: 1 })
    assert.equal(await t.run(`document.querySelector('#delete-8').open`), true)
    await t.click('#delete-8 .danger')
    await t.until(`!document.querySelector('dialog[open]') && !document.querySelector('[popovertarget=job-8]')`)
    await is(`document.querySelector('.toast .strong').textContent`, 'Job deleted')
  })

  await step('a click beside a dialog closes it, unless it holds a draft', async () => {
    const beside = async () => { for (const type of ['mousePressed', 'mouseReleased']) await t.cdp('Input.dispatchMouseEvent', { type, x: 5, y: 5, button: 'left', clickCount: 1 }) }
    await t.click('[commandfor=about]')
    await t.until(`document.querySelector('#about').matches(':modal')`)
    await shot('dialog')
    await beside()
    await t.until(`!document.querySelector('#about').open`)
  })

  await step('a dialog of the page opens and closes with its state', async () => {
    const rename = `[...document.querySelectorAll('.card .button')].find(b => b.textContent === 'Rename')`
    await t.run(`${rename}.focus()`); await t.enter()
    await t.until(`document.querySelector('#rename').matches(':modal') && document.activeElement.name === 'name'`)
    await t.type('Re: ')
    await is(`document.querySelector('#field-name').value`, 'Re: Send the weekly summary')
    for (const type of ['mousePressed', 'mouseReleased']) await t.cdp('Input.dispatchMouseEvent', { type, x: 5, y: 5, button: 'left', clickCount: 1 })
    assert.equal(await t.run(`document.querySelector('#rename').open`), true)
    for (let i = 0; i < 2; i++) { // Twice, since the page must have heard of the first time.
      await key('Escape')
      await t.until(`!document.querySelector('#rename').open && document.querySelector('#rename').dataset.open === 'false'`)
      await is(focused, 'Rename')
      await t.enter()
      await t.until(`document.querySelector('#rename').matches(':modal')`)
    }
    await t.enter()
    await t.until(`!document.querySelector('#rename').open && [...document.querySelectorAll('.toast')].some(e => e.textContent.includes('Renamed'))`)
    await is(focused, 'Rename')
  })

  await step('the select with a search field finds by other words, with the keyboard', async () => {
    await focus('#zone'); await key('ArrowDown')
    await t.until(`document.activeElement.role === 'combobox'`)
    const current = `document.getElementById(document.activeElement.getAttribute('aria-activedescendant'))?.querySelector('.grow').firstChild.textContent`
    await is(current, 'Berlin')
    await shot('search-select')
    await t.type('india'); await is(current, 'Kolkata')
    // A drawing in between does not lose the search.
    await t.run(`document.querySelector('.stat[aria-pressed]').click()`)
    await is(`document.querySelectorAll('.finder [role=option]:not([hidden])').length`, 1)
    await t.run(`document.activeElement.select()`); await t.type('nowhere')
    await t.until(`document.querySelector('.finder-none').checkVisibility()`)
    await t.run(`document.activeElement.select()`); await t.type('utc')
    await keys(['ArrowDown', 'ArrowDown', 'ArrowUp'])
    await is(current, 'London')
    await t.run(`document.activeElement.select()`); await t.type('tokyo'); await t.enter()
    await is(`document.querySelector('#zone').textContent.trim()`, 'Tokyo')
    await t.until(`document.activeElement.id === 'zone' && !document.querySelector('.float:popover-open')`)
  })

  await step('arrow keys choose in radio buttons, toggle groups and tabs', async () => {
    const group = name => `[aria-label="${name}"]`
    await focus(`${group('Send a summary')} [aria-checked=true]`)
    await key('ArrowDown'); await is(`document.querySelector('${group('Send a summary')} [aria-checked=true]').parentElement.textContent`, 'Every week')
    await key('ArrowUp'); await key('ArrowUp'); await is(`document.querySelector('${group('Send a summary')} [aria-checked=true]').parentElement.textContent`, 'Never')
    await focus(`${group('View')} [aria-checked=true]`); await key('End'); await is(focused, 'Calendar')
    await focus('#job-runs'); await key('ArrowRight'); await is(`document.querySelector('[role=tabpanel] code').textContent`, 'log')
    assert.equal(await t.run(`document.querySelector('[role=tabpanel]').getAttribute('aria-labelledby')`), 'job-log')
    assert.equal(await t.run(`document.querySelectorAll('[role=tab][tabindex="0"]').length`), 1)
    await t.click('.choice:has([role=switch]:not(input)) span')
    await t.until(`document.querySelector('button[role=switch]').ariaChecked === 'true'`)
  })

  await step('a tooltip shows on focus and when pointed at, and Escape hides it', async () => {
    await key('Tab') // The focus came with the keyboard, which is when it shows.
    await focus('[data-tip^="It runs"]')
    await is(`document.querySelector('.tooltip:popover-open')?.textContent`, 'It runs every night at two.')
    await shot('tooltip')
    await key('Escape'); await t.until(`!document.querySelector('.tooltip:popover-open')`)
    const point = async selector => { const { x, y } = await t.run(`(e => { e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })(document.querySelector(${JSON.stringify(selector)}))`); await t.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }) }
    await point('[aria-label=Archive]')
    await is(`document.querySelector('.tooltip:popover-open')?.textContent`, 'Archive')
    await point('.tooltip'); await new Promise(r => setTimeout(r, 400))
    assert.equal(await t.run(`document.querySelector('.tooltip').matches(':popover-open')`), true, 'the pointer may move onto it')
    await point('h1'); await t.until(`!document.querySelector('.tooltip:popover-open')`)
  })

  await step('loaded data shows each of its states', async () => {
    const show = async name => { await t.run(`[...document.querySelectorAll('.card .actions .button')].find(b => b.textContent === ${JSON.stringify(name)}).click()`) }
    const card = `[...document.querySelectorAll('.card')].find(c => c.querySelector('h2')?.textContent === 'Loaded data')`
    const look = async name => { await t.run(`${card}.scrollIntoView({ block: 'start' })`); await shot(name) }
    await show('Loading'); await t.until(`!!${card}.querySelector('.skeleton')`); await look('loading')
    await show('Failed'); await t.until(`${card}.querySelector('[role=alert]')?.textContent.includes('could not be reached')`); await look('failed')
    await t.run(`${card}.querySelector('.empty .button').focus()`); await t.enter()
    await t.until(`${card}.querySelector('.empty .button').ariaBusy === 'true'`)
    assert.equal(await t.run(focused), 'Try again')
    await show('Empty'); await t.until(`${card}.textContent.includes('No jobs yet')`); await look('empty')
    await show('Old'); await t.until(`${card}.textContent.includes('Could not refresh the jobs') && !!${card}.querySelector('table')`); await look('old')
    await show('Ready'); await t.until(`!${card}.querySelector('.alert')`)
  })

  await step('a toast goes by itself, but not a bad one and not while it is pointed at', async () => {
    await t.cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 5, y: 5 })
    await t.run(`for (const b of document.querySelectorAll('.card .button')) if (/news$/.test(b.textContent) && b.textContent !== 'Send me news') b.click()`)
    await t.until(`document.querySelectorAll('.toast').length >= 2`)
    await shot('toasts')
    await t.until(`document.querySelectorAll('.toast').length === 1 && document.querySelector('.toast').textContent.includes('failed')`)
    await t.click('.toast [data-closer]')
    await t.until(`!document.querySelector('.toast')`)
  })

  await step('the theme is kept, and "like the system" follows it again', async () => {
    const dark = `getComputedStyle(document.documentElement).colorScheme`
    await t.click('[data-theme-choice=dark]')
    await is(dark, 'dark')
    await t.run(`document.querySelector('.stat[aria-pressed]').click()`)
    await is(`document.querySelector('[data-theme-choice=dark]').ariaPressed`, 'true')
    await t.open('/'); await t.ready()
    assert.equal(await t.run(dark), 'dark')
    assert.match(await t.run(`fetch('/').then(r => r.text())`), /^<!DOCTYPE html>\n<html lang="en" data-theme="dark">/, 'the server must know it')
    await t.click('[data-theme-choice=""]')
    await is(dark, 'light dark')
    assert.equal(await t.run('document.cookie'), '')
  })

  await step('on a phone nothing is too wide, and fingers find their targets', async () => {
    await t.cdp('Emulation.setTouchEmulationEnabled', { enabled: true })
    for (const scheme of ['light', 'dark']) { await t.look(390, scheme); await whole(`phone-${scheme}`) }
    assert.deepEqual(await t.run(`[matchMedia('(pointer: coarse)').matches, innerWidth, document.documentElement.scrollWidth]`), [true, 390, 390])
    // WCAG 2.2 asks for 24 pixels. The kit gives the usual controls 44, and small buttons 36.
    const small = await t.run(`[...document.querySelectorAll('button, a.button, input, select, summary')].filter(e => e.checkVisibility() && !e.closest('.finder')).map(e => [e, (e.closest('.choice') ?? e.closest('.input-group') ?? e).getBoundingClientRect()]).filter(([e, r]) => r.width < 24 || r.height < (e.matches('.small, .tiny') ? 36 : e.matches('.text, summary, [data-theme-choice]') ? 24 : 43.9)).map(([e, r]) => e.outerHTML.slice(0, 90) + ' ' + r.width + 'x' + r.height)`)
    assert.deepEqual(small, [])
    await t.click('[commandfor=about]'); await t.until(`document.querySelector('#about').matches(':modal')`); await shot('phone-dialog')
    await t.run(`document.querySelector('#about').close()`)
    await t.click('[popovertarget=job-7]'); await t.until(`document.querySelector('#job-7').matches(':popover-open')`); await shot('phone-menu')
    const box = await t.run(`document.querySelector('#job-7').getBoundingClientRect().toJSON()`)
    assert.ok(box.left >= 0 && box.right <= 390 && box.top >= 0 && box.bottom <= 780, JSON.stringify(box))
    await t.run(`document.querySelector('#job-7').hidePopover()`)
    await t.cdp('Emulation.setTouchEmulationEnabled', { enabled: false })
  })

  await step('less motion means no motion', async () => {
    await t.cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
    await is(`document.getAnimations().filter(a => a.playState === 'running').length`, 0)
  })

  await step('without scripts it reads well, a plain form is sent, and menus and dialogs open', async () => {
    const plain = await tab()
    await plain.look(1200, 'light')
    await plain.cdp('Emulation.setScriptExecutionDisabled', { value: true })
    await plain.open('/')
    await plain.click('[popovertarget=job-9]')
    await plain.until(`document.querySelector('#job-9').matches(':popover-open')`)
    await plain.shot('plain-menu')
    await plain.press('Escape', 'Escape', 27)
    await plain.click('[commandfor=about]')
    await plain.until(`document.querySelector('#about').matches(':modal')`)
    await plain.click('#about .dialog-foot .button')
    await plain.until(`!document.querySelector('#about').open`)
    await plain.click('#field-email'); await plain.type('example.com')
    await plain.click('.choice:has(#field-news) span')
    await plain.click('form[action="/sent"] [type=submit]')
    await plain.until(`location.pathname === '/sent'`)
    assert.match(await plain.run(`document.querySelector('pre').textContent`), /email=.*stay=on.*news=on.*plan=team/)
  })
  console.log('gallery: passed')
} finally { await stop() }
