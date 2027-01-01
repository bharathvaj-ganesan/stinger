// Uses the example app the way a person does.
//
//   node scripts/browser.mjs http://127.0.0.1:8080 SETUP_PATH [FOLDER_FOR_SCREENSHOTS]
import assert from 'node:assert/strict'
import { start } from './chrome.mjs'

const [base, setupPath, shots] = process.argv.slice(2)
const { tab, step, stop, complaints } = await start(base, shots)
const settled = `!document.querySelector('.list [aria-busy=true]')`
const titles = `[...document.querySelectorAll('.list .text')].map(e => e.textContent)`

try {
  const t = await tab()
  await t.look(1200, 'light')

  await step('a stranger goes to setup, and the wrong code is refused', async expect => {
    await t.open('/')
    await t.until(`location.pathname === '/setup'`)
    await t.click('[name=code]'); await t.type('wrong')
    await t.click('[name=email]'); await t.type('ada@example.com')
    await t.click('[name=password]'); await t.type('correct horse')
    expect('422')
    await t.enter()
    await t.until(`document.querySelector('.field .error')?.textContent.includes('code')`)
    await t.shot('setup-wrong-code')
  })

  await step('setup makes the first account and signs in', async () => {
    await t.open(setupPath)
    await t.shot('setup-light')
    await t.click('[name=email]'); await t.type('ada@example.com')
    await t.click('[name=password]'); await t.type('correct horse')
    await t.click('button')
    await t.until(`location.pathname === '/' && document.querySelector('h1')?.textContent === 'Todos'`)
    await t.ready()
    await t.shot('empty-light')
  })

  await step('todos are added with the keyboard, newest first', async () => {
    await t.click('.add input')
    for (const title of ['Water the plants', 'Call <b>Grace</b> & Co', 'Buy milk']) {
      await t.type(title); await t.enter()
      await t.until(`${titles}[0] === ${JSON.stringify(title)}`)
      // The field is empty again and keeps the focus.
      await t.until(`document.activeElement.matches('.add input') && document.activeElement.value === ''`)
    }
    assert.equal(await t.run(`document.querySelectorAll('.list b').length`), 0)
  })

  await step('a todo that breaks a limit is refused before it is sent', async () => {
    await t.type('   '); await t.enter()
    await t.until(`document.querySelector('.add .error')?.textContent === 'Must not be empty.'`)
    assert.equal(await t.run(`document.querySelector('.add input').maxLength`), 200)
    await t.run(`document.querySelector('.add input').select()`); await t.type('')
    await t.press('Backspace', 'Backspace', 8)
    await t.until(`!document.querySelector('.add .error')`)
  })

  await step('typing keeps its place while the page changes around it', async () => {
    await t.type('abcdef')
    await t.run(`document.activeElement.setSelectionRange(2, 4)`)
    await t.run(`document.querySelectorAll('.check')[1].click()`)
    await t.until(`document.querySelectorAll('.check')[1].getAttribute('aria-checked') === 'true' && ${settled}`)
    assert.deepEqual(await t.run(`[document.activeElement.value, document.activeElement.selectionStart, document.activeElement.selectionEnd]`), ['abcdef', 2, 4])
    await t.type('X')
    assert.deepEqual(await t.run(`[document.activeElement.value, document.activeElement.selectionStart]`), ['abXef', 3])
  })

  await step('an input method can compose in the middle of a word', async () => {
    await t.run(`document.activeElement.select()`)
    await t.cdp('Input.imeSetComposition', { text: 'に', selectionStart: 1, selectionEnd: 1 })
    await t.run(`document.querySelectorAll('.check')[1].click()`)
    await t.until(`document.querySelectorAll('.check')[1].getAttribute('aria-checked') === 'false' && ${settled}`)
    assert.equal(await t.run(`document.activeElement.value`), 'に')
    await t.cdp('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 })
    await t.type('日本')
    await t.until(`document.activeElement.value === '日本'`)
    await t.enter()
    await t.until(`${titles}[0] === '日本'`)
  })

  await step('todos are completed and deleted, and a full load shows the same', async () => {
    await t.click('.list li:nth-child(2) .check')
    await t.until(`document.querySelector('.list li:nth-child(2)').className === 'done'`)
    await t.click('.list li:nth-child(1) .icon-only')
    await t.until(`${titles}.length === 3`)
    await t.until(settled)
    const before = await t.run(`document.querySelector('main').innerText`)
    await t.open('/'); await t.ready()
    assert.equal(await t.run(`document.querySelector('main').innerText`), before)
    for (const [width, size] of [[1200, 'desktop'], [390, 'phone']]) for (const scheme of ['light', 'dark']) { await t.look(width, scheme); await t.shot(`todos-${size}-${scheme}`) }
    assert.equal(await t.run(`document.documentElement.scrollWidth <= innerWidth`), true, 'the page is wider than a phone')
    await t.look(1200, 'light')
  })

  await step('links and the back button change the page without a full load', async expect => {
    expect('404')
    await t.run(`window.kept = true; const a = document.createElement('a'); a.href = '/nothing'; a.textContent = 'x'; a.id = 'away'; document.querySelector('main').append(a)`)
    await t.click('#away')
    await t.until(`location.pathname === '/nothing' && document.querySelector('h1').textContent === 'Nothing is here'`)
    await t.shot('not-found')
    await t.run('history.back()')
    await t.until(`location.pathname === '/' && ${titles}.length === 3`)
    await t.ready()
    assert.equal(await t.run('window.kept'), true)
    await t.click('.check')
    await t.until(`document.querySelector('.check').getAttribute('aria-checked') === 'false' && ${settled}`)
  })

  const key = (key, code, modifiers = 0, windowsVirtualKeyCode = 0) => Promise.all(['keyDown', 'keyUp'].map(type => t.cdp('Input.dispatchKeyEvent', { type, key, code, modifiers, windowsVirtualKeyCode })))
  const mod = await t.run(`/Mac/.test(navigator.platform) ? 4 : 2`)

  await step('the filter is in the address, and a reload keeps it', async () => {
    await t.click('.toggles button:nth-child(3)')
    await t.until(`location.search === '?show=done' && document.querySelector('.empty')?.innerText.includes('Nothing is done yet')`)
    await t.open('/?show=done'); await t.ready()
    await t.until(`document.querySelector('.toggles [aria-checked=true]').textContent === 'Done'`)
    await t.click('.toggles button:nth-child(1)')
    await t.until(`location.search === '' && ${titles}.length === 3`)
  })

  await step('the command menu works with the keyboard alone', async () => {
    await t.click('h1')
    await key('k', 'KeyK', mod, 75)
    await t.until(`document.activeElement.closest('#commands') && document.activeElement.matches('input')`)
    await t.shot('commands')
    for (const name of ['ArrowDown', 'ArrowDown', 'ArrowUp']) await key(name, name)
    const active = `document.getElementById(document.activeElement.getAttribute('aria-activedescendant'))`
    await t.until(`${active}.textContent.startsWith('Files') && ${active}.ariaSelected === 'true'`)
    await t.type('drk')
    await t.until(`${active}.textContent === 'Dark theme'`)
    await t.shot('commands-found')
    await t.enter()
    await t.until(`document.documentElement.dataset.theme === 'dark' && !document.querySelector('#commands').open`)
    await key('k', 'KeyK', mod, 75)
    await t.until(`document.querySelector('#commands').open`)
    await t.type('zzz')
    await t.until(`document.querySelector('#commands').innerText.includes('Nothing found.')`)
    await key('Escape', 'Escape', 0, 27)
    await t.until(`!document.querySelector('#commands').open`)
    await key('k', 'KeyK', mod, 75)
    await t.type('system')
    await t.until(`${active}?.textContent === 'System theme'`)
    await t.enter()
    await t.until(`!document.documentElement.dataset.theme && !document.querySelector('#commands').open`)
  })

  await step('the frame works with the keyboard alone, and every control has a name', async () => {
    assert.deepEqual(await complaints(t), [])
    await t.open('/'); await t.ready()
    await t.run(`document.body.dataset.same = ''`)
    await key('Tab', 'Tab', 0, 9)
    await t.until(`document.activeElement.textContent === 'Skip to the content'`)
    await t.enter()
    await t.until(`document.activeElement.id === 'content'`)
    await t.run(`document.querySelector('.account').focus()`)
    await t.enter()
    // The menu opens upwards, with signing out first and so the farthest away.
    await t.until(`document.activeElement.innerText.trim() === 'Sign out' && !!document.activeElement.closest('#account')`)
    await t.shot('account-menu')
    await key('End', 'End', 0, 35)
    await t.until(`document.activeElement.innerText.startsWith('Admin')`)
    assert.ok(!await t.run(`performance.getEntriesByType('resource').some(e => e.name.includes('/assets/admin'))`), 'the program of /admin is not for other pages')
    assert.equal(await t.run(`document.querySelector('#account [aria-current]')`), null)
    await key('Escape', 'Escape', 0, 27)
    await t.until(`document.activeElement.matches('.account')`)
    assert.ok(await t.run(`'same' in document.body.dataset`), 'skipping to the content does not load the page again')
  })

  await step('on a phone the navigation is a drawer', async () => {
    await t.look(390, 'light')
    await t.click('[popovertarget=side]')
    await t.until(`document.querySelector('#side').matches(':popover-open') && document.querySelector('#side').getBoundingClientRect().left === 0`)
    await t.click('.account')
    await t.until(`document.querySelector('#account').matches(':popover-open')`)
    await new Promise(r => setTimeout(r, 200))
    await t.shot('drawer-phone')
    await key('Escape', 'Escape', 0, 27)
    await key('Escape', 'Escape', 0, 27)
    await t.until(`!document.querySelector('#side').matches(':popover-open')`)
    await t.look(1200, 'light')
  })

  await step('a server that cannot be reached is said, and the change is taken back', async expect => {
    expect('ERR_INTERNET_DISCONNECTED')
    await t.cdp('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 })
    await t.click('.check')
    await t.until(`document.querySelector('[data-news-here] .toast')?.textContent.includes('could not be reached')`)
    assert.equal(await t.run(`document.querySelector('.check').getAttribute('aria-checked')`), 'false')
    await t.shot('failed')
    await t.click('[data-news-here] .toast button')
    await t.until(`!document.querySelector('[data-news-here] .toast')`)
    // Coming back after a while loads the list again. What is there stays when that fails.
    await t.run(`(() => { const now = Date.now; dispatchEvent(new Event('blur')); Date.now = () => now() + 20000; dispatchEvent(new Event('focus')); Date.now = now })()`)
    await t.until(`document.querySelector('.alert')?.textContent.includes('Could not refresh the todos') && ${titles}.length === 3`)
    await t.cdp('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    await t.click('.alert button')
    await t.until(`${titles}.length === 3 && !document.querySelector('.alert')`)
  })

  await step('scripts cannot read the session, and inline scripts do not run', async expect => {
    assert.equal(await t.run('document.cookie'), '')
    expect('Content Security Policy')
    assert.equal(await t.run(`(() => { const s = document.createElement('script'); s.textContent = 'window.inline = 1'; document.head.append(s); return window.inline })()`), undefined)
  })

  await step('without scripts one can sign in and see the list', async expect => {
    const plain = await tab()
    await plain.look(390, 'dark')
    await plain.cdp('Emulation.setScriptExecutionDisabled', { value: true })
    await plain.open('/?from=mail')
    await plain.until(`location.pathname === '/login'`)
    await plain.shot('login-phone-dark')
    await plain.click('[name=email]'); await plain.type('ADA@example.com ')
    await plain.click('[name=password]'); await plain.type('wrong')
    expect('422')
    await plain.enter()
    await plain.until(`document.querySelector('.notice')?.textContent === 'The email or the password is not right.'`)
    await plain.click('[name=password]'); await plain.type('correct horse')
    await plain.enter()
    await plain.until(`location.search === '?from=mail' && ${titles}.length === 3`)
    await plain.click('[popovertarget=side]')
    await plain.until(`document.querySelector('#side').getBoundingClientRect().left === 0`)
    await plain.click('.account')
    await new Promise(r => setTimeout(r, 300))
    await plain.click('#account button')
    await plain.until(`location.pathname === '/login'`)
  })

  await step('signing out ends the session', async () => {
    await t.click('.account')
    await t.click('#account button')
    await t.until(`location.pathname === '/login'`)
    await t.shot('login-light')
    await t.open('/')
    await t.until(`location.pathname === '/login'`)
  })
  console.log('browser: passed')
} finally {
  await stop()
}
