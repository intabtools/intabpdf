import { readFile } from 'node:fs/promises'
import {test,expect,type Page} from '@playwright/test'
import {PDFDocument,PDFName,PDFString,degrees} from 'pdf-lib'

async function start(page:Page){
  const d=await PDFDocument.create()
  d.addPage()
  const p=d.addPage([460,620])
  p.setCropBox(25.5,18.25,400.5,536.5)
  p.setRotation(degrees(90))
  p.drawText('Preserve this text')
  await page.goto('/editor')
  await page.locator('.ed input[type=file]').setInputFiles({name:'fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from(await d.save())})
  await page.getByLabel('Page',{exact:true}).selectOption('1')
  await page.getByRole('button',{name:'Add rectangle'}).first().click()
}
async function download(page:Page,plain=false){
  const event=page.waitForEvent('download')
  await page.getByRole('button',{name:plain?'Export plain PDF':'Save PDF'}).click()
  return {name:'edited.pdf',mimeType:'application/pdf',buffer:await readFile(await (await event).path())}
}
test('reopens saved rectangles, plain copy and final deletion in clean contexts',async({browser,page})=>{
  await start(page)
  await page.getByRole('button',{name:'Add rectangle'}).first().click()
  await page.getByLabel('X (pt)').fill('140')
  await page.getByText('Apply').click()
  await page.locator('.ed-paper svg').press('ArrowRight')
  await expect(page.getByLabel('X (pt)')).toHaveValue('141')
  await page.getByLabel('Undo').click()
  await expect(page.getByLabel('X (pt)')).toHaveValue('140')
  await page.getByLabel('Redo').click()
  let path=await download(page)
  await page.close()
  for(const count of [2,1,0]){
    const p=await browser.newPage()
    await p.goto('/editor')
    await p.locator('.ed input[type=file]').setInputFiles(path)
    await expect(p.locator('.ed-layer-item[aria-pressed]')).toHaveCount(count)
    await expect(p.getByLabel('Page',{exact:true})).toHaveValue(count?'1':'0')
    if(count){
      if(count===2){
        await p.getByText('Rectangle 2').click()
        await expect(p.getByLabel('X (pt)')).toHaveValue('141')
        const copy=await browser.newPage()
        await copy.goto('/editor')
        await copy.locator('.ed input[type=file]').setInputFiles(await download(p,true))
        await expect(copy.getByRole('button',{name:'Add rectangle'}).first()).toBeEnabled()
        await expect(copy.locator('.ed-layer-item[aria-pressed]')).toHaveCount(0)
        await copy.close()
      }
      await p.getByLabel('Delete rectangle').click()
      path=await download(p)
    }
    await p.close()
  }
})
test('cancel drag, undo and protect unsaved changes',async({page})=>{
  await start(page)
  const r=page.locator('.ed-paper svg > rect').first()
  const box=(await r.boundingBox())!
  await page.mouse.move(box.x+5,box.y+5)
  await page.mouse.down()
  await page.mouse.move(box.x+60,box.y+40)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.getByLabel('X (pt)')).toHaveValue('16')
  await page.mouse.move(box.x+5,box.y+5)
  await page.mouse.down()
  await page.mouse.move(box.x+60,box.y+40)
  await page.mouse.up()
  await expect(page.getByLabel('X (pt)')).not.toHaveValue('16')
  await page.getByLabel('Undo').click()
  await expect(page.getByLabel('X (pt)')).toHaveValue('16')
  page.once('dialog',d=>d.dismiss())
  await page.getByText('Close',{exact:true}).click()
  await expect(page.getByLabel('X (pt)')).toHaveValue('16')
})

test('a second touch cancels a drag and a new single touch commits',async({browser})=>{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:3})
 try{
  await start(page)
  const cdp=await page.context().newCDPSession(page)
  const box=(await page.locator('.ed-paper svg>rect').first().boundingBox())!
  const x=box.x+5,y=box.y+5
  const touch=(type:'touchStart'|'touchMove'|'touchEnd'|'touchCancel',touchPoints:{x:number;y:number}[])=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints})
  const rect=page.locator('.ed-paper svg>rect').first()
  await touch('touchStart',[{x,y}])
  await touch('touchMove',[{x:x+40,y}])
  await expect(rect).not.toHaveAttribute('x','16')
  await touch('touchStart',[{x:x+40,y},{x:x+90,y:y+50}])
  await expect(rect).toHaveAttribute('x','16')
  await touch('touchEnd',[])
  await expect(rect).toHaveAttribute('x','16')
  await expect(page.getByLabel('Redo')).toBeDisabled()
  await touch('touchStart',[{x,y}])
  await touch('touchMove',[{x:x+35,y}])
  await touch('touchMove',[{x:x+45,y}])
  await touch('touchEnd',[])
  await expect(rect).not.toHaveAttribute('x','16')
  const committed=(await rect.getAttribute('x'))!
  await page.getByLabel('Undo').click()
  await expect(rect).toHaveAttribute('x','16')
  await touch('touchStart',[{x,y}])
  await touch('touchMove',[{x:x+30,y:y+30}])
  await expect(rect).not.toHaveAttribute('x','16')
  await touch('touchCancel',[])
  await expect(rect).toHaveAttribute('x','16')
  await page.getByLabel('Redo').click()
  await expect(rect).toHaveAttribute('x',committed)
  await page.getByLabel('Undo').click()
  await touch('touchStart',[{x,y}])
  await touch('touchMove',[{x:x+40,y:y+20}])
  await touch('touchStart',[{x:x+40,y:y+20},{x:x+120,y:y+50}])
  for(let i=1;i<=6;i++)await touch('touchMove',[{x:x+40-i*7,y:y+20},{x:x+120+i*7,y:y+50}])
  await touch('touchEnd',[])
  await expect.poll(()=>page.evaluate(()=>window.visualViewport!.scale)).toBeGreaterThan(1)
  await expect(rect).toHaveAttribute('x','16')
  await expect(page.getByLabel('Redo')).toBeEnabled()
 }finally{await page.close()}
})

test('blank touch scrolls the zoomed page without moving a rectangle',async({browser})=>{
 const page=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
 try{
  await start(page)
  await page.getByLabel('Zoom',{exact:true}).selectOption('2')
  await expect(page.getByRole('button',{name:'Add rectangle'}).first()).toBeEnabled()
  const viewport=page.locator('.ed-viewport')
  const box=(await viewport.boundingBox())!
  const cdp=await page.context().newCDPSession(page)
  const swipe=(offset:number)=>cdp.send('Input.dispatchTouchEvent',{
   type:offset?'touchMove':'touchStart',touchPoints:[{x:box.x+220,y:box.y+270-offset}],
  })
  await swipe(0)
  for(let i=1;i<=8;i++)await swipe(i*18)
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
  await expect.poll(()=>viewport.evaluate(el=>el.scrollTop)).toBeGreaterThan(30)
  await expect(page.locator('.ed-paper svg>rect')).toHaveAttribute('y','16')
  await page.getByLabel('Undo').click()
  await expect(page.locator('.ed-paper svg>rect')).toHaveCount(0)
 }finally{await page.close()}
})

test('tap without drag keeps history clean, and file-read failures name the file and retry',async({page})=>{
 const d=await PDFDocument.create()
 d.addPage([300,400])
 const bytes=Buffer.from(await d.save())

 // F3: failed native File.arrayBuffer surfaces filename-specific dialog with retry
 await page.goto('/editor')
 await page.evaluate(()=>{
  const w=window as Window & {__restoreRead?:()=>void}
  const real=File.prototype.arrayBuffer
  w.__restoreRead=()=>{File.prototype.arrayBuffer=real}
  File.prototype.arrayBuffer=()=>Promise.reject(new Error('Simulated I/O failure'))
 })
 await page.locator('.ed input[type=file]').setInputFiles({name:'unreadable-sample.pdf',mimeType:'application/pdf',buffer:bytes})
 await expect(page.getByRole('heading',{name:'Could not add files'})).toBeVisible()
 await expect(page.getByText('unreadable-sample.pdf')).toBeVisible()
 await page.evaluate(()=>{(window as Window & {__restoreRead?:()=>void}).__restoreRead?.()})
 await page.getByRole('button',{name:'Try again'}).click()
 await expect(page.getByRole('button',{name:'Add rectangle'}).first()).toBeEnabled()

 // F4: tap on rectangle without movement does not push undo or mark dirty
 await page.getByRole('button',{name:'Add rectangle'}).first().click()
 const event=page.waitForEvent('download')
 await page.getByRole('button',{name:'Save PDF'}).click()
 const saved=await readFile(await (await event).path())
 page.once('dialog',dlg=>dlg.accept())
 await page.getByRole('button',{name:'Close'}).click()
 await page.locator('.ed input[type=file]').setInputFiles({name:'saved.pdf',mimeType:'application/pdf',buffer:saved})
 await expect(page.getByLabel('Undo')).toBeDisabled()
 const rect=page.locator('.ed-paper svg>rect').first()
 const box=(await rect.boundingBox())!
 await page.mouse.click(box.x+8,box.y+8)
 await expect(page.getByLabel('Undo')).toBeDisabled()
 let prompted=false
 page.once('dialog',dlg=>{prompted=true;void dlg.dismiss()})
 await page.getByRole('button',{name:'Close'}).click()
 expect(prompted).toBe(false)
 await expect(page.getByText('Choose PDF')).toBeVisible()

 // F5: page with existing /LastModified warns upfront and disables Save PDF before editing
 const lmDoc=await PDFDocument.create()
 lmDoc.addPage([300,400]).node.set(PDFName.of('LastModified'),PDFString.fromDate(new Date()))
 await page.locator('.ed input[type=file]').setInputFiles({name:'foreign-lm.pdf',mimeType:'application/pdf',buffer:Buffer.from(await lmDoc.save())})
 await expect(page.getByText(/existing modification metadata/i)).toBeVisible()
 await expect(page.getByRole('button',{name:'Save PDF'})).toBeDisabled()
})

test('Phase 2A workspace: panels, thumbnails, pan mode and mobile sheets',async({browser,page})=>{
 await start(page)
 // Desktop: collapse left & right panels, switch to Pan mode and back to Select
 await expect(page.getByRole('list',{name:'Page thumbnails'})).toBeVisible()
 await page.getByRole('button',{name:'Toggle pages panel'}).click()
 await expect(page.getByRole('list',{name:'Page thumbnails'})).toHaveCount(0)
 await page.getByRole('button',{name:'Toggle properties panel'}).click()
 await expect(page.getByRole('region',{name:'Object properties'})).toHaveCount(0)
 await page.getByRole('button',{name:'Toggle properties panel'}).click()
 await expect(page.getByRole('region',{name:'Object properties'})).toBeVisible()
 await page.getByRole('button',{name:'Pan',exact:true}).click()
 await expect(page.getByRole('button',{name:'Pan',exact:true})).toHaveAttribute('aria-pressed','true')
 await page.getByRole('button',{name:'Select',exact:true}).click()

 // Mobile: bottom bar, Properties sheet, Layers sheet, and Pages drawer with Escape close
 const mob=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
 try{
  await start(mob)
  await mob.getByRole('button',{name:'Properties'}).click()
  await expect(mob.getByLabel('X (pt)')).toBeVisible()
  await mob.keyboard.press('Escape')
  await expect(mob.getByLabel('X (pt)')).toHaveCount(0)
  await mob.getByRole('button',{name:'Layers'}).click()
  await expect(mob.getByText('Original PDF page')).toBeVisible()
  await mob.getByRole('button',{name:'Done'}).click()
  await mob.getByRole('button',{name:'Page thumbnails'}).click()
  await expect(mob.getByRole('list',{name:'Page thumbnails'})).toBeVisible()
  await mob.getByRole('button',{name:'Close pages'}).click()
 }finally{await mob.close()}
})

test('Phase 2A refinements: contextual hints, filename access, sheet visibility and lock wording',async({browser,page})=>{
 await start(page)
 // 1. Pages toggle sits on the left next to the pages panel, before Select
 const pagesBtn=(await page.getByRole('button',{name:'Toggle pages panel'}).boundingBox())!
 const selectBtn=(await page.getByRole('button',{name:'Select',exact:true}).boundingBox())!
 expect(pagesBtn.x).toBeLessThan(selectBtn.x)
 // 2. Desktop shows keyboard-arrow hint; 6. Lock note & titles explain single-page limit
 await expect(page.getByText('Drag on canvas or use arrow keys (Shift for 10 pt).')).toBeVisible()
 await expect(page.getByText('Editing is limited to one page at a time.')).toBeVisible()
 await expect(page.getByLabel('Page',{exact:true})).toHaveAttribute('title',/Only one page can be edited per session/)

 // Mobile: touch-only hint, full filename popover, bottom-edge + 200% zoom sheet visibility, landscape + keyboard
 const mob=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
 try{
  const d=await PDFDocument.create()
  d.addPage([460,620])
  await mob.goto('/editor')
  await mob.locator('.ed input[type=file]').setInputFiles({name:'very-long-quarterly-financial-statement-2026-final.pdf',mimeType:'application/pdf',buffer:Buffer.from(await d.save())})
  await mob.getByRole('button',{name:'Add rectangle'}).first().click()
  // 3. Full filename accessible via title button popover
  await mob.getByRole('button',{name:/Document filename:/}).click()
  await expect(mob.locator('.ed-filename-popover')).toContainText('very-long-quarterly-financial-statement-2026-final.pdf')
  await mob.keyboard.press('Escape')

  // 4. Move rectangle near bottom-right at 200% zoom, then open Properties sheet and verify not obscured
  await mob.getByLabel('Zoom',{exact:true}).selectOption('2')
  await mob.getByRole('button',{name:'Properties'}).click()
  await expect(mob.getByText('Drag on canvas to move.')).toBeVisible()
  await expect(mob.getByText('arrow keys')).toHaveCount(0)
  await mob.getByLabel('X (pt)').fill('380')
  await mob.getByLabel('Y (pt)').fill('560')
  await mob.getByRole('button',{name:'Apply'}).click()
  await mob.getByRole('button',{name:'Done'}).click()
  await mob.getByRole('button',{name:'Properties'}).click()
  await mob.waitForTimeout(200)
  const rectBox=(await mob.locator('[data-selected-object="true"]').boundingBox())!
  const sheetBox=(await mob.locator('.ed-sheet').boundingBox())!
  expect(rectBox.y+rectBox.height).toBeLessThanOrEqual(sheetBox.y)

  // 5. Landscape orientation keeps Properties sheet inputs and Apply button visible & clickable
  await mob.setViewportSize({width:844,height:390})
  await mob.getByLabel('X (pt)').focus()
  await expect(mob.getByLabel('X (pt)')).toBeInViewport()
  await expect(mob.getByRole('button',{name:'Apply'})).toBeInViewport()
 }finally{await mob.close()}
})
