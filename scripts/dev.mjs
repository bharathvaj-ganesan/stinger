// Changes a project while `stinger dev` serves it, and watches the browser follow.
//
//   node scripts/dev.mjs http://127.0.0.1:8080 SETUP_PATH PROJECT
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { start } from './chrome.mjs'

const [base, setupPath, project] = process.argv.slice(2)
const { tab, step, stop } = await start(base)
// A rebuild can take a minute on a busy machine.
const rebuilt = (t, code) => t.until(code, code, 180)
const edit = (file, from, to) => {
  const path = join(project, file), text = readFileSync(path, 'utf8')
  assert.ok(text.includes(from), `${file} has no ${from}`)
  writeFileSync(path, text.replace(from, to))
}

try {
  const t = await tab()
  await t.open(setupPath)
  await t.click('[name=email]'); await t.type('ada@example.com')
  await t.click('[name=password]'); await t.type('correct horse')
  await t.enter()
  await t.ready()

  await step('a change reloads the browser, which keeps what was typed', async expect => {
    expect('ERR_CONNECTION_REFUSED')
    await t.click('.add input'); await t.type('half a thought')
    edit('app/todos_page.blood', 'page("Todos"', 'page("Plans"')
    await rebuilt(t, `document.querySelector('h1').textContent === 'Plans' && 'ready' in document.querySelector('[data-page]:not([data-later])').dataset`)
    assert.equal(await t.run(`document.querySelector('.add input').value`), 'half a thought')
  })
  await step('a broken build is shown, and the last good server goes on', async () => {
    edit('app/todos_page.blood', 'page("Plans"', 'page(s.nothing')
    await rebuilt(t, `document.querySelector('.build-error')?.textContent.includes('nothing')`)
    await t.click('.add button')
    await t.until(`document.querySelector('.list .text')?.textContent === 'half a thought'`)
  })
  await step('a repaired build comes back, and a state of another shape is dropped', async expect => {
    expect('ERR_CONNECTION_REFUSED')
    await t.click('.add input'); await t.type('dropped')
    edit('app/todos_page.blood', 'page(s.nothing', 'page("Again"')
    edit('app/todos_page.blood', '    todos: stinger.ui.Loaded<Vec<Todo>>,', '    todos: stinger.ui.Loaded<Vec<Todo>>,\n    /// New.\n    greeting: str,')
    edit('app/routes.blood', 'TodosPage { todos:', 'TodosPage { greeting: "hi", todos:')
    await rebuilt(t, `document.querySelector('h1').textContent === 'Again' && !document.querySelector('.build-error') && 'ready' in document.querySelector('[data-page]:not([data-later])').dataset`)
    assert.equal(await t.run(`document.querySelector('.add input').value`), '')
  })
  await step('a migration that loses data is not applied by saving a file', async expect => {
    edit('app/migrations.blood', '    ]\n}', '        sql.Migration { version: 1000, name: "drop", up: "DROP TABLE todos;" },\n    ]\n}')
    await rebuilt(t, `document.querySelector('.build-error')?.textContent.includes('needs approval')`)
    assert.equal(await t.run(`fetch('/api/todos').then(r => r.status)`), 200)
  })
  console.log('dev: passed')
} finally {
  await stop()
}
