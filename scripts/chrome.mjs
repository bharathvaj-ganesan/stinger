// Drives headless Chrome over the DevTools protocol with nothing but Node's own modules. CI has both.
// Neither the framework nor an app needs them.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

/** Starts Chrome for the app at `base`. Screenshots go to the folder `shots`, if there is one. */
export async function start(base, shots) {
  const chrome = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].find(p => p && existsSync(p))
  if (!chrome) throw new Error('Chrome was not found. Set CHROME to its path.')
  if (shots) mkdirSync(shots, { recursive: true })

  const profile = mkdtempSync(join(tmpdir(), 'stinger-chrome-'))
  const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--use-mock-keychain', ...(process.env.CI ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
  const address = await new Promise((resolve, reject) => {
    let log = ''
    browser.stderr.on('data', data => { log += data; const found = log.match(/ws:\/\/\S+/); if (found) resolve(found[0]) })
    browser.on('exit', () => reject(new Error(`Chrome ended: ${log}`)))
  })

  const socket = new WebSocket(address)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject })
  let last = 0
  const waiting = new Map(), problems = []
  // Responses that a test causes on purpose.
  const expected = new Set()
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data)
    if (m.id) { const { resolve, reject } = waiting.get(m.id); waiting.delete(m.id); return m.error ? reject(new Error(m.error.message)) : resolve(m.result) }
    if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text)
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(m.params.args.map(a => a.value ?? a.description).join(' '))
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error' && ![...expected].some(e => m.params.entry.text.includes(e))) problems.push(`${m.params.entry.text} ${m.params.entry.url ?? ''}`)
  }
  const sending = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++last; waiting.set(id, { resolve, reject }); socket.send(JSON.stringify({ id, method, params, sessionId })) })

  /** One tab with cookies of its own. */
  async function tab() {
    const { browserContextId } = await sending('Target.createBrowserContext')
    const { targetId } = await sending('Target.createTarget', { url: 'about:blank', browserContextId })
    const { sessionId } = await sending('Target.attachToTarget', { targetId, flatten: true })
    const cdp = (method, params) => sending(method, params, sessionId)
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await cdp(`${domain}.enable`)
    const run = async code => {
      const { result, exceptionDetails } = await cdp('Runtime.evaluate', { expression: code, awaitPromise: true, returnByValue: true })
      if (exceptionDetails) throw new Error(`${code}: ${exceptionDetails.exception?.description ?? exceptionDetails.text}`)
      return result.value
    }
    const until = async (code, what = code, seconds = 10) => {
      for (const end = Date.now() + seconds * 1000; Date.now() < end;) {
        if (await run(code).catch(() => false)) return
        await new Promise(r => setTimeout(r, 50))
      }
      throw new Error(`Waited in vain for: ${what}\nAt ${await run('location.href')}\n${await run('document.body.innerText')}`)
    }
    const click = async selector => {
      await until(`!!document.querySelector(${JSON.stringify(selector)})`, selector)
      await clickOn(`document.querySelector(${JSON.stringify(selector)})`)
    }
    /** The same for the element that `code` finds. */
    const clickOn = async code => {
      const { x, y } = await run(`(() => { const e = ${code}; e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`)
      for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 })
    }
    const press = async (key, code = key, windowsVirtualKeyCode = 0, text) => { for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode, ...(type === 'keyDown' && text && { text }) }) }
    return {
      cdp, run, until, click, clickOn, press,
      open: async path => { await cdp('Page.navigate', { url: base + path }); await until(`document.readyState === 'complete' && location.href !== 'about:blank'`) },
      ready: () => until(`'ready' in document.querySelector('[data-page]:not([data-later])').dataset`, 'the page to run in the browser'),
      type: text => cdp('Input.insertText', { text }),
      enter: () => press('Enter', 'Enter', 13, '\r'),
      look: (width, scheme) => cdp('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 780 : 720, deviceScaleFactor: 2, mobile: width < 600 })
        .then(() => cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] })),
      shot: async name => { if (shots) writeFileSync(join(shots, `${name}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64')) },
    }
  }

  /** What a screen reader would stumble over on the page of `t`: controls without a name, and more. */
  async function complaints(t) {
    await t.cdp('Accessibility.enable')
    const { nodes } = await t.cdp('Accessibility.getFullAXTree')
    const controls = ['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'switch', 'radio', 'menuitem', 'tab', 'option', 'dialog', 'alertdialog', 'navigation', 'img']
    const out = nodes.filter(n => !n.ignored && controls.includes(n.role?.value) && !n.name?.value?.trim()).map(n => `a ${n.role.value} without a name`)
    return out.concat(JSON.parse(await t.run(`JSON.stringify((() => {
      const ids = [...document.querySelectorAll('[id]')].map(e => e.id), out = ids.filter((id, i) => ids.indexOf(id) !== i).map(id => 'the ID ' + id + ' twice')
      const shown = selector => [...document.querySelectorAll(selector)].filter(e => e.checkVisibility()).length
      if (shown('h1') !== 1) out.push(shown('h1') + ' headings of the page')
      if (shown('main') !== 1) out.push(shown('main') + ' main parts')
      for (const a of ['aria-labelledby', 'aria-describedby', 'aria-controls', 'for']) for (const e of document.querySelectorAll('[' + a + ']')) for (const id of e.getAttribute(a).split(' ')) if (!document.getElementById(id)) out.push(a + ' points to nothing: ' + id)
      return out
    })())`)))
  }

  const step = async (name, body) => {
    await body(text => expected.add(text))
    assert.deepEqual(problems, [], `errors in the browser during: ${name}`)
    expected.clear()
    console.log(`ok  ${name}`)
  }
  const stop = async () => {
    const ended = new Promise(resolve => browser.once('exit', resolve))
    await sending('Browser.close').catch(() => {})
    await Promise.race([ended, new Promise(resolve => setTimeout(resolve, 5000))])
    browser.kill()
    // Chrome's helpers may write for a moment longer. What stays is in the temporary folder.
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch { }
  }
  return { tab, step, stop, complaints }
}
