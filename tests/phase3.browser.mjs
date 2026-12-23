// Run with: npx tsx tests/phase3.browser.mjs (requires Playwright and a running production preview).
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import { chromium, webkit } from 'playwright'
import { Box3, Mesh, Raycaster, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { OBJLoader } from 'three/addons/loaders/OBJLoader.js'
import { unzipSync, strFromU8 } from 'three/addons/libs/fflate.module.js'
import { createRoom } from '../src/model.ts'
import { newDoc, newRect, newPoly, newWardrobe, meas } from '../src/draft/model.ts'
import { parseDxfBasic } from '../src/draft/exporter.ts'
import { newOpening } from '../src/draft/ops.ts'

const base=process.env.ROOMFORM_TEST_URL??'http://127.0.0.1:4173/roomform/'
const screenshots=path.resolve('Roomform-Visual-Review/Draft-Phase-3')
const exports=path.resolve('test-results/phase3-models')
await fs.mkdir(screenshots,{recursive:true});await fs.mkdir(exports,{recursive:true})
const dimensions=[[1920,1080],[1366,768],[1194,834],[1024,768],[834,1194],[390,844],[320,568]]
const points=p=>p.map(([x,y])=>({x,y}))
const l=newPoly(points([[0,0],[600,0],[600,250],[400,250],[400,400],[0,400]]),true,'room','Surveyed L room')
l.me[0]=meas(6000,'cm');l.me[1]=meas(2500,'cm')
const door={...newOpening('door',l.id,0,427,600),offset:382,width:90}
const window={...newOpening('window',l.id,5,75,400),offset:45,width:120}
const wardrobe=newWardrobe(38,330);wardrobe.name='Cream and walnut wardrobe'
const bed=newRect(42,110,130,180,'furniture','Bed 1'),desk=newRect(322,88,120,65,'furniture','Desk 1');desk.rot=8
const counter=newRect(220,266,150,60,'furniture','Countertop')
const sink={...newRect(275,276,60,38,'cutout','Sink'),parent:counter.id}
const label={id:'fixture-text',kind:'text',role:'annotation',name:'Note',at:{x:250,y:220},text:'غرفة النوم\nBedroom plan',size:17,bold:true}
const draft={...newDoc('Surveyed L room','room'),entities:[l,door,window,wardrobe,bed,desk,counter,sink,label]}
const conflict=newPoly(points([[0,0],[300,0],[450,0],[450,160],[360,160],[360,290],[0,290]]),true,'room','Recessed room')
conflict.me=[meas(3000,'cm'),null,null,meas(860,'cm'),meas(1320,'cm'),meas(3600,'cm'),meas(2900,'cm')]
const measured={...newDoc('Measurement review','room'),entities:[conflict,{...newOpening('door',conflict.id,0,30,300),offset:30},newRect(20,220,300,60,'furniture','Wardrobe'),newRect(250,60,65,45,'furniture','Table')]}
const legacy=createRoom('Stored test bedroom','bedroom',{width:520,depth:320,ceiling:280})
const studio={kind:'roomform-studio',version:3,name:'Isolated test studio',rooms:[legacy],activeRoomId:legacy.id,updatedAt:0}
const errors=[]
async function isolated(browser,width,height,doc=draft,touch=false){
  const context=await browser.newContext({viewport:{width,height},hasTouch:touch,acceptDownloads:true})
  await context.addInitScript(({studio,doc})=>{
    if(sessionStorage.getItem('phase3-seeded'))return
    sessionStorage.setItem('phase3-seeded','1')
    localStorage.setItem('roomform-splash',JSON.stringify({loads:1}))
    localStorage.setItem('roomform-onboarding','true')
    localStorage.setItem('roomform-studio',JSON.stringify(studio))
    localStorage.setItem('roomform-drafts-v2',JSON.stringify([doc]))
  },{studio,doc})
  const page=await context.newPage()
  page.on('pageerror',error=>errors.push(String(error)))
  page.on('console',message=>{if(message.type()==='error')errors.push(message.text())})
  await page.goto(base,{waitUntil:'domcontentloaded'})
  return {context,page}
}
const snap=(page,name)=>page.screenshot({path:path.join(screenshots,name+'.png'),animations:'disabled'})
const enterDraft=async p=>{await p.getByRole('button',{name:'Draft',exact:true}).first().click();await p.locator('.rf-svg').waitFor()}
const draftMode=(p,v)=>p.getByLabel('Dimension visibility').selectOption(v)
async function coords(p,x,y){
  return p.locator('.rf-svg').evaluate((el,[x,y])=>{const b=el.getBoundingClientRect(),[u,v,z]=el.dataset.view.split(',').map(Number);return [b.left+u+x*z,b.top+v+y*z]},[x,y])
}
const at=async(p,x,y)=>p.mouse.click(...await coords(p,x,y))
const stored=(p,key)=>p.evaluate(k=>JSON.parse(localStorage.getItem(k)),key)
const ready3D=async p=>{await p.locator('.three-stage canvas').first().waitFor();await p.waitForFunction(()=>!!document.querySelector('.three-stage canvas')?.dataset.cam)}
const close=p=>p.getByRole('button',{name:'Close',exact:true}).click()
async function modeShots(p) {
  await draftMode(p,'hidden'); assert.equal(await p.locator('[data-dim]').count(),0);await snap(p,'01-clean')
  await draftMode(p,'minimal');assert.ok(await p.locator('[data-dim]').count()>=4);await snap(p,'02-essential')
  await draftMode(p,'selected');await at(p,425,0);assert.ok(await p.locator('[data-dim]').count()>=2);await snap(p,'03-selected')
  assert.match(await p.locator('.rf-opening-info').innerText(),/Door 1.*90 × 210/s)
  await draftMode(p,'all');assert.ok(await p.locator('[data-dim]').count()>=10);await snap(p,'04-all')
  await draftMode(p,'hidden');await at(p,425,0);await snap(p,'05-opening-labels');await at(p,655,150)
  await p.getByRole('button',{name:'Fit drawing'}).click();await at(p,335,293);await draftMode(p,'selected');await snap(p,'06-furnished-irregular-draft')
  await at(p,655,150)
}
async function generate(p){
  await p.getByRole('button',{name:'Generate 3D',exact:true}).click()
  const d=p.getByRole('dialog')
  assert.match(await d.innerText(),/21.00 m² floor · 20.00 m perimeter/)
  await snap(p,'08-generate-3d')
  await d.getByRole('button',{name:'Generate new room'}).click()
  await ready3D(p)
  const state=await stored(p,'roomform-studio').catch(()=>null)
  if(state?.rooms.length===1)await p.waitForFunction(()=>JSON.parse(localStorage.getItem('roomform-studio')).rooms.length===2)
  const saved=await stored(p,'roomform-studio')
  assert.equal(saved.rooms[0].id,legacy.id)
  const generated=saved.rooms.find(r=>r.id===saved.activeRoomId)
  assert.equal(generated.room.boundary.vertices.length,6)
  assert.deepEqual(generated.layouts[0].furniture.map(f=>f.name),['Cream and walnut wardrobe','Bed 1','Desk 1','Countertop'])
  assert.equal(generated.doors[0].start,382)
  assert.equal(generated.windows[0].edge,l.id+':w5')
}
async function openExport(p){
  await p.getByRole('button',{name:'Export',exact:true}).first().click()
  await p.getByRole('button',{name:'3D model…',exact:true}).click()
  const dialog=p.getByRole('dialog',{name:'Export 3D model'});await dialog.waitFor();return dialog
}
async function download(p,d,format){
  await d.getByLabel('File format').selectOption(format)
  await d.getByRole('button',{name:'Prepare model',exact:true}).click()
  const link=d.getByRole('link',{name:'Download '+format.toUpperCase()})
  await link.waitFor({timeout:60000})
  const promise=p.waitForEvent('download')
  await link.click()
  const file=await promise
  const target=path.join(exports,file.suggestedFilename())
  await file.saveAs(target)
  const bytes=await fs.readFile(target)
  assert.ok(bytes.length>1000)
  return bytes
}
const browser=await chromium.launch({args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']})
try {
  const {page:p,context}=await isolated(browser,...dimensions[0])
  await enterDraft(p);await modeShots(p)
  await p.getByRole('button',{name:'More tools',exact:true}).click()
  await snap(p,'13-advanced-cad')
  await p.getByRole('button',{name:'Shapes',exact:true}).click()
  await p.getByRole('button',{name:'Arc',exact:true}).click()
  for(const point of [[635,92],[657,114],[679,92]])await at(p,...point)
  assert.ok((await stored(p,'roomform-drafts-v2'))[0].entities.some(e=>e.kind==='arc'&&e.r>0))
  await p.keyboard.press('Control+z')
  await p.getByRole('button',{name:'More',exact:true}).click()
  await p.getByRole('menuitem',{name:'Wardrobe views',exact:true}).click()
  await p.getByText('Doors and compartments',{exact:true}).click()
  await p.getByText('Section 1 · 60cm',{exact:true}).click()
  await p.locator('.wv-config details[open]').getByLabel('Shelves',{exact:true}).fill('2')
  await p.locator('.wv-config details[open]').getByLabel('Drawers',{exact:true}).fill('1')
  assert.equal((await stored(p,'roomform-drafts-v2'))[0].entities.find(e=>e.kind==='wardrobe').compartments[0].drawers,1)
  await p.getByText('Doors and compartments',{exact:true}).click()
  await snap(p,'11-wardrobe-technical')
  await p.getByRole('button',{name:'Close wardrobe views'}).click()
  await p.getByRole('button',{name:'Export',exact:true}).click()
  const print=p.getByRole('dialog')
  const draftFiles={}
  for(const format of ['SVG','PNG','DXF','JSON']){
    await print.getByRole('radio',{name:format,exact:true}).click()
    const pending=p.waitForEvent('download')
    await print.getByRole('button',{name:'Download '+format,exact:true}).click()
    const file=await pending, target=path.join(exports,file.suggestedFilename())
    await file.saveAs(target); draftFiles[format]=await fs.readFile(target)
  }
  assert.match(draftFiles.SVG.toString(),/غرفة النوم/)
  assert.equal(draftFiles.PNG.toString('ascii',1,4),'PNG')
  assert.ok(parseDxfBasic(draftFiles.DXF.toString()).lines.length>0)
  assert.equal(JSON.parse(draftFiles.JSON).docs[0].id,draft.id)
  const printPage=await context.newPage()
  await printPage.setContent(draftFiles.SVG.toString().replace(/^<\?xml[^>]+>\s*/,''))
  const pdf=await printPage.pdf({format:'A4',landscape:true,printBackground:true,path:path.join(exports,'surveyed-l-print.pdf')})
  assert.equal(pdf.toString().startsWith('%PDF'),true)
  assert.ok(pdf.length>5000)
  await printPage.close()
  await print.getByRole('button',{name:'Close export'}).click()
  await generate(p)
  const visibility=p.getByRole('radiogroup',{name:'Wall visibility'}).first()
  await visibility.getByRole('radio',{name:'Cutaway',exact:true}).click();await p.waitForTimeout(350);await snap(p,'09-l-room-3d-cutaway')
  await p.getByRole('button',{name:'Open door',exact:true}).click()
  await p.waitForTimeout(350);await snap(p,'10-furnished-room-3d')
  await p.getByRole('button',{name:'Close door',exact:true}).click()
  await p.getByRole('button',{name:'Top View',exact:true}).click()
  await p.waitForFunction(()=>JSON.parse(document.querySelector('canvas[data-cam]').dataset.cam).view==='top')
  await p.getByRole('button',{name:'Inside Room',exact:true}).click()
  await p.waitForFunction(()=>JSON.parse(document.querySelector('canvas[data-cam]').dataset.cam).view==='inside')
  const [ex,,ez]=JSON.parse(await p.locator('canvas[data-cam]').getAttribute('data-cam')).p
  assert.ok(ex<1||ez<.5,'eye is outside the L notch')
  await p.getByRole('button',{name:'3D Overview',exact:true}).click()
  await snap(p,'12-wardrobe-3d')
  await visibility.getByRole('radio',{name:'See-through',exact:true}).click()
  await visibility.getByRole('radio',{name:'Solid walls',exact:true}).click()
  await p.getByRole('button',{name:'2D',exact:true}).click();await p.locator('.plan-svg').waitFor()
  assert.ok(await p.locator('.plan-svg path[fill-rule="evenodd"]').count())
  const pos=async (x,y)=>p.locator('.plan-svg > g[transform]').evaluate((el,[x,y])=>{const q=new DOMPoint(x,y).matrixTransform(el.getScreenCTM());return [q.x,q.y]},[x,y])
  const changes=await stored(p,'roomform-studio')
  const active=changes.rooms.find(r=>r.id===changes.activeRoomId)
  const deskId=active.layouts[0].furniture.find(f=>f.name==='Desk 1').id
  const bench=active.layouts[0].furniture.find(f=>f.id===deskId)
  await p.mouse.move(...await pos(bench.x,bench.y))
  await p.mouse.down();await p.mouse.move(...await pos(500,340),{steps:8});await p.mouse.up()
  await p.waitForTimeout(500)
  const moved=(await stored(p,'roomform-studio')).rooms.find(r=>r.id===active.id).layouts[0].furniture.find(f=>f.id===deskId)
  assert.ok(moved.x<450||moved.y<250,'desk cannot enter absent corner')
  await p.getByRole('button',{name:'Undo',exact:true}).first().click()
  const d=await openExport(p);await snap(p,'14-model-export')
  await d.getByLabel('Materials',{exact:true}).uncheck()
  const glb=await download(p,d,'glb')
  assert.equal(glb.toString('ascii',0,4),'glTF')
  const module=await new GLTFLoader().parseAsync(glb.buffer.slice(glb.byteOffset,glb.byteOffset+glb.byteLength),'')
  const scene=module.scene;scene.updateMatrixWorld(true)
  const furniture=scene.getObjectByName('Cream_and_walnut_wardrobe')??scene.getObjectByName('Cream and walnut wardrobe')
  assert.ok(furniture,'wardrobe survives GLB reimport')
  const size=new Box3().setFromObject(furniture).getSize(new Vector3())
  assert.ok(Math.abs(size.x-2.4)<.02 && Math.abs(size.y-2.8)<.03 && Math.abs(size.z-.6)<.05)
  const floor=scene.getObjectByName('Floor'), wall=scene.getObjectByName('Wall_1')??scene.getObjectByName('Wall 1')
  assert.ok(floor&&wall)
  assert.ok(new Raycaster(new Vector3(-1,1,1),new Vector3(0,-1,0)).intersectObject(floor,true).length)
  assert.equal(new Raycaster(new Vector3(2,1,1),new Vector3(0,-1,0)).intersectObject(floor,true).length,0)
  assert.equal(new Raycaster(new Vector3(1.27,1,-2.3),new Vector3(0,0,1),0,.6).intersectObject(wall,true).length,0,'open masonry through doorway')
  assert.ok(new Raycaster(new Vector3(1.27,2.4,-2.3),new Vector3(0,0,1),0,.6).intersectObject(wall,true).length>0,'lintel over doorway')
  let count=0;scene.traverse(o=>{if(o instanceof Mesh)count++;assert.ok(!o.isCamera&&!o.isLight)})
  const gltf=JSON.parse((await download(p,d,'gltf')).toString())
  assert.equal(gltf.asset.version,'2.0');assert.ok(gltf.meshes.length>10)
  const usdz=unzipSync(await download(p,d,'usdz'))
  const main=strFromU8(Object.values(usdz)[0])
  assert.match(main,/^#usda 1.0/);assert.match(main,/metersPerUnit = 1/);assert.ok(Object.keys(usdz).some(k=>k.includes('geometries')))
  const zip=unzipSync(await download(p,d,'obj'))
  assert.match(strFromU8(zip['room.mtl']),/newmtl/)
  const obj=new OBJLoader().parse(strFromU8(zip['room.obj']));assert.ok(obj.children.length>10)
  console.log('exports parsed',JSON.stringify({glbMeshes:count,glbSize:glb.length,gltfMeshes:gltf.meshes.length,usdzFiles:Object.keys(usdz).length,objMeshes:obj.children.length}))
  await d.getByLabel('Materials',{exact:true}).check()
  const textured=await download(p,d,'glb')
  const manifest=JSON.parse(textured.toString('utf8',20,20+textured.readUInt32LE(12)))
  assert.ok(manifest.textures?.length>0 && manifest.materials?.length>0)
  await close(p)
  await p.getByRole('button',{name:'My Spaces / Home'}).click()
  await p.getByRole('button',{name:'Add My Actual Bedroom'}).click()
  await p.locator('.plan-svg').waitFor();await snap(p,'18-bedroom-regression')
  const state=await stored(p,'roomform-studio')
  assert.ok(state.rooms.some(r=>r.id===legacy.id))
  await context.close()

  const rect=newRect(0,0,520,320,'room','Measured bedroom')
  const rectangular={...newDoc('Measured bedroom','room'),entities:[rect,{...newOpening('door',rect.id,'top',368,520),offset:368,width:90}]}
  const rectangle=await isolated(browser,1024,768,rectangular)
  await enterDraft(rectangle.page)
  await rectangle.page.getByRole('button',{name:'Generate 3D',exact:true}).click()
  assert.match(await rectangle.page.getByRole('dialog').innerText(),/16.64 m² floor · 16.80 m perimeter/)
  await rectangle.page.getByRole('button',{name:'Generate new room'}).click();await ready3D(rectangle.page)
  const rectangleState=await stored(rectangle.page,'roomform-studio')
  const room=rectangleState.rooms.find(r=>r.id!==legacy.id)
  assert.ok(room);assert.deepEqual([room.doors[0].start,room.doors[0].width,room.windows.length],[368,90,0])
  await rectangle.context.close()

  const c=await isolated(browser,1366,768,measured)
  await enterDraft(c.page);await c.page.getByRole('button',{name:'Generate 3D',exact:true}).click()
  assert.match(await c.page.getByRole('dialog').innerText(),/4.0 cm, vertical 2.0 cm/)
  await snap(c.page,'07-measurement-conflict')
  await c.page.getByRole('button',{name:'Apply proposed correction'}).click()
  assert.deepEqual((await stored(c.page,'roomform-drafts-v2'))[0].entities[0].me,conflict.me)
  await c.page.getByRole('button',{name:'Generate new room'}).click();await ready3D(c.page)
  await c.context.close()

  const touch=await isolated(browser,1024,768,newDoc('Simulated stylus','room'),true)
  await enterDraft(touch.page)
  const stage=touch.page.locator('.rf-svg')
  // New sketches start in Smart Draw; this check covers palm rejection with the Rectangle tool.
  await touch.page.getByRole('button',{name:'Shapes',exact:true}).click()
  await touch.page.getByRole('button',{name:'Rectangle',exact:true}).click()
  const press=async (type,pointerType,pointerId,x,y)=>{
    const box=await stage.boundingBox()
    await stage.dispatchEvent(type,{pointerType,pointerId,clientX:box.x+x,clientY:box.y+y,button:0,buttons:type==='pointerup'?0:1,bubbles:true})
  }
  await press('pointerdown','pen',1,270,180)
  await press('pointerdown','touch',2,460,270)
  await press('pointerup','touch',2,460,270)
  await press('pointermove','pen',1,550,425)
  await press('pointerup','pen',1,550,425)
  const drawing=(await stored(touch.page,'roomform-drafts-v2'))[0]
  assert.equal(drawing.entities.length,1)
  assert.ok(drawing.entities[0].w>100&&drawing.entities[0].d>100)
  const v0=await stage.getAttribute('data-view')
  await touch.page.getByRole('button',{name:'More tools',exact:true}).click()
  await touch.page.getByRole('button',{name:'Pan',exact:true}).click()
  await press('pointerdown','touch',4,280,200)
  await press('pointermove','touch',4,310,225)
  await press('pointerup','touch',4,310,225)
  const v1=await stage.getAttribute('data-view');assert.notEqual(v0,v1)
  await press('pointerdown','touch',4,250,190)
  await press('pointerdown','touch',5,350,190)
  await press('pointermove','touch',5,420,190)
  await press('pointerup','touch',5,420,190)
  await press('pointerup','touch',4,250,190)
  const v2=await stage.getAttribute('data-view');assert.ok(Number(v2.split(',')[2])>Number(v1.split(',')[2]))
  await touch.page.keyboard.press('Control+z');assert.equal((await stored(touch.page,'roomform-drafts-v2'))[0].entities.length,0)
  await touch.page.keyboard.press('Control+Shift+z');assert.equal((await stored(touch.page,'roomform-drafts-v2'))[0].entities[0].id,drawing.entities[0].id)
  await touch.context.close()
  console.log('Simulated Pencil, palm rejection, touch pan, pinch and keyboard history passed')

  for(const [width,height] of dimensions){
    const mobile=width<=1194
    const {page,context}=await isolated(browser,width,height,draft,mobile)
    await enterDraft(page)
    await page.getByRole('button',{name:'More tools',exact:true}).click()
    assert.equal(await page.getByRole('button',{name:'Constraint',exact:true}).isVisible(),true)
    await page.getByRole('button',{name:'More tools',exact:true}).click()
    await page.getByRole('button',{name:'Generate 3D',exact:true}).click()
    assert.equal(await page.getByRole('button',{name:'Generate new room'}).isEnabled(),true)
    await close(page)
    if(width===834)await snap(page,'15-ipad-portrait')
    if(width===390)await snap(page,'17-iphone')
    if(width===1194){
      await page.locator('[data-dim]').filter({hasText:'600 cm'}).first().click()
      const k=page.getByRole('dialog')
      await k.getByRole('button',{name:'6',exact:true}).click()
      await k.getByRole('button',{name:'0',exact:true}).click()
      await k.getByRole('button',{name:'5',exact:true}).click()
      assert.equal((await k.locator('.rf-kp-value').innerText()).replace(/\s/g,''),'605cm')
      await snap(page,'16-ipad-keypad')
      await k.getByRole('button',{name:'Apply',exact:true}).click()
      assert.equal((await stored(page,'roomform-drafts-v2'))[0].entities[0].me[0].mm,6050)
    }
    const over=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1)
    assert.equal(over,false)
    console.log('Chromium viewport passed '+width+' × '+height)
    await context.close()
  }
} finally { await browser.close() }
const alt=process.env.ROOMFORM_WEBKIT_EXECUTABLE
const apple=await webkit.launch(alt?{executablePath:alt}:{})
try {
  for(const [w,h] of dimensions){
    const {context,page}=await isolated(apple,w,h,draft,true)
    await enterDraft(page);await draftMode(page,'hidden')
    assert.equal(await page.locator('[data-dim]').count(),0)
    await page.getByRole('button',{name:'More tools',exact:true}).click()
    assert.equal(await page.getByRole('button',{name:'Constraint',exact:true}).isVisible(),true)
    const edit=page.getByRole('button',{name:'Text',exact:true})
    await edit.click();await at(page,320,180)
    const dialog=page.getByRole('dialog')
    await dialog.locator('textarea').fill('النافذة\nWindow')
    await dialog.getByRole('button',{name:'Save annotation'}).click()
    assert.ok((await stored(page,'roomform-drafts-v2'))[0].entities.some(e=>e.kind==='text'&&e.text==='النافذة\nWindow'))
    await page.getByRole('button',{name:'Undo',exact:true}).click()
    assert.ok(!(await stored(page,'roomform-drafts-v2'))[0].entities.some(e=>e.text==='النافذة\nWindow'))
    await context.close()
    console.log('WebKit viewport passed '+w+' × '+h)
  }
} finally { await apple.close() }
assert.deepEqual(errors,[])
console.log('Browser functional and visual capture checks passed')
