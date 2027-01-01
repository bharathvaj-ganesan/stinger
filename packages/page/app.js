// The browser side of stinger.page. It starts the page's WebAssembly, turns events into messages,
// shows what comes back, sends the calls a page asks for, and follows links without a full load.
// Everything about the app itself is Blood.

const text = new TextEncoder(), bytes = new TextDecoder()
const TYPED = JSON.stringify('stinger:typed')

/* The page that is open. `turn` is null until its WebAssembly is ready, and events wait in `early`. */
let page = { name: '', live: '', turn: null, early: [], broken: false }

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

/* One WebAssembly instance serves every page of this build. */
const loaded = new Map()
const program = url => loaded.get(url) ?? loaded.set(url, load(url)).get(url)

async function start(kept) {
  const mine = page = { name: document.body.dataset.page, live: '', turn: null, early: [], broken: false }
  if (!mine.name) return
  try {
    const turn = await program(document.body.dataset.wasm)
    if (page !== mine) return
    const begin = data => JSON.parse(turn({ op: 'start', page: mine.name, data }))
    // State kept over a rebuild counts only while its shape still matches.
    let first = kept ? begin(kept) : { error: 'none' }
    const resumed = !first.error
    if (!resumed) first = begin(document.getElementById('state').textContent)
    if (first.error) throw new Error(first.error)
    mine.live = first.live
    mine.turn = turn
    if (resumed) show(mine, JSON.parse(turn({ op: 'draw', page: mine.name, live: mine.live })))
    for (const message of mine.early.splice(0)) send(message)
    document.body.dataset.ready = ''
  } catch (error) {
    // The HTML from the server stays, and links and forms go back to what browsers do.
    mine.broken = true
    console.error('This page stays as the server sent it:', error)
  }
}

function send(message) { page.turn ? ask({ op: 'send', data: message }) : page.early.push(message) }

function ask(turn) {
  const mine = page
  const answer = JSON.parse(mine.turn({ page: mine.name, live: mine.live, ...turn }))
  if (answer.error) return console.error('stinger.page:', answer.error)
  show(mine, answer)
  for (const call of answer.calls) request(mine, call)
  if (answer.visit) visit(answer.visit, true)
}

async function request(mine, { ticket, method, url, body }) {
  let status = 0, reply = ''
  try {
    const headers = { Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) }
    const response = await fetch(url, { method, headers, body: body || undefined })
    reply = await response.text()
    status = response.status
  } catch { /* Status 0 tells the page that no answer arrived. */ }
  if (page !== mine) return
  // The session ended. The server sends a new load of this page to the sign-in and back.
  if (status === 401) return location.reload()
  ask({ op: 'reply', ticket, status, body: reply })
}

/* Showing */

function show(mine, { title, html }) {
  if (page !== mine) return
  document.title = title
  const next = new DOMParser().parseFromString(html, 'text/html').body
  const active = document.activeElement
  const range = active && 'selectionStart' in active && active.selectionStart !== null ? [active.selectionStart, active.selectionEnd, active.selectionDirection] : null
  children(document.body, next)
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

/* Events */

let composing = null
const closest = (event, attribute) => event.target.closest?.(`[${attribute}]`)
const typed = field => { if (!page.broken) send(field.dataset.input.replaceAll(TYPED, JSON.stringify(field.value))) }

addEventListener('input', event => { if (closest(event, 'data-input') === event.target && !event.isComposing) typed(event.target) })
addEventListener('compositionstart', event => { composing = event.target })
addEventListener('compositionend', event => { composing = null; if (event.target.dataset.input) typed(event.target) })

addEventListener('submit', event => {
  const form = closest(event, 'data-submit')
  if (!form || page.broken) return
  event.preventDefault()
  send(form.dataset.submit)
})

addEventListener('click', event => {
  const control = closest(event, 'data-click')
  if (control && !page.broken) { event.preventDefault(); return send(control.dataset.click) }
  const link = closest(event, 'href')
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  if (link.target || link.hasAttribute('download') || link.origin !== location.origin) return
  // A link to a place on this page is the browser's.
  if (link.hash && link.pathname === location.pathname && link.search === location.search) return
  event.preventDefault()
  visit(link.href, true)
})

/* Going to another page */

history.scrollRestoration = 'manual'
let visits = 0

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
  if (page.turn) page.turn({ op: 'stop', page: page.name, live: page.live })
  if (forward) {
    history.replaceState({ scroll: scrollY }, '')
    history.pushState(null, '', response.url + new URL(url, location).hash)
  }
  document.title = next.title
  document.getElementById('state').replaceWith(next.getElementById('state'))
  document.body.replaceWith(next.body)
  scrollTo(0, forward ? 0 : history.state?.scroll ?? 0)
  document.querySelector('[autofocus], main')?.focus({ preventScroll: true })
  start()
}

addEventListener('popstate', () => visit(location.href, false))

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
      if (page.turn) sessionStorage.setItem(KEPT, JSON.stringify([location.href, page.turn({ op: 'state', page: page.name, live: page.live })]))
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
start(kept)
