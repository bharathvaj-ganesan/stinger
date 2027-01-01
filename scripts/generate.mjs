// Uses the pages of two generated resources the way a person does. See generate.sh.
//
//   node scripts/generate.mjs http://127.0.0.1:8080 SETUP_PATH [FOLDER_FOR_SCREENSHOTS]
import assert from 'node:assert/strict'
import { start } from './chrome.mjs'

const [base, setupPath, shots] = process.argv.slice(2)
const { tab, step, stop, complaints } = await start(base, shots)
const button = name => `[...document.querySelectorAll('button')].find(e => e.checkVisibility() && (e.getAttribute('aria-label') || e.innerText.trim()) === ${JSON.stringify(name)})`
const rows = `[...document.querySelectorAll('tbody tr')].map(r => [...r.children].map(c => c.innerText.trim()))`

try {
  const t = await tab()
  await t.look(1200, 'light')
  const go = async path => { await t.open(path); await t.until(`'ready' in (document.querySelector('main[data-page]')?.dataset ?? {})`, 'the page to run in the browser') }
  const press = async name => {
    await t.until(`!!${button(name)}`, `the button ${name}`)
    await t.run(`${button(name)}.setAttribute('data-press-me', '')`)
    await t.click('[data-press-me]')
    await t.run(`document.querySelector('[data-press-me]')?.removeAttribute('data-press-me')`)
  }
  const fill = async (name, value) => { await t.click(`dialog [name=${name}]`); await t.run(`document.activeElement.select()`); value ? await t.type(value) : await t.press('Backspace', 'Backspace', 8) }
  const choose = (name, value) => t.run(`(() => { const e = document.querySelector('dialog [name=${name}]'); e.value = [...e.options].find(o => o.text === ${JSON.stringify(value)}).value; e.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  const date = (name, value) => t.run(`(() => { const e = document.querySelector('dialog [name=${name}]'); e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  const open = id => t.until(`document.querySelector('#${id}-dialog').matches(':modal')`)
  const closed = id => t.until(`!document.querySelector('#${id}-dialog').open`)
  const says = text => t.until(`document.body.innerText.includes(${JSON.stringify(text)})`)
  const everywhere = async name => {
    for (const [width, size] of [[1200, 'desktop'], [390, 'phone']]) for (const scheme of ['light', 'dark']) {
      await t.look(width, scheme)
      assert.equal(await t.run('document.documentElement.scrollWidth <= innerWidth'), true, `${name} is wider than a ${size}`)
      await t.shot(`${name}-${size}-${scheme}`)
    }
    await t.look(1200, 'light')
  }

  await step('the first account finds both pages in the menu', async () => {
    await t.open(setupPath)
    await t.click('[name=email]'); await t.type('ada@example.com')
    await t.click('[name=password]'); await t.type('correct horse')
    await t.enter()
    await t.until(`!!document.querySelector('a[href="/projects"]') && !!document.querySelector('a[href="/tasks"]')`)
  })

  await step('a project: its mistakes are explained before it is sent', async () => {
    await go('/projects'); await says('No projects yet')
    await press('New project'); await open('project')
    await fill('budget', '-5'); await press('Save')
    await t.until(`document.querySelectorAll('#project-dialog .error').length === 2`)
    await t.shot('project-mistakes')
  })

  await step('a project is added, changed and found, and its name is taken', async expect => {
    await fill('name', 'Garden <b>wall</b>'); await fill('budget', '1200'); await fill('notes', 'Two\nlines'); await press('Save')
    await closed('project')
    await t.until(`${rows}[0]?.[0] === 'Garden <b>wall</b>'`)
    assert.deepEqual((await t.run(rows))[0].slice(0, 3), ['Garden <b>wall</b>', 'Active', '1200'])
    await press('Edit Garden <b>wall</b>'); await open('project')
    assert.equal(await t.run(`document.querySelector('dialog [name=notes]').value`), 'Two\nlines')
    await fill('name', 'Garden'); await choose('status', 'On hold'); await fill('budget', ''); await press('Save')
    await closed('project')
    await t.until(`${rows}[0]?.[1] === 'On hold'`)
    await press('New project'); await open('project')
    assert.equal(await t.run(`document.querySelector('dialog [name=name]').value`), '')
    expect('409')
    await fill('name', 'Garden'); await press('Save')
    await says('This already exists.')
    await t.shot('project-taken')
    await fill('name', 'House'); await press('Save'); await closed('project')
    await t.until(`${rows}.length === 2`)
    await press('On hold'); await t.until(`${rows}.length === 1 && location.search.includes('status=on_hold')`)
    await press('All'); await t.until(`${rows}.length === 2`)
    await t.click('[name=q]'); await t.type('hou'); await t.until(`${rows}.length === 1 && location.search.includes('q=hou')`)
    await go('/projects?q=nothing'); await says('Nothing matches')
  })

  await step('a task refers to a project', async () => {
    await go('/tasks'); await says('No tasks yet')
    await press('New task'); await open('task')
    await press('Save')
    await t.until(`document.querySelectorAll('#task-dialog .error').length === 3`)
    await t.shot('task-mistakes')
    await fill('title', 'Buy bricks'); await choose('project_id', 'Garden'); await date('due', '2027-03-01'); await fill('hours', '1.5'); await fill('points', '3')
    await t.click('#task-dialog [role=checkbox]')
    await everywhere('task-form')
    await press('Save'); await closed('task')
    await t.until(`${rows}[0]?.[0] === 'Buy bricks'`)
    assert.deepEqual((await t.run(rows))[0].slice(0, 5), ['Buy bricks', 'Garden', '2027-03-01', '1.5', 'Yes'])
    await press('Edit Buy bricks'); await open('task')
    assert.equal(await t.run(`document.querySelector('#task-dialog [role=checkbox]').getAttribute('aria-checked') === 'true'`), true)
    await choose('project_id', 'House'); await press('Save'); await closed('task')
    await t.until(`${rows}[0]?.[1] === 'House'`)
    await everywhere('tasks')
    assert.deepEqual(await complaints(t), [])
  })

  await step('a project with tasks stays, and goes once they are gone', async expect => {
    await go('/projects')
    expect('409')
    await press('Delete House'); await t.shot('project-delete'); await press('Delete')
    await says('The project is still there')
    assert.equal((await t.run(rows)).length, 2)
    await go('/tasks')
    await press('Delete Buy bricks'); await press('Delete')
    await says('No tasks yet')
    await go('/projects')
    await press('Delete House'); await press('Delete')
    await t.until(`${rows}.length === 1`)
    await everywhere('projects')
    assert.deepEqual(await complaints(t), [])
  })

  await step('what could not load says so, and is tried again', async expect => {
    expect('ERR_BLOCKED_BY_CLIENT')
    await t.cdp('Network.setBlockedURLs', { urls: ['*/api/projects*'] })
    await press('On hold'); await says('Could not refresh the projects')
    await t.shot('projects-failed')
    await t.cdp('Network.setBlockedURLs', { urls: [] })
    await press('Try again'); await t.until(`${rows}.length === 1`)
  })
} finally {
  await stop()
}
