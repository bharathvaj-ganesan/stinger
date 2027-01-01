// Uses the pages of /admin the way the person who runs an app does. See admin.sh.
//
//   node scripts/admin.mjs http://localhost:8091 SETUP_PATH [FOLDER_FOR_SCREENSHOTS]
import assert from 'node:assert/strict'
import { start } from './chrome.mjs'

const [base, setupPath, shots] = process.argv.slice(2)
const KEY = 'a-key-for-the-trial-of-the-admin-pages'
const { tab, step, stop } = await start(base, shots)
const text = selector => `(document.querySelector(${JSON.stringify(selector)})?.textContent ?? '').trim()`
const button = name => `[...document.querySelectorAll('button, a')].find(e => e.checkVisibility() && (e.getAttribute('aria-label') || e.innerText.trim() || e.labels?.[0]?.textContent.trim()) === ${JSON.stringify(name)})`
const PAGES = ['/admin', '/admin/jobs', '/admin/schedules', '/admin/errors', '/admin/logs', '/admin/system', '/admin/configuration']

try {
  const t = await tab()
  await t.look(1280, 'light')
  const ready = () => t.until(`'ready' in (document.querySelector('main[data-page]')?.dataset ?? {})`, 'the page to run in the browser')
  const go = async path => { await t.open(path); await ready() }
  /** Presses a button by its name, with a real click. */
  const press = async name => {
    await t.until(`!!${button(name)}`, `the button ${name}`)
    // In one turn: the page may draw itself again at any time.
    await t.clickOn(button(name))
  }
  const fill = async (selector, value) => { await t.click(selector); await t.run(`document.activeElement.select()`); value ? await t.type(value) : await t.press('Backspace', 'Backspace', 8) }
  const choose = (selector, value) => t.run(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  const api = (path, options = {}) => t.run(`fetch(${JSON.stringify(path)}, ${JSON.stringify(options)}).then(async r => ({ status: r.status, text: await r.text() }))`)
  const everywhere = async name => {
    for (const [width, size] of [[1280, 'desktop'], [390, 'phone']]) for (const scheme of ['light', 'dark']) {
      await t.look(width, scheme)
      assert.equal(await t.run('document.documentElement.scrollWidth <= innerWidth'), true, `${name} is wider than a ${size}`)
      await t.shot(`${name}-${size}-${scheme}`)
    }
    await t.look(1280, 'light')
  }

  await step('the first account gets in, and the empty pages say what they are for', async () => {
    await t.open(setupPath)
    await t.click('[name=email]'); await t.type('ada@example.com')
    await t.click('[name=password]'); await t.type('correct horse')
    await t.enter()
    await t.until(`document.querySelector('h1')?.textContent === 'Home'`)
    await go('/admin')
    await t.until(`${text('main')}.includes('Healthy')`)
    await go('/admin/jobs'); assert.match(await t.run(text('main')), /No jobs yet/)
    await go('/admin/errors'); assert.match(await t.run(text('main')), /No errors/)
    await go('/admin/configuration'); assert.match(await t.run(text('main')), /No settings yet/)
    await t.shot('empty-configuration')
  })

  await step('a job by hand: its mistakes are explained before it is sent', async expect => {
    await go('/admin/jobs')
    await press('Add a job')
    await t.until(`document.querySelector('#order').matches(':modal')`)
    await choose('[name=order-name]', 'mail')
    await fill('[name=order-input]', '{\n  "to": "grace@example.com",\n  "copies": 2,\n}')
    await t.until(`${text('#order')}.includes('Take out the comma before the }')`)
    assert.equal(await t.run(text('#order mark')), '}')
    await everywhere('job-mistake')
    await press('Add the job')
    assert.equal(await t.run('location.pathname'), '/admin/jobs')
    await fill('[name=order-input]', '{"to": 7}')
    expect('422')
    await press('Add the job')
    await t.until(`${text('#order .error')} !== ''`)
    assert.match(await t.run(text('#order .error')), /^To: /)
    await fill('[name=order-input]', '{"to":"grace@example.com","copies":2}')
    await press('Format')
    await t.until(`document.querySelector('[name=order-input]').value.includes('\\n  "copies": 2')`)
    await press('Add the job')
    await t.until(`/^\\/admin\\/jobs\\/.+/.test(location.pathname)`)
    await ready()
  })

  let failed
  await step('the job fails, and the page shows it without a reload', async () => {
    await t.until(`${text('main [role=status]')}.toLowerCase() === 'failed'`)
    failed = await t.run('location.pathname')
    const page = await t.run(text('main'))
    for (const part of ['The mail server did not answer on port 25.', 'grace@example.com', 'Looking for the mail server']) assert.ok(page.includes(part), part)
    await t.until(`!document.querySelector('[data-every]')`)
    await everywhere('job-failed')
    await go('/admin')
    await t.until(`${text('main')}.includes('Failed jobs')`)
    await t.run(`[...document.querySelectorAll('a.stat')].find(e => e.innerText.toLowerCase().includes('failed jobs')).click()`)
    await t.until(`location.search === '?state=failed' && ${text('main table')}.includes('mail')`)
  })

  await step('a setting is added as JSON, and the job is retried and completes', async () => {
    await go('/admin/configuration')
    await press('Add a setting')
    await fill('[name=setting-key]', 'mail.works')
    await fill('[name=setting-value]', 'yes')
    await t.until(`${text('#setting')}.includes('Texts need double quotes')`)
    await fill('[name=setting-value]', 'true')
    await fill('[name=setting-about]', 'Whether mail is sent at all')
    await press('Save')
    await t.until(`${text('main table')}.includes('mail.works') && !document.querySelector('#setting').open`)
    await everywhere('configuration')
    await go(failed)
    await press('Retry')
    await t.until(`${text('main [role=status]')}.toLowerCase() === 'completed'`)
    const page = await t.run(text('main'))
    assert.ok(page.includes('Sent') && page.includes('"copies": 2'))
    await everywhere('job-completed')
  })

  await step('a log grows while the job runs, and only then', async () => {
    await go('/admin/jobs')
    await press('Add a job')
    await choose('[name=order-name]', 'report')
    await press('Add the job')
    await t.until(`/^\\/admin\\/jobs\\/.+/.test(location.pathname)`)
    await t.until(`${text('main [role=status]')}.toLowerCase() === 'running'`)
    const lines = `document.querySelectorAll('.log-line').length`
    await t.until(`${lines} >= 2`)
    const before = await t.run(lines)
    await t.shot('job-running')
    await t.until(`${lines} > ${before}`)
    await t.until(`${text('main [role=status]')}.toLowerCase() === 'completed' && ${lines} >= 12`, 'the whole log', 20)
    assert.equal(await t.run(`!!document.querySelector('[data-every]')`), false)
  })

  await step('jobs are filtered, chosen, run again and deleted', async () => {
    await go('/admin/jobs')
    await fill('[name=search]', 'mai'); await t.enter()
    await t.until(`location.search === '?search=mai' && document.querySelectorAll('tbody tr').length === 1`)
    await press('Choose all 1 on this page')
    await t.until(`${text('main')}.includes('1 chosen')`)
    await press('Run again')
    await t.until(`document.querySelectorAll('tbody tr').length === 2`)
    await t.until(`${text('.toasts')}.includes('1 job queued again')`)
    await t.open('/admin/jobs?search=mai&state=completed'); await ready()
    assert.equal(await t.run(`document.querySelector('[name=search]').value`), 'mai')
    await press('Clear')
    await t.until(`location.search === '' && document.querySelectorAll('tbody tr').length === 3`)
    await choose('[name=from]', '2200-01-01')
    await t.until(`${text('main')}.includes('No job fits')`)
    await press('Clear the filters')
    await t.until(`document.querySelectorAll('tbody tr').length === 3`)
    // A name that no job has is a choice only as long as it is chosen.
    const choices = `[...document.querySelectorAll('[name=name] option')].map(e => e.value)`
    await t.open('/admin/jobs?name=gone'); await ready()
    assert.ok(await t.run(`${choices}.includes('gone') && document.querySelector('[name=name]').value === 'gone'`))
    await press('Clear the filters')
    await t.until(`!${choices}.includes('gone') && document.querySelector('[name=name]').value === ''`)
    await go('/admin/jobs')
    await everywhere('jobs')
    // The menu of a row, with the keyboard alone.
    await t.run(`document.querySelector('tbody tr .icon-only').focus()`)
    await t.press('ArrowDown', 'ArrowDown', 40)
    await t.until(`document.activeElement.role === 'menuitem'`)
    await t.shot('jobs-menu')
    await t.press('End', 'End', 35)
    await t.until(`document.activeElement.innerText.trim() === 'Delete'`)
    await t.enter()
    await t.until(`document.querySelector('#sure').matches(':modal')`)
    await t.shot('jobs-sure')
    await t.press('Escape', 'Escape', 27)
    await t.until(`!document.querySelector('#sure').open`)
    assert.equal(await t.run(`document.querySelectorAll('tbody tr').length`), 3)
    await t.run(`[...document.querySelectorAll('button.stat')].find(e => /completed/i.test(e.innerText)).click()`)
    await t.until(`location.search === '?state=completed'`)
    await press('Delete all completed')
    await t.until(`document.querySelector('#purge').matches(':modal')`)
    await press('Delete jobs')
    await t.until(`${text('.toasts')}.includes('3 jobs deleted') && ${text('main')}.includes('No job fits')`)
  })

  await step('a schedule is added, changed and deleted', async expect => {
    await go('/admin/schedules')
    await t.until(`${text('main table')}.includes('stinger.cleanup')`)
    await everywhere('schedules')
    await press('Add a schedule')
    await choose('[name=schedule-name]', 'mail')
    await fill('[name=schedule-cron]', 'often')
    await fill('[name=schedule-input]', '{"to":"ada@example.com"}')
    expect('422')
    await press('Save')
    await t.until(`${text('#schedule .error')} !== ''`)
    await everywhere('schedule-refused')
    await fill('[name=schedule-cron]', '0 9 * * 1-5')
    await press('Save')
    await t.until(`${text('main table')}.includes('0 9 * * 1-5')`)
    await press('Edit the schedule of mail')
    await t.until(`document.querySelector('[name=schedule-cron]').value === '0 9 * * 1-5'`)
    await fill('[name=schedule-cron]', '@daily')
    await press('Save')
    await t.until(`${text('main table')}.includes('@daily')`)
    await press('Delete the schedule of mail')
    await press('Delete schedule')
    await t.until(`!${text('main table')}.includes('@daily')`)
  })

  await step('an error of the server shows up, leads to its logs, is resolved, and opens again', async expect => {
    expect('500')
    for (const id of [7, 8]) assert.equal((await api(`/orders/${id}`)).status, 500)
    await go('/admin/errors')
    // The server stores it a moment later.
    await t.until(`(${button('Refresh')}?.click(), ${text('main table')}.includes('order 8 has no receipt'))`)
    await everywhere('errors')
    await t.run(`document.querySelector('tbody a').click()`)
    await t.until(`/^\\/admin\\/errors\\/.+/.test(location.pathname)`); await ready()
    const page = await t.run(text('main'))
    for (const part of ['looked for the order', 'asked for the receipt', '/orders/8']) assert.ok(page.includes(part), part)
    await everywhere('error')
    const at = await t.run('location.pathname')
    await t.run(`document.querySelector('.facts a').click()`)
    await t.until(`location.pathname === '/admin/logs' && location.search.startsWith('?request_id=')`); await ready()
    assert.equal(await t.run(`document.querySelectorAll('.log-line').length`), 1)
    await everywhere('logs')
    await go(at)
    await press('Resolve')
    await t.until(`${text('main [role=status]')}.toLowerCase() === 'resolved'`)
    await go('/admin/errors')
    assert.doesNotMatch(await t.run(text('main table')), /receipt/)
    await api('/orders/9')
    await t.until(`(${button('Refresh')}?.click(), ${text('main table')}.includes('order 9 has no receipt'))`)
    assert.equal(await t.run(text('tbody tr td:nth-child(3)')), '3')
  })

  await step('logs are searched', async () => {
    await go('/admin/logs')
    await fill('[name=q]', 'no such words'); await t.enter()
    await t.until(`${text('main')}.includes('No line fits')`)
    await fill('[name=q]', 'receipt'); await t.enter()
    await t.until(`location.search === '?q=receipt' && document.querySelectorAll('.log-line').length === 3`)
  })

  await step('system says what runs', async () => {
    await go('/admin/system')
    const page = await t.run(text('main'))
    for (const part of ['Trial', '1.2.3', 'SQLite', '7 errors_and_logs', 'Applied']) assert.ok(page.includes(part), part)
    await everywhere('system')
    await go('/admin')
    await everywhere('overview')
  })

  await step('a server that is away is said, and what was there stays', async expect => {
    await go('/admin/errors')
    expect('ERR_INTERNET_DISCONNECTED')
    await t.cdp('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 })
    await press('Refresh')
    await t.until(`${text('main')}.includes('Could not refresh the errors')`)
    assert.match(await t.run(text('main')), /order 9 has no receipt/)
    await everywhere('away')
    await t.cdp('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    await press('Try again')
    await t.until(`!${text('main')}.includes('Could not refresh')`)
  })

  await step('every page works with the keyboard: a visible focus on each stop, and no trap', async () => {
    for (const path of PAGES) {
      await go(path)
      await t.run(`document.querySelector('main').focus()`)
      const seen = new Set()
      for (let i = 0; i < 40; i++) {
        await t.press('Tab', 'Tab', 9)
        const stop = await t.run(`(() => { const e = document.activeElement; if (!e || e === document.body || !e.closest('main')) return ''; const s = getComputedStyle(e), g = e.parentElement && getComputedStyle(e.parentElement); return JSON.stringify([e.outerHTML.slice(0, 200), s.outlineStyle !== 'none' || g?.outlineStyle !== 'none', (e.getAttribute('aria-label') ?? e.innerText ?? '').trim() !== '' || !!e.labels?.length || e.hasAttribute('title')]) })()`)
        if (!stop) break
        const [html, visible, named] = JSON.parse(stop)
        assert.ok(visible, `${path}: no focus is seen on ${html}`)
        assert.ok(named, `${path}: no name for ${html}`)
        seen.add(html)
      }
      assert.ok(seen.size >= 8, `${path} has only ${seen.size} stops`)
    }
  })

  await step('an ordinary account finds nothing there, and a stranger is asked to sign in', async expect => {
    expect('404'); expect('403')
    assert.equal((await api('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Admin-Auth-Key': KEY }, body: JSON.stringify({ email: 'bob@example.com', password: 'correct horse' }) })).status, 201)
    const bob = await tab()
    await bob.look(1280, 'light')
    await bob.open('/admin/jobs')
    await bob.until(`location.pathname === '/login'`)
    await bob.click('[name=email]'); await bob.type('bob@example.com')
    await bob.click('[name=password]'); await bob.type('correct horse')
    await bob.enter()
    await bob.until(`document.querySelector('h1')?.textContent === 'Nothing is here'`)
    await bob.shot('refused')
    for (const path of [...PAGES, failed, '/admin/errors/x']) assert.equal(await bob.run(`fetch(${JSON.stringify(path)}).then(r => r.status)`), 404, path)
    for (const path of ['overview', 'system', 'errors', 'logs', 'jobs', 'jobs/stats', 'jobs/schedules', 'settings']) assert.equal(await bob.run(`fetch('/admin/api/${path}').then(r => r.status)`), 403, path)
    for (const [method, path] of [['DELETE', 'jobs/state/failed'], ['PUT', 'settings/mail.works'], ['POST', 'jobs/rerun']]) assert.equal(await bob.run(`fetch('/admin/api/${path}', { method: '${method}', headers: { 'Content-Type': 'application/json' }, ${method === 'DELETE' ? '' : "body: '{}'"} }).then(r => r.status)`), 403, path)
  })

  await step('only /admin loads its program', async () => {
    const loads = async path => { await go(path); return t.run(`performance.getEntriesByType('resource').map(e => e.name).filter(n => n.endsWith('.wasm')).map(n => n.replace(/.*\\/|-[0-9a-f]+/g, ''))`) }
    assert.deepEqual(await loads('/admin'), ['admin.wasm'])
  })
  console.log('admin: passed')
} finally {
  await stop()
}
