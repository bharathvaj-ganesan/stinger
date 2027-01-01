// Uses the settings, passkeys and the consent page of the example app the way a person does, after
// scripts/browser.mjs or on its own with a new setup.
//
//   node scripts/settings.mjs http://localhost:8080 SETUP_PATH [FOLDER_FOR_SCREENSHOTS]
//
// The address must be that of the ORIGIN setting, since passkeys and AI clients belong to it.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { start } from './chrome.mjs'

const [base, setupPath, shots] = process.argv.slice(2)
const { tab, step, stop, complaints } = await start(base, shots)
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const at = path => `location.pathname === '${path}' && document.readyState === 'complete'`
const news = `document.querySelector('[data-news-here]')?.innerText ?? ''`
const button = (text, within = 'body') => `[...document.querySelectorAll('${within} button')].find(b => b.innerText.trim() === ${JSON.stringify(text)} && b.checkVisibility())`

try {
  const t = await tab()
  const looks = async name => {
    for (const [width, size] of [[1200, 'desktop'], [390, 'phone']]) for (const scheme of ['light', 'dark']) { await t.look(width, scheme); await pause(150); await t.shot(`${name}-${size}-${scheme}`) }
    assert.ok(await t.run('document.documentElement.scrollWidth <= innerWidth'), `${name} is wider than a phone`)
    assert.deepEqual(await complaints(t), [], name)
    await t.look(1200, 'light')
  }
  const press = async (text, within) => { await t.until(`!!${button(text, within)}`, `a button "${text}"`); await t.run(`${button(text, within)}.click()`) }
  const key = async (key, code = key, modifiers = 0, windowsVirtualKeyCode = 0) => { for (const type of ['keyDown', 'keyUp']) await t.cdp('Input.dispatchKeyEvent', { type, key, code, modifiers, windowsVirtualKeyCode }) }
  const fill = async (selector, text) => { await t.click(selector); await t.run(`document.activeElement.select()`); await t.type(text) }
  await t.look(1200, 'light')
  await t.cdp('WebAuthn.enable')
  const { authenticatorId } = await t.cdp('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: false } })
  const finger = enabled => t.cdp('WebAuthn.setAutomaticPresenceSimulation', { authenticatorId, enabled })

  await step('settings open with their shortcut, at the first section', async () => {
    await t.open(setupPath)
    await t.click('[name=email]'); await t.type('ada@example.com')
    await t.click('[name=password]'); await t.type('correct horse')
    await t.enter()
    await t.until(`${at('/')} && document.querySelector('h1').textContent === 'Todos'`)
    await key(',', 'Comma', await t.run('/Mac/.test(navigator.platform) ? 4 : 2'), 188)
    await t.until(at('/settings/account'))
    await t.ready()
    await looks('account')
  })

  await step('a name is saved as it was typed, and the account menu shows it', async () => {
    const name = `Ada $& $$ "L"`
    await fill('[name=name]', name); await t.enter()
    await t.until(`${news}.includes('Name saved')`)
    await t.open('/')
    await t.until(`document.querySelector('.account').innerText.includes(${JSON.stringify(name)})`)
    await t.open('/admin/jobs')
    assert.equal(await t.run(`document.querySelector('#account [aria-current=page]').innerText.trim()`), 'Admin')
    await t.ready()
    await t.click('.account')
    await t.until(`document.querySelector('#account').matches(':popover-open')`)
    await t.shot('admin-current')
    await t.open('/settings/account'); await t.ready()
    assert.equal(await t.run(`document.querySelector('[name=name]').value`), name)
  })

  await step('the search finds a single setting, and Enter on it opens its section', async () => {
    await key('/', 'Slash', 0, 191)
    await t.until(`document.activeElement.matches('[type=search]')`)
    await t.type('dark th')
    await t.until(`document.querySelector('.side-nav').innerText.startsWith('Dark theme')`)
    await t.shot('settings-search')
    await key('Tab', 'Tab', 0, 9)
    await t.until(`document.activeElement.matches('.side-nav a')`)
    await t.enter()
    await t.until(at('/settings/appearance'))
  })

  await step('the theme is kept, and is there at the first paint', async () => {
    await looks('appearance')
    await press('Dark', '.themes')
    await t.until(`document.documentElement.dataset.theme === 'dark'`)
    assert.match(await t.run(`fetch('/settings/appearance').then(r => r.text())`), /<html lang="en" data-theme="dark">/)
    await press('System', '.themes')
    await t.until(`!document.documentElement.dataset.theme`)
  })

  await step('the password changes, and a wrong one is refused at its field', async expect => {
    await t.open('/settings/account'); await t.ready()
    await fill('[name=current]', 'wrong horse')
    await fill('[name=new]', 'better horse')
    expect('422')
    await t.enter()
    await t.until(`document.querySelector('#field-current-error')?.textContent === 'Is not your password.'`)
    await t.shot('password-wrong')
    await fill('[name=current]', 'correct horse')
    await t.enter()
    await t.until(`(${news}).includes('Password changed') && document.querySelector('[name=new]').value === ''`)
    await t.shot('password-changed')
  })

  await step('a passkey is added, renamed and kept as long as it is the last', async () => {
    await t.open('/settings/security'); await t.ready()
    await t.until(`document.querySelector('.empty')?.innerText.includes('No passkeys yet')`)
    await t.shot('security-empty')
    await finger(true)
    await fill('[name=name]', 'My laptop')
    await t.enter()
    await t.until(`document.querySelector('.list')?.innerText.includes('My laptop') && document.querySelector('[name=name]').value === ''`)
    await finger(false)
    await t.until(`(${news}).includes('Passkey added')`)
    await looks('security')
    await t.click('[aria-label="Rename My laptop"]')
    await t.until(`document.activeElement.matches('[name=new-name]')`)
    await t.shot('rename')
    await t.run('document.activeElement.select()'); await t.type('Work laptop')
    await t.enter()
    await t.until(`document.querySelector('.list').innerText.includes('Work laptop') && !document.querySelector('#rename').open`)
    assert.equal(await t.run(`document.querySelector('[aria-label="Delete Work laptop"]').ariaDisabled`), 'true')
    // The same device does not make a second one.
    await finger(true)
    await press('Add a passkey')
    await t.until(`(${news}).includes('already registered')`)
    await finger(false)
  })

  await step('an API key is shown once, and deleted after a question', async () => {
    await t.open('/settings/mcp'); await t.ready()
    await press('New key')
    await t.until(`document.activeElement.matches('[name=key-name]')`)
    await t.enter()
    await t.until(`document.querySelector('#field-key-name-error')?.textContent === 'Must not be empty.'`)
    await t.type('Cursor'); await fill('[name=key-days]', '30')
    await t.shot('new-key')
    await t.enter()
    await t.until(`document.querySelector('#secret').open && document.querySelector('#secret code').textContent.length > 30`)
    await t.shot('secret')
    const secret = await t.run(`document.querySelector('#secret code').textContent`)
    await press('Done')
    await t.until(`!document.querySelector('#secret').open && document.querySelector('.list').innerText.includes('Cursor')`)
    assert.ok(!(await t.run('document.documentElement.outerHTML')).includes(secret), 'the secret is still on the page')
    await looks('mcp')
    const tools = await fetch(`${base}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', 'MCP-Protocol-Version': '2025-11-25' }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' })
    assert.equal(tools.status, 200)
    await t.click('[aria-label="Delete Cursor"]')
    await t.until(`document.activeElement.closest('dialog')?.innerText.includes('Delete “Cursor”?')`)
    await t.shot('confirm')
    await press('Delete key')
    await t.until(`document.querySelector('.card .empty')?.innerText.includes('No API keys')`)
  })

  let client
  const ask = async () => {
    client = await fetch(`${base}/oauth/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client_name: 'Claude <b>Desktop</b>', redirect_uris: ['http://127.0.0.1:9/callback'], grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' }) }).then(r => r.json())
    const challenge = createHash('sha256').update('v'.repeat(50)).digest('base64url')
    return `/oauth/authorize?${new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: 'http://127.0.0.1:9/callback', code_challenge: challenge, code_challenge_method: 'S256', state: 's', resource: `${base}/mcp`, scope: 'mcp' })}`
  }

  await step('an AI client is denied or let in, and disconnected', async expect => {
    await t.open(await ask())
    await t.until(`location.pathname === '/connect' && document.querySelector('h1').textContent === 'Connect Claude <b>Desktop</b>?'`)
    await t.ready()
    for (const words of ['Its name is not verified.', 'A program on this computer is asking', '127.0.0.1:9', 'ada@example.com']) assert.ok((await t.run('document.body.innerText')).includes(words), words)
    await looks('connect')
    expect('ERR_UNSAFE_PORT'); expect('ERR_CONNECTION_REFUSED')
    // Nobody listens there. What counts is where the browser was sent.
    const leaves = async text => { await press(text); await t.until(`location.pathname !== '/connect'`).catch(() => {}); return t.cdp('Page.getNavigationHistory').then(h => h.entries.at(-1).url) }
    let left = await leaves('Deny')
    assert.match(left, /error=access_denied/)
    await t.open(await ask())
    await t.until(`location.pathname === '/connect'`); await t.ready()
    left = await leaves('Allow')
    assert.match(left, /[?&]code=/)
    // The client gets its token, and with it a place in the list.
    const token = await fetch(`${base}/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code: new URL(left).searchParams.get('code'), redirect_uri: 'http://127.0.0.1:9/callback', client_id: client.client_id, code_verifier: 'v'.repeat(50), resource: `${base}/mcp` }) })
    assert.equal(token.status, 200)
    await t.open('/settings/mcp'); await t.ready()
    await t.until(`document.body.innerText.includes('Claude <b>Desktop</b>')`)
    await press('Disconnect')
    await press('Disconnect', 'dialog[open]')
    await t.until(`document.body.innerText.includes('No connected apps')`)
    await t.open('/connect?error=invalid_client&error_description=<b>Who%3F</b>')
    await t.until(`document.body.innerText.includes('<b>Who?</b>')`)
    await t.shot('connect-error')
  })

  await step('signing out everywhere ends this session too, and a passkey opens the next', async () => {
    await t.open('/settings/account'); await t.ready()
    await press('Sign out everywhere', 'main')
    await press('Sign out everywhere', 'dialog[open]')
    await t.until(at('/login'))
    await looks('login')
    await finger(true)
    await press('Sign in with a passkey')
    await t.until(at('/'))
  })

  await step('the field of the email offers the passkey, and the address that was asked for opens', async () => {
    await finger(false)
    await t.click('.account'); await pause(200)
    await t.click('#account button')
    await t.until(at('/login'))
    await finger(true)
    await t.open('/settings/mcp')
    await t.until(at('/settings/mcp'))
  })
  console.log('settings: passed')
} finally {
  await stop()
}
