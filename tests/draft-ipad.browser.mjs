import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { webkit } from 'playwright'
import { newDoc, newPoly, meas } from '../src/draft/model.ts'

const base = process.env.ROOMFORM_TEST_URL ?? 'http://127.0.0.1:4173/roomform/'
const webkitPath = process.env.ROOMFORM_WEBKIT_EXECUTABLE
const browser = await webkit.launch(webkitPath ? { executablePath: webkitPath } : {})
const room = newPoly([{x:0,y:0},{x:520,y:0},{x:520,y:320},{x:0,y:320}], true, 'room', 'Line 13')
room.me = [null, null, meas(5200, 'cm'), null]
const doc = { ...newDoc('iPad layout test','room'), entities:[room] }
doc.history = [{label:'Line 13 â€” edge 1', entity:room.id, mm:5200, unit:'cm', at:1}]
const captures = 'test-results/draft-ipad'
await mkdir(captures, { recursive: true })

async function layout(page, mode, keypad = true) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const sizes = await page.evaluate(() => {
    const rect = sel => document.querySelector(sel)?.getBoundingClientRect().toJSON()
    const vv = window.visualViewport
    const pad = document.querySelector('.rf-keypad')
    const apply = pad?.querySelector('.rf-apply')
    const hits = [...document.querySelectorAll('.rf-kp-head button,.rf-kp-grid button,.rf-kp-actions button,.rf-kp-unlock,.rf-zoom button,.rf-palette .rf-tool,.rf-display select,.rf-display button')].every(button => {
      const b = button.getBoundingClientRect()
      return button.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
    })
    const clipped = [...document.querySelectorAll('.rf-head button,.rf-head input')].filter(button => {
      const b=button.getBoundingClientRect()
      return b.width>0 && b.height>0 && (b.left<0 || b.right>innerWidth+1)
    }).length
    return {
      clipped,
      root: rect('.rf-draft'), head: rect('.rf-head'), stage: rect('.rf-stage'), palette: rect('.rf-palette'),
      pad: rect('.rf-keypad'), apply: apply?.getBoundingClientRect().toJSON(), hits,
      padScroll: pad ? pad.scrollHeight - pad.clientHeight : 0,
      vv: { top:vv.offsetTop, height:vv.height }, scroll: [scrollX,scrollY,document.documentElement.scrollHeight - innerHeight],
      backdrop:getComputedStyle(document.documentElement).backgroundColor,
      theme:document.querySelector('meta[name="theme-color"]').content,
    }
  })
  assert.ok(Math.abs(sizes.root.top - sizes.vv.top) <= 1, 'Draft begins at the visible viewport top')
  assert.ok(Math.abs(sizes.root.bottom - (sizes.vv.top + sizes.vv.height)) <= 1, 'Draft reaches the visible viewport bottom')
  assert.ok(sizes.head.top >= sizes.root.top && sizes.head.bottom <= sizes.stage.top, 'toolbar stays above canvas')
  assert.equal(sizes.backdrop,'rgb(9, 22, 36)')
  assert.equal(sizes.theme,'#091624')
  assert.equal(sizes.clipped,0,'top toolbar controls stay inside the viewport')
  assert.deepEqual(sizes.scroll,[0,0,0])
  if (!keypad) return
  assert.ok(sizes.pad.top >= sizes.stage.top && sizes.pad.bottom <= sizes.stage.bottom + 1)
  assert.equal(sizes.hits, true, 'all keypad actions are hit-testable')
  assert.ok(sizes.padScroll <= 1, 'keypad fits without scrolling at this iPad size ('+sizes.padScroll+' px overflow)')
  if (mode === 'landscape') assert.ok(sizes.stage.right - sizes.pad.right <= 14)
  else {
    assert.ok(Math.abs(sizes.stage.bottom - sizes.pad.bottom) <= 1)
    assert.ok(sizes.palette.bottom <= sizes.pad.top + 1, 'tool palette clears the bottom keypad')
  }
}
async function simulateToolbar(page, gap, offset) {
  await page.evaluate(({gap,offset}) => {
    const vv=window.visualViewport
    const height=innerHeight-gap
    Object.defineProperties(vv,{
      height:{configurable:true,get:()=>height},
      offsetTop:{configurable:true,get:()=>offset},
    })
    vv.dispatchEvent(new Event('resize'))
  }, { gap,offset })
}

try {
  for (const [mode,width,height] of [['landscape',1194,834],['landscape',1024,768],['portrait',834,1194],['portrait',768,1024]]) {
    const context = await browser.newContext({ viewport:{ width,height },isMobile:true,hasTouch:true })
    const page = await context.newPage()
    const errors=[]
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text())})
    await page.addInitScript(d => {
      if (sessionStorage.getItem('ipad-seed')) return
      sessionStorage.setItem('ipad-seed','1')
      localStorage.setItem('roomform-splash',JSON.stringify({loads:1}))
      localStorage.setItem('roomform-drafts-v2',JSON.stringify([d]))
    }, doc)
    await page.goto(base)
    await page.getByRole('button',{name:'Draft',exact:true}).first().tap()
    await page.locator('.rf-stage').waitFor()
    await layout(page,mode,false)
    // Essential mode hides the unconfirmed twin of a confirmed wall, so show every dimension here.
    await page.getByLabel('Dimension visibility').selectOption('all')
    const dim=page.locator('[data-dim$=":e0"]')
    await dim.tap()
    const pad=page.getByRole('dialog',{name:'Line 13 — Edge 1',exact:true})
    await pad.waitFor()
    const unlock=pad.getByRole('button',{name:'Unlock conflicting readings and apply'})
    assert.equal(await unlock.count(),0)
    await layout(page,mode)
    if(width===1194){
      await page.setViewportSize({width:834,height:1194})
      await layout(page,'portrait')
      await page.setViewportSize({width,height})
      await layout(page,mode)
    }
    for(const digit of '490')await pad.getByRole('button',{name:digit,exact:true}).tap()
    assert.equal(await unlock.count(),0)
    await pad.getByRole('button',{name:'Apply',exact:true}).tap()
    await pad.getByRole('alert').getByText(/would also change the confirmed/).waitFor()
    await unlock.waitFor()
    await layout(page,mode)
    await page.screenshot({path:captures+'/'+mode+'-'+width+'.png'})
    await simulateToolbar(page, mode==='landscape'?86:110,12)
    await layout(page,mode)
    await pad.getByRole('button',{name:'Clear',exact:true}).tap()
    assert.equal(await unlock.count(),0)
    for(const digit of '490')await pad.getByRole('button',{name:digit,exact:true}).tap()
    await pad.getByRole('button',{name:'Apply',exact:true}).tap()
    await unlock.tap()
    await pad.waitFor({state:'hidden'})
    const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('roomform-drafts-v2'))[0])
    assert.equal(stored.entities[0].me[0].mm,4900)
    assert.equal(stored.entities[0].me[2],null)
    assert.match(stored.history[0].label,/â€”/,'legacy history is preserved in storage')
    await page.getByRole('button',{name:'More',exact:true}).tap()
    await page.getByRole('menuitem',{name:'Measurement history'}).tap()
    await page.getByText('Line 13 — Edge 1',{exact:true}).waitFor()
    await page.getByRole('button',{name:'Close',exact:true}).tap()
    await page.getByRole('button',{name:'Back to RoomForm',exact:true}).tap()
    assert.equal(await page.locator('html.roomform-draft-open').count(),0)
    assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'),'#f6f5f2')
    assert.deepEqual(errors,[])
    console.log('WebKit iPad '+mode+' '+width+' × '+height+' passed with and without simulated browser toolbars')
    await context.close()
  }
} finally { await browser.close() }
