// Uses the file browser of the example app the way a person does, with real files and a new setup.
//
//   node scripts/files.mjs http://localhost:8080 SETUP_PATH [FOLDER_FOR_SCREENSHOTS]
import assert from 'node:assert/strict'
import { start } from './chrome.mjs'

const [base, setupPath, shots] = process.argv.slice(2)
const { tab, step, stop } = await start(base, shots)
const names = `[...document.querySelectorAll('tbody tr')].map(e => e.dataset.key)`
const labelled = text => `[aria-label=${JSON.stringify(text)}]`
const strange = `Ünter den "Linden" & <b>100%<b> #1?.txt`

try {
  const t = await tab()
  await t.look(1200, 'light')
  const put = (folder, name, body, type = '') => t.run(`(async () => { const f = new FormData(); f.append('folder', ${JSON.stringify(folder)}); f.append('file', new File([${body}], ${JSON.stringify(name)}, { type: ${JSON.stringify(type)} })); const r = await fetch('/api/files/upload', { method: 'POST', body: f }); return r.status })()`)
  // Without the middle of a fade.
  const shot = async name => { await t.run(`Promise.allSettled(document.getAnimations().filter(a => a.effect.getTiming().iterations === 1).map(a => a.finished))`); await t.shot(name) }
  const button = async (scope, text) => {
    const at = `[...document.querySelectorAll(${JSON.stringify(scope + ' button')})].find(e => e.textContent.trim() === ${JSON.stringify(text)})`
    await t.until(`!!${at}`); await t.run(`${at}.click()`)
  }

  await step('an empty folder says what to do', async () => {
    await t.open(setupPath)
    await t.click('[name=email]'); await t.type('ada@example.com')
    await t.click('[name=password]'); await t.type('correct horse')
    await t.enter()
    await t.until(`location.pathname === '/'`)
    await t.open('/files'); await t.ready()
    await t.until(`document.body.innerText.includes('No files yet')`)
    await shot('empty-light')
  })

  await step('a folder is made with the keyboard, and a bad name is refused', async () => {
    await button('.files', 'New folder')
    await t.until(`document.activeElement.id === 'new-folder-name'`)
    await t.type('a/b'); await t.enter()
    await t.until(`document.querySelector('#new-folder .error')?.textContent.includes('slash')`)
    await shot('new-folder-error')
    await t.run(`document.activeElement.select()`); await t.type('Reports & é'); await t.enter()
    await t.until(`${names}.length === 1 && !document.querySelector('dialog:modal')`)
  })

  await step('folders open, with their way in the address', async () => {
    assert.equal(await put('Reports & é', strange, `'hello'`, 'text/plain'), 200)
    await t.click('tbody th a')
    await t.until(`document.querySelector('h1').textContent === 'Reports & é' && ${names}.length === 1`)
    assert.equal(await t.run(`decodeURIComponent(location.search)`), '?folder=Reports & é/')
    assert.equal(await t.run(`document.querySelectorAll('tbody b').length`), 0)
    await t.run(`history.back()`)
    await t.until(`document.querySelector('h1').textContent === 'Files'`)
    await t.run(`history.forward()`)
    await t.until(`document.querySelector('h1').textContent === 'Reports & é'`); await t.ready()
  })

  await step('a strange name survives a rename and a download', async () => {
    await t.click(labelled(`Rename ${strange}`))
    await t.until(`document.activeElement.id === 'rename-name'`)
    assert.equal(await t.run(`document.activeElement.value`), strange)
    await t.run(`document.activeElement.select()`); await t.type(`2 ${strange}`); await t.enter()
    await t.until(`${names}[0] === ${JSON.stringify(`Reports & é/2 ${strange}`)}`)
    assert.equal(await t.run(`fetch(document.querySelector(${JSON.stringify(labelled(`Download 2 ${strange}`))}).href).then(r => r.text())`), 'hello')
    assert.equal(await t.run(`fetch([...document.querySelectorAll('.files a')].find(e => e.ariaLabel === 'Download all as ZIP' || e.textContent.includes('Download all')).href).then(r => r.arrayBuffer()).then(b => new TextDecoder().decode(b.slice(0, 2)))`), 'PK')
  })

  await step('a picture is looked at, and files are selected and deleted', async () => {
    assert.equal(await put('', 'photo.svg', `'<svg xmlns="http://www.w3.org/2000/svg"/>'`, 'image/svg+xml'), 200)
    await t.run(`(async () => { const c = new OffscreenCanvas(640, 360), d = c.getContext('2d'); const g = d.createLinearGradient(0, 0, 640, 360); g.addColorStop(0, '#2a6'); g.addColorStop(1, '#136'); d.fillStyle = g; d.fillRect(0, 0, 640, 360); const f = new FormData(); f.append('file', new File([await c.convertToBlob()], 'harbour.png', { type: 'image/png' })); await fetch('/api/files/upload', { method: 'POST', body: f }) })()`)
    for (const n of ['budget-2027.csv', 'notes.txt', 'A very long name that goes on and on until it does not fit on one line of a phone.pdf']) assert.equal(await put('', n, `'x'.repeat(${n.length * 977})`, n.endsWith('txt') ? 'text/plain' : ''), 200)
    await t.open('/files'); await t.ready()
    await shot('list-light')
    assert.ok(await t.run(`(e => e.textContent.includes(e.dateTime.slice(11, 16)))(document.querySelector('tbody time'))`), 'the column says UTC')
    await t.look(1200, 'dark'); await shot('list-dark')
    await t.look(390, 'dark'); await shot('phone-dark')
    await t.look(390, 'light'); await shot('phone-light')
    assert.ok(await t.run(`document.documentElement.scrollWidth <= innerWidth`), 'the page is not wider than a phone')
    await t.look(1200, 'light')
    assert.ok(await t.run(`(e => e.scrollWidth <= e.clientWidth)(document.querySelector('.table'))`), 'a long name does not push the buttons away')
    await button('tbody', 'harbour.png')
    await t.until(`document.querySelector('#look img')?.naturalWidth === 640`)
    await shot('picture-light')
    await t.press('Escape', 'Escape', 27)
    await t.until(`!document.querySelector('dialog:modal')`)
    await t.click('[data-key="notes.txt"] .check'); await t.click('[data-key="photo.svg"] .check')
    await t.until(`document.querySelector('.files-bar').textContent.includes('2 selected')`)
    await shot('selected-light')
    await button('.files-bar', 'Delete')
    await t.until(`!!document.querySelector('#delete:modal')`)
    await shot('delete-light')
    await button('#delete', 'Delete')
    await t.until(`!${names}.includes('notes.txt') && !${names}.includes('photo.svg') && !document.querySelector('dialog:modal')`)
  })

  await step('a folder is deleted after a question', async () => {
    await t.click(labelled('Delete folder Reports & é'))
    await button('#delete-folder', 'Delete folder')
    await t.until(`!${names}.includes('Reports & é/')`)
  })
} finally { await stop() }
