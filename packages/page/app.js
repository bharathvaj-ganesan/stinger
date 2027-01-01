// The browser side of stinger.page. It starts the WebAssembly behind the parts of a page, turns
// events into messages, shows what comes back, sends the calls a page asks for, and follows links
// without a full load. Everything about the app itself is Blood.

const text = new TextEncoder(), bytes = new TextDecoder()
const TYPED = JSON.stringify('stinger:typed')

async function load(url) {
  const { instance: { exports: wasm } } = await WebAssembly.instantiateStreaming(fetch(url))
  wasm.__wasm_call_ctors?.()
  let room = 1 << 18, out = wasm.blood_alloc(room, 16) >>> 0
  const call = input => {
    const data = text.encode(input), at = wasm.blood_alloc(data.length, 16) >>> 0
    new Uint8Array(wasm.memory.buffer).set(data, at)
    const size = wasm.stinger_turn(at, data.length, out, room) >>> 0
    wasm.blood_free(at, data.length)
    return size
  }
  return turn => {
    let size = call(JSON.stringify(turn))
    if (size > room) {
      wasm.blood_free(out, room)
      room = size * 2
      out = wasm.blood_alloc(room, 16) >>> 0
      size = call(JSON.stringify({ ...turn, op: 'again' }))
    }
    return bytes.decode(new Uint8Array(wasm.memory.buffer, out, size))
  }
}

/* One WebAssembly instance serves every page that is in it. */
const loaded = new Map()
function program(url) {
  if (!loaded.has(url)) {
    loaded.set(url, load(url))
    // The next try may find the network again.
    loaded.get(url).catch(() => loaded.delete(url))
  }
  return loaded.get(url)
}

/* The parts that are on screen, by their element. `turn` is null until the WebAssembly is ready, and
   messages wait in `early`. The first that is not for later is the page itself. */
const parts = new Map()
const partOf = node => parts.get(node.closest('[data-page]'))
const partNamed = name => [...parts.values()].find(part => part.name === name)
const main = () => [...parts.values()].find(part => !('later' in part.element.dataset))

/** Finds the parts of a new document. Those for later start with their first message. */
function begin(kept) {
  parts.clear()
  for (const element of document.querySelectorAll('[data-page]')) {
    const part = { element, name: element.dataset.page, live: '', turn: null, early: [], started: false, broken: false }
    parts.set(element, part)
    if (!('later' in element.dataset)) start(part, part === main() && kept)
  }
  listen()
  localize()
}

async function start(part, kept) {
  part.started = true
  try {
    const { wasm, state } = part.element.dataset
    const turn = await program(wasm)
    if (!part.element.isConnected) return
    const first = data => JSON.parse(turn({ op: 'start', page: part.name, data }))
    // State kept over a rebuild counts only while its shape still matches.
    let answer = kept ? first(kept) : { error: 'none' }
    const resumed = !answer.error
    if (!resumed) answer = first(state)
    if (answer.error) throw new Error(answer.error)
    part.live = answer.live
    part.turn = turn
    if (resumed) show(part, JSON.parse(turn({ op: 'draw', page: part.name, live: part.live })))
    for (const message of part.early.splice(0)) send(part, message)
    part.element.dataset.ready = ''
  } catch (error) {
    // The HTML from the server stays, and links and forms go back to what browsers do.
    part.broken = true
    console.error('This part of the page stays as the server sent it:', error)
  }
}

function send(part, message) {
  if (!part || part.broken) return
  if (part.turn) return ask(part, { op: 'send', data: message })
  part.early.push(message)
  if (!part.started) start(part)
}

function ask(part, turn) {
  const answer = JSON.parse(part.turn({ page: part.name, live: part.live, ...turn }))
  if (answer.error) return console.error('stinger.page:', answer.error)
  show(part, answer)
  for (const call of answer.calls) request(part, call)
  for (const news of answer.news) tell(news)
  if (answer.address) { history.replaceState(history.state, '', answer.address); shown = here() }
  if (answer.leave) location.assign(answer.leave)
  else if (answer.visit) visit(answer.visit, true)
}

async function request(part, { ticket, method, url, body }) {
  let status = 0, reply = ''
  try {
    const headers = { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) }
    const response = await fetch(url, { method, headers, body: body || undefined })
    reply = await response.text()
    status = response.status
  } catch { /* Status 0 tells the page that no answer arrived. */ }
  if (!part.element.isConnected) return
  // The session ended. The server sends a new load of this page to the sign-in and back.
  if (status === 401) return location.reload()
  ask(part, { op: 'reply', ticket, status, body: reply })
}

/** Shows news after the pattern that the frame has for it, if it has one. */
function tell({ title, text, failed }) {
  const news = document.querySelector(`[data-news="${failed ? 'failed' : 'done'}"]`)?.firstElementChild.cloneNode(true)
  if (!news) return
  news.querySelector('[data-title]').textContent = title
  const more = news.querySelector('[data-text]')
  text ? more.textContent = text : more.remove()
  const place = document.querySelector('[data-news-here]')
  while (place.childElementCount > 3) place.firstElementChild.remove()
  place.append(news)
}

/* Showing */

function show(part, { title, html }) {
  if (!part.element.isConnected) return
  if (part === main()) document.title = title + (part.element.dataset.after ?? '')
  const next = new DOMParser().parseFromString(html, 'text/html').body
  const active = document.activeElement
  const range = active && 'selectionStart' in active && active.selectionStart !== null ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null
  children(part.element, next)
  listen()
  localize()
  if (!active || active === document.body || document.activeElement === active) return
  if (active.isConnected) {
    // Moving an element takes the focus away from it.
    active.focus({ preventScroll: true })
    if (range) active.setSelectionRange(...range)
  } else document.querySelector('main')?.focus({ preventScroll: true })
}

function patch(old, next) {
  if (old.nodeType !== Node.ELEMENT_NODE) { if (old.data !== next.data) old.data = next.data; return }
  // A person opens and closes these, so the page does not.
  const own = old.nodeName === 'DETAILS' || old.nodeName === 'DIALOG' ? 'open' : ''
  for (const { name } of [...old.attributes]) if (name !== own && !next.hasAttribute(name)) old.removeAttribute(name)
  for (const { name, value } of next.attributes) if (name !== own && old.getAttribute(name) !== value) old.setAttribute(name, value)
  // A field shows the page's state only if the page hears what is typed. An input method that is
  // in the middle of a word must not be disturbed.
  if (next.hasAttribute('data-input')) {
    // What a select can have depends on its options, so those come first.
    if (old.nodeName === 'SELECT') children(old, next)
    const value = old.nodeName === 'TEXTAREA' ? next.textContent : next.getAttribute('value') ?? ''
    if (old !== composing && old.value !== value) old.value = value
    return
  }
  children(old, next)
}

const key = node => node.dataset?.key
const alike = (a, b) => a.nodeType === b.nodeType && a.nodeName === b.nodeName && key(a) === key(b)

function children(parent, source) {
  const wanted = [...source.childNodes]
  const keys = new Set(wanted.map(key).filter(Boolean))
  const keyed = new Map()
  // Removing first means that what stays does not have to move.
  for (const node of [...parent.childNodes]) if (key(node)) keys.has(key(node)) ? keyed.set(key(node), node) : node.remove()
  let at = parent.firstChild
  for (const next of wanted) {
    const found = key(next) ? keyed.get(key(next)) : at && !key(at) ? at : null
    if (!found || !alike(found, next)) { parent.insertBefore(next, at); continue }
    if (found === at) at = at.nextSibling
    else parent.insertBefore(found, at)
    patch(found, next)
  }
  while (at) { const rest = at.nextSibling; at.remove(); at = rest }
}

/** Writes the moments that ask for it in the language and the time zone of the person. */
const moment = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
function localize() {
  for (const time of document.querySelectorAll('time[data-local]')) {
    const date = new Date(time.dateTime)
    if (!isNaN(date)) time.textContent = moment.format(date)
  }
}

/* Events */

let composing = null
const closest = (event, attribute) => event.target.closest?.(`[${attribute}]`)
const typed = field => send(partOf(field), field.dataset.input.replaceAll(TYPED, () => JSON.stringify(field.value)))

addEventListener('input', event => { if (closest(event, 'data-input') === event.target && !event.isComposing) typed(event.target) })
addEventListener('compositionstart', event => { composing = event.target })
addEventListener('compositionend', event => { composing = null; if (event.target.dataset.input) typed(event.target) })

addEventListener('submit', event => {
  const form = closest(event, 'data-submit')
  if (!form || partOf(form)?.broken) return
  event.preventDefault()
  send(partOf(form), form.dataset.submit)
})

addEventListener('click', event => {
  const control = closest(event, 'data-click')
  const part = control && ('to' in control.dataset ? partNamed(control.dataset.to) : partOf(control))
  if (part && !part.broken) { event.preventDefault(); return send(part, control.dataset.click) }
  const copy = closest(event, 'data-copy')
  if (copy) return navigator.clipboard.writeText(copy.dataset.copy).then(() => tell({ title: 'Copied' }), () => tell({ title: 'Not copied', text: 'The browser did not allow it. Select the text and copy it.', failed: true }))
  if (closest(event, 'data-gone')) return closest(event, 'data-gone').closest('[data-news-here] > *')?.remove()
  const link = closest(event, 'href')
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  if (link.target || link.hasAttribute('download') || link.origin !== location.origin) return
  // A link to a place on this page is the browser's.
  if (link.hash && link.pathname === location.pathname && link.search === location.search) return
  event.preventDefault()
  visit(link.href, true)
})

/* Keys */

const mac = /Mac|iP(hone|ad|od)/.test(navigator.platform)
document.documentElement.toggleAttribute('data-mac', mac)

/** Whether `event` is the keys of `shortcut`, such as "mod+k" or "/". */
function pressed(event, shortcut) {
  const keys = shortcut.toLowerCase().split('+'), key = keys.at(-1) || '+'
  const mod = keys.includes('mod')
  return event.key.toLowerCase() === key && (mac ? event.metaKey : event.ctrlKey) === mod && (mac ? event.ctrlKey : event.metaKey) === false
    && event.altKey === keys.includes('alt') && (event.shiftKey === keys.includes('shift') || key.length === 1 && !mod)
}

addEventListener('keydown', event => {
  if (event.defaultPrevented || event.isComposing) return
  const press = closest(event, 'data-press')
  const message = press ? JSON.parse(press.dataset.press)[event.key] : undefined
  if (message !== undefined && !event.metaKey && !event.ctrlKey && !event.altKey) { event.preventDefault(); return send(partOf(press), JSON.stringify(message)) }
  const enter = event.key === 'Enter' && closest(event, 'data-enter')
  if (enter) { event.preventDefault(); return document.getElementById(enter.dataset.enter)?.click() }
  const typing = event.target.matches?.('input, textarea, select, [contenteditable]'), dialog = document.querySelector('dialog:modal')
  for (const control of document.querySelectorAll('[data-shortcut]')) {
    const shortcut = control.dataset.shortcut
    if (!pressed(event, shortcut) || (typing && !shortcut.includes('mod')) || (dialog && !dialog.contains(control) && !control.hasAttribute('data-always'))) continue
    event.preventDefault()
    return control.matches('input, textarea') ? control.focus() : control.click()
  }
})

/* Coming back, and events of other scripts */

const AWAY_MS = 15_000
let left = 0
function back() {
  if (document.hidden) return left ||= Date.now()
  if (left && Date.now() - left > AWAY_MS) for (const element of document.querySelectorAll('[data-return]')) send(partOf(element), element.dataset.return)
  left = 0
}
addEventListener('blur', () => { left ||= Date.now() })
addEventListener('focus', back)
document.addEventListener('visibilitychange', back)

/* Once a second, so that an element may come and go at any time. Seconds in which nobody can see the page
   do not count. */
const waited = new WeakMap()
setInterval(() => {
  if (document.hidden) return
  for (const element of document.querySelectorAll('[data-every]')) {
    const seconds = (waited.get(element) ?? 0) + 1, due = seconds >= Number(element.dataset.every)
    waited.set(element, due ? 0 : seconds)
    if (due) send(partOf(element), element.dataset.tick)
  }
}, 1000)

const heard = new Set()
/** Listens to what the parts on screen want to hear. */
function listen() {
  for (const { dataset: { hear } } of document.querySelectorAll('[data-hear]')) {
    if (heard.has(hear)) continue
    heard.add(hear)
    document.addEventListener(hear, event => {
      const element = document.querySelector(`[data-hear="${CSS.escape(hear)}"]`)
      if (!element || partOf(element)?.broken) return
      event.preventDefault()
      send(partOf(element), element.dataset.heard.replaceAll(TYPED, () => JSON.stringify(JSON.stringify(event.detail ?? null))))
    })
  }
}

/* Going to another page */

history.scrollRestoration = 'manual'
let visits = 0
const here = () => location.pathname + location.search
let shown = here()

async function visit(url, forward) {
  const mine = ++visits
  let next, response
  try {
    response = await fetch(url, { headers: { Accept: 'text/html' } })
    if (!response.headers.get('Content-Type')?.startsWith('text/html')) return location.assign(url)
    next = new DOMParser().parseFromString(await response.text(), 'text/html')
  } catch { return location.assign(url) }
  if (mine !== visits) return
  // Another build has other files, and those need a full load.
  const files = doc => [...doc.querySelectorAll('link[rel=stylesheet], script[src]')].map(e => e.getAttribute('href') ?? e.getAttribute('src')).join()
  if (files(next) !== files(document)) return location.assign(url)
  for (const part of parts.values()) part.turn?.({ op: 'stop', page: part.name, live: part.live })
  if (forward) {
    history.replaceState({ scroll: scrollY }, '')
    history.pushState(null, '', response.url + new URL(url, location).hash)
  }
  shown = here()
  document.title = next.title
  document.body.replaceWith(next.body)
  scrollTo(0, forward ? 0 : history.state?.scroll ?? 0)
  document.querySelector('[autofocus], main')?.focus({ preventScroll: true })
  begin()
}

// A part for later is likely wanted soon when somebody points at what opens it.
for (const type of ['pointerover', 'focusin']) addEventListener(type, event => { const to = closest(event, 'data-to'); if (to) program(partNamed(to.dataset.to)?.element.dataset.wasm) })

// A link to a part of the page, such as the one that skips to its content, comes here too.
addEventListener('popstate', () => { if (here() !== shown) visit(location.href, false) })

/* Rebuilds of `stinger dev` */

const KEPT = 'stinger:kept'

async function watch() {
  let build = null
  for (;;) {
    await new Promise(resolve => setTimeout(resolve, 500))
    const news = await fetch('/assets/news').then(r => r.json()).catch(() => null)
    if (!news) continue
    build ??= news.build
    if (news.build !== build) {
      const part = main()
      if (part?.turn) sessionStorage.setItem(KEPT, JSON.stringify([location.href, part.turn({ op: 'state', page: part.name, live: part.live })]))
      return location.reload()
    }
    let shown = document.querySelector('.build-error')
    if (!news.error) shown?.remove()
    else {
      if (!shown) { shown = document.createElement('pre'); shown.className = 'build-error'; document.documentElement.append(shown) }
      if (shown.textContent !== news.error) shown.textContent = news.error
    }
  }
}

let kept = null
if ('dev' in document.body.dataset) {
  const [address, state] = JSON.parse(sessionStorage.getItem(KEPT) ?? '[]')
  sessionStorage.removeItem(KEPT)
  if (address === location.href) kept = state
  watch()
}
begin(kept)
