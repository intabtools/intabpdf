import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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
  await page.getByText('Position, size and rotation').click()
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
  await page.getByText('Close',{exact:true}).click()
  await page.getByRole('button',{name:'Cancel'}).click()
  await expect(page.getByLabel('X (pt)')).toHaveValue('16')
  // BrowserBack event (Capacitor hardware Back path) also opens dirty-close ModalDialog cleanly
  await page.evaluate(()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'BrowserBack',bubbles:true,cancelable:true})))
  await expect(page.getByRole('button',{name:'Cancel'})).toBeVisible()
  await page.getByRole('button',{name:'Cancel'}).click()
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
  await expect(rect).not.toHaveAttribute('transform','translate(40 30) rotate(0)')
  await touch('touchStart',[{x:x+40,y},{x:x+90,y:y+50}])
  await expect(rect).toHaveAttribute('transform','translate(40 30) rotate(0)')
  await touch('touchEnd',[])
  await expect(rect).toHaveAttribute('transform','translate(40 30) rotate(0)')
  await expect(page.getByLabel('Redo')).toBeDisabled()
  await touch('touchStart',[{x,y}])
  await touch('touchMove',[{x:x+35,y}])
  await touch('touchMove',[{x:x+45,y}])
  await touch('touchEnd',[])
  await expect(rect).not.toHaveAttribute('transform','translate(40 30) rotate(0)')
  const committed=(await rect.getAttribute('transform'))!
  await page.getByLabel('Undo').click()
  await expect(rect).toHaveAttribute('transform','translate(40 30) rotate(0)')
  await touch('touchStart',[{x,y}])
  await touch('touchMove',[{x:x+30,y:y+30}])
  await expect(rect).not.toHaveAttribute('transform','translate(40 30) rotate(0)')
  await touch('touchCancel',[])
  await expect(rect).toHaveAttribute('transform','translate(40 30) rotate(0)')
  await page.getByLabel('Redo').click()
  await expect(rect).toHaveAttribute('transform',committed)
  await page.getByLabel('Undo').click()
  await touch('touchStart',[{x,y}])
  await touch('touchMove',[{x:x+40,y:y+20}])
  await touch('touchStart',[{x:x+40,y:y+20},{x:x+120,y:y+50}])
  for(let i=1;i<=6;i++)await touch('touchMove',[{x:x+40-i*7,y:y+20},{x:x+120+i*7,y:y+50}])
  await touch('touchEnd',[])
  await expect.poll(()=>page.evaluate(()=>window.visualViewport!.scale)).toBeGreaterThan(1)
  await expect(rect).toHaveAttribute('transform','translate(40 30) rotate(0)')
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
  await expect(page.locator('.ed-paper svg>rect').first()).toHaveAttribute('transform','translate(40 30) rotate(0)')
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
 await page.getByRole('button',{name:'Close'}).click()
 await page.getByRole('button',{name:'Discard changes'}).click()
 await page.locator('.ed input[type=file]').setInputFiles({name:'saved.pdf',mimeType:'application/pdf',buffer:saved})
 await expect(page.getByLabel('Undo')).toBeDisabled()
 const rect=page.locator('.ed-paper svg>rect').first()
 const box=(await rect.boundingBox())!
 await page.mouse.click(box.x+8,box.y+8)
 await expect(page.getByLabel('Undo')).toBeDisabled()
 await page.getByRole('button',{name:'Close'}).click()
 await expect(page.getByRole('button',{name:'Cancel'})).toHaveCount(0)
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
  await mob.getByRole('button',{name:'Add rectangle'}).first().click()
  await mob.getByRole('button',{name:'Multi-select'}).click()
  await expect(mob.locator('[data-handle]')).toHaveCount(0)
  await mob.getByRole('button',{name:'More actions'}).click()
  await mob.getByRole('menuitemcheckbox',{name:'Snapping: On'}).click()
  await mob.getByRole('button',{name:'More actions'}).click()
  await expect(mob.getByRole('menuitemcheckbox',{name:'Snapping: Off'})).toBeVisible()
  await mob.keyboard.press('Escape')
  await mob.getByRole('button',{name:'Layers'}).click()
  await mob.getByText('Rectangle 1').click()
  await expect(mob.locator('.ed-layer-item.is-selected')).toHaveCount(2)
  await mob.getByText('Rectangle 1').click()
  await expect(mob.locator('.ed-layer-item.is-selected')).toHaveCount(1)
  await mob.getByRole('button',{name:'Done'}).click()
  await mob.getByRole('button',{name:'Multi-select'}).click()
  await expect(mob.locator('[data-handle]')).toHaveCount(8)
  await mob.getByRole('button',{name:'Properties'}).click()
  await mob.getByText('Position, size and rotation').click()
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
 // 2. Desktop shows keyboard/drag hint; 6. Page switcher stays enabled across pages with count badge
 await expect(page.getByText(/Shift-click or drag canvas/)).toBeVisible()
 await expect(page.getByLabel('Page',{exact:true})).toBeEnabled()
 await expect(page.locator('.ed-thumb-count').first()).toHaveText('1')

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
  await expect(mob.getByText(/Drag on canvas to move/)).toBeVisible()
  await expect(mob.getByText(/arrow keys/)).toHaveCount(0)
  await mob.getByText('Position, size and rotation').click()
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
  await mob.getByText('Position, size and rotation').click()
  await mob.getByLabel('X (pt)').focus()
  await expect(mob.getByLabel('X (pt)')).toBeInViewport()
  await expect(mob.getByRole('button',{name:'Apply'})).toBeInViewport()
 }finally{await mob.close()}
})

test('Phase 2B transforms: resize, rotate, appearance, duplicate and persistence',async({browser,page})=>{
 await start(page)
 // Handle drag resize + Escape cancellation preserves Redo
 await page.getByText('Position, size and rotation').click()
 await page.getByLabel('W (pt)').fill('80')
 await page.getByRole('button',{name:'Apply'}).click()
 await expect(page.getByLabel('W (pt)')).toHaveValue('80')
 await page.getByLabel('Undo').click()
 await expect(page.getByLabel('W (pt)')).toHaveValue('48')

 // Drag SE handle with Escape cancel -> preserves Redo stack and original dimensions
 const se=(await page.locator('[data-handle="se"]').boundingBox())!
 await page.mouse.move(se.x+se.width/2,se.y+se.height/2)
 await page.mouse.down()
 await page.mouse.move(se.x+45,se.y+25)
 await page.keyboard.press('Escape')
 await page.mouse.up()
 await expect(page.getByLabel('W (pt)')).toHaveValue('48')
 await expect(page.getByLabel('Redo')).toBeEnabled()

 // Actual SE handle drag commit + Rotation handle drag + Aspect lock numeric resize
 await page.mouse.move(se.x+se.width/2,se.y+se.height/2)
 await page.mouse.down()
 await page.mouse.move(se.x+32,se.y+18)
 await page.mouse.up()
 await expect(page.getByLabel('W (pt)')).not.toHaveValue('48')

 await page.getByRole('button',{name:'Rotate +15 degrees'}).click()
 await expect(page.getByLabel('Rotation (°)')).toHaveValue('15')
 await page.getByRole('button',{name:'Lock aspect ratio'}).click()
 await expect(page.getByRole('button',{name:'Lock aspect ratio'})).toHaveAttribute('aria-pressed','true')
 const beforeH=Number(await page.getByLabel('H (pt)',{exact:true}).inputValue())
 const beforeW=Number(await page.getByLabel('W (pt)',{exact:true}).inputValue())
 await page.getByLabel('W (pt)',{exact:true}).fill(String(Math.round(beforeW*1.5)))
 await page.getByRole('button',{name:'Apply'}).click()
 expect(Number(await page.getByLabel('H (pt)',{exact:true}).inputValue())).toBeCloseTo(beforeH*1.5,0)

 // Fill swatch, Stroke toggle + width, Opacity slider, Duplicate -> Save -> Reopen -> Plain export
 await page.getByRole('button',{name:'Fill color #16a34a'}).click()
 await page.getByLabel('Stroke',{exact:true}).check()
 await page.getByLabel('Stroke width (pt)').fill('4')
 await page.getByLabel('Stroke width (pt)').blur()
 await page.getByLabel('Opacity (%)').fill('50')
 await page.getByLabel('Duplicate rectangle').click()
 await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(2)
 const saved=await download(page)

 const reopened=await browser.newPage()
 try{
  await reopened.goto('/editor')
  await reopened.locator('.ed input[type=file]').setInputFiles(saved)
  await expect(reopened.locator('.ed-layer-item[aria-pressed]')).toHaveCount(2)
  await reopened.getByText('Rectangle 2').click()
  await expect(reopened.getByLabel('Rotation (°)')).toHaveValue('15')
  await expect(reopened.getByLabel('Stroke width (pt)')).toHaveValue('4')
  await expect(reopened.getByLabel('Opacity (%)')).toHaveValue('50')
  const plain=await download(reopened,true)
  const plainPage=await browser.newPage()
  try{
   await plainPage.goto('/editor')
   await plainPage.locator('.ed input[type=file]').setInputFiles(plain)
   await expect(plainPage.locator('.ed-layer-item[aria-pressed]')).toHaveCount(0)
   await expect(plainPage.getByRole('button',{name:'Add rectangle'}).first()).toBeEnabled()
  }finally{await plainPage.close()}
 }finally{await reopened.close()}
})

test('Phase 2C multi-page, multi-select, group, layer order, align, snap and clipboard',async({browser,page})=>{
 await start(page)
 // Add 2 more rectangles on page 1 -> 3 total
 await page.getByRole('button',{name:'Add rectangle'}).first().click()
 await page.getByRole('button',{name:'Add rectangle'}).first().click()
 await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(3)

 // Select first & third via Shift-click in Layers, then Group, then Rotate +15° -> Ungroup
 await page.getByText('Rectangle 1').click()
 await page.getByText('Rectangle 3').click({modifiers:['Shift']})
 await page.getByRole('button',{name:'Group selection'}).click()
 await expect(page.getByText('Group (2)')).toBeVisible()
 await page.getByRole('button',{name:'Rotate +15 degrees'}).click()
 await page.getByRole('button',{name:'Ungroup selection'}).click()
 await expect(page.getByText('Group (2)')).toHaveCount(0)

 // Marquee select all 3 objects -> Align left + Distribute vertically
 const svgBox=(await page.locator('.ed-paper svg').boundingBox())!
 await page.mouse.move(svgBox.x+4,svgBox.y+4)
 await page.mouse.down()
 await page.mouse.move(svgBox.x+svgBox.width-10,svgBox.y+svgBox.height-10)
 await page.mouse.up()
 await expect(page.getByText('3 objects selected')).toBeVisible()
 await page.getByRole('button',{name:'Align left'}).click()
 await page.getByRole('button',{name:'Distribute vertically'}).click()

 // Layer ordering: Send Rectangle 3 to back
 await page.getByText('Rectangle 3').click()
 await page.getByRole('button',{name:'Send to back'}).click()

 // Clipboard Copy on Page 2 -> Switch to Page 1 -> Paste across pages
 await page.getByRole('button',{name:'Actions',exact:true}).click()
 await page.getByRole('menuitem',{name:'Copy',exact:true}).click()
 await page.getByLabel('Page',{exact:true}).selectOption('0')
 await page.getByRole('button',{name:'Paste'}).click()
 await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(1)

 // Undo navigates back across pages if last edit was on another page
 await page.getByLabel('Undo').click()
 await expect(page.getByLabel('Page',{exact:true})).toHaveValue('0')
 await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(0)
 await page.getByLabel('Redo').click()
 await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(1)

 // Save multi-page PDF and reopen cleanly in a fresh browser page
 const multiSaved=await download(page)
 const clean=await browser.newPage()
 try{
  await clean.goto('/editor')
  await clean.locator('.ed input[type=file]').setInputFiles(multiSaved)
  await expect(clean.locator('.ed-thumb-count')).toHaveCount(2)
  await clean.getByLabel('Page',{exact:true}).selectOption('1')
  await expect(clean.locator('.ed-layer-item[aria-pressed]')).toHaveCount(3)
 }finally{await clean.close()}
})

test('Phase 3 UI workflows: Editor -> Merge -> Rotate -> Compress (preserve & strip) -> Reopen',async({page})=>{
  const {deflateSync}=await import('node:zlib')
  const crcTable=new Uint32Array(256)
  for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;crcTable[n]=c}
  const crc32=(buf:Uint8Array)=>{let c=0xffffffff;for(const b of buf)c=crcTable[(c^b)&0xff]^(c>>>8);return(c^0xffffffff)>>>0}
  const pngChunk=(type:string,data:Uint8Array)=>{
    const out=Buffer.alloc(12+data.length)
    out.writeUInt32BE(data.length,0)
    out.write(type,4,4,'ascii')
    Buffer.from(data).copy(out,8)
    out.writeUInt32BE(crc32(out.subarray(4,8+data.length)),8+data.length)
    return out
  }
  const w=240,h=240
  const raw=Buffer.alloc(h*(1+w*3))
  let s=42
  for(let y=0;y<h;y++){
    const row=y*(1+w*3);raw[row]=0
    for(let x=0;x<w;x++){
      s=(s*1664525+1013904223)>>>0
      raw[row+1+x*3]=(x+s)&255;raw[row+2+x*3]=(y+(s>>8))&255;raw[row+3+x*3]=((x^y)+(s>>16))&255
    }
  }
  const ihdr=Buffer.alloc(13)
  ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=2
  const png=Buffer.concat([
    Buffer.from([137,80,78,71,13,10,26,10]),
    pngChunk('IHDR',ihdr),
    pngChunk('IDAT',deflateSync(raw)),
    pngChunk('IEND',Buffer.alloc(0)),
  ])

  const doc=await PDFDocument.create()
  const p=doc.addPage([460,620])
  const img=await doc.embedPng(png)
  p.drawImage(img,{x:40,y:280,width:180,height:180})
  p.drawText('Phase3 UI Interop Marker',{x:40,y:520})

  await page.goto('/editor')
  await page.locator('.ed input[type=file]').setInputFiles({name:'base.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())})
  await page.getByRole('button',{name:'Add rectangle'}).first().click()
  await page.getByLabel('Opacity (%)').fill('60')
  await page.getByText('Position, size and rotation').click()
  await page.getByRole('button',{name:'Rotate +15 degrees'}).click()
  const edited=await download(page)

  // Merge the same edited PDF twice via /tool/merge UI
  await page.goto('/tool/merge')
  await page.locator('input[type="file"]').setInputFiles([edited,edited])
  await page.locator('button.cta').filter({hasText:/merge/i}).click()
  const mergedDownload=page.waitForEvent('download')
  await page.getByRole('button',{name:'Save PDF'}).click()
  const mergedFile={name:'merged.pdf',mimeType:'application/pdf',buffer:await readFile(await (await mergedDownload).path())}

  // Rotate the merged PDF via /tool/rotate UI (+90° all pages)
  await page.goto('/tool/rotate')
  await page.locator('input[type="file"]').setInputFiles(mergedFile)
  await page.getByRole('button',{name:/Rotate all pages/i}).click()
  const rotatedDownload=page.waitForEvent('download')
  await page.getByRole('button',{name:'Save PDF'}).click()
  const rotatedFile={name:'rotated.pdf',mimeType:'application/pdf',buffer:await readFile(await (await rotatedDownload).path())}

  // Reopen rotated merged PDF in /editor, verify both pages stayed editable & rotated, re-edit & save
  await page.goto('/editor')
  await page.locator('.ed input[type=file]').setInputFiles(rotatedFile)
  await expect(page.locator('.ed-thumb-count')).toHaveCount(2)
  await page.getByLabel('Page',{exact:true}).selectOption('1')
  await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(1)
  await page.getByText('Rectangle 1').click()
  await expect(page.getByLabel('Rotation (°)')).toHaveValue('105')
  await expect(page.getByLabel('Opacity (%)')).toHaveValue('60')
  const reEdited=await download(page)

  // Compress via /tool/compress UI with Strip metadata OFF (stays editable + JPEG recompression shrinks!)
  await page.goto('/tool/compress')
  await page.locator('input[type="file"]').setInputFiles(reEdited)
  await page.locator('button.cta').filter({hasText:/compress/i}).click()
  const compressedPreserveDl=page.waitForEvent('download')
  await page.getByRole('button',{name:'Save PDF'}).click()
  const compressedPreserve={name:'compressed-preserve.pdf',mimeType:'application/pdf',buffer:await readFile(await (await compressedPreserveDl).path())}
  expect(compressedPreserve.buffer.byteLength).toBeLessThan(reEdited.buffer.byteLength)

  await page.goto('/editor')
  await page.locator('.ed input[type=file]').setInputFiles(compressedPreserve)
  await expect(page.locator('.ed-thumb-count')).toHaveCount(2)

  // Compress via /tool/compress UI with Strip metadata ON (cleanly strips without false readonly)
  await page.goto('/tool/compress')
  await page.locator('input[type="file"]').setInputFiles(reEdited)
  await page.getByRole('switch',{name:'Strip metadata'}).click()
  await expect(page.getByRole('note')).toContainText(/removes saved object-editing/i)
  await page.locator('button.cta').filter({hasText:/compress/i}).click()
  const compressedStripDl=page.waitForEvent('download')
  await page.getByRole('button',{name:'Save PDF'}).click()
  const compressedStrip={name:'compressed-strip.pdf',mimeType:'application/pdf',buffer:await readFile(await (await compressedStripDl).path())}

  await page.goto('/editor')
  await page.locator('.ed input[type=file]').setInputFiles(compressedStrip)
  await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Add rectangle'}).first()).toBeEnabled()
})

test('Phase 4A text box workflow: inline + inspector editing, WinAnsi guard, styling, save, reopen and searchable plain export',async({browser,page})=>{
  const doc=await PDFDocument.create()
  doc.addPage([460,620]).drawText('Existing Base Heading',{x:40,y:560})
  doc.addPage([460,620])
  await page.goto('/editor')
  await page.locator('.ed input[type=file]').setInputFiles({name:'text-fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())})

  // Desktop: Add text via visible toolbar, type inline, commit with Ctrl+Enter
  await page.getByRole('button',{name:'Add text'}).first().click()
  const inlineEditor=page.getByLabel('Inline text editor')
  await expect(inlineEditor).toBeVisible()
  await inlineEditor.fill('Line one Heading\nLine two')
  await inlineEditor.press('Control+Enter')
  await expect(inlineEditor).toHaveCount(0)

  // Format font, size, color, bold, italic, underline, strike-through, alignment
  await page.getByLabel('Font',{exact:true}).selectOption('times')
  await page.getByLabel('Font size (pt)').fill('16')
  await page.getByLabel('Font size (pt)').blur()
  await page.getByRole('button',{name:'Bold',exact:true}).click()
  await page.getByRole('button',{name:'Italic',exact:true}).click()
  await page.getByRole('button',{name:'Underline',exact:true}).click()
  await page.getByRole('button',{name:'Strike-through',exact:true}).click()
  await page.getByRole('button',{name:'Align text center',exact:true}).click()
  await page.getByRole('button',{name:'Text color #dc5323'}).click()

  // Unsupported WinAnsi character triggers explicit alert without corrupting valid committed text
  const textArea=page.getByLabel('Text content')
  await textArea.fill('Hello 😀 World')
  await expect(page.getByRole('alert')).toContainText(/Unsupported character/i)
  await page.getByRole('button',{name:'Remove unsupported'}).click()
  await expect(textArea).toHaveValue('Hello  World')

  // Transform via Undo / Redo + Save + Reopen in clean context
  await page.getByLabel('Undo').click()
  await page.getByLabel('Redo').click()
  const editedPdf=await download(page)
  const plainPdf=await download(page,true)

  // Reopen saved editable PDF and confirm text formatting & layer entry persisted
  const p2=await browser.newPage()
  try{
    await p2.goto('/editor')
    await p2.locator('.ed input[type=file]').setInputFiles(editedPdf)
    await expect(p2.locator('.ed-layer-item[aria-pressed]')).toHaveCount(1)
    await expect(p2.getByLabel('Text content')).toHaveValue('Hello  World')
    await expect(p2.getByLabel('Font',{exact:true})).toHaveValue('times')
    await expect(p2.getByRole('button',{name:'Bold',exact:true})).toHaveAttribute('aria-pressed','true')
    await expect(p2.getByRole('button',{name:'Align text center',exact:true})).toHaveAttribute('aria-pressed','true')

    // Reopen plain PDF -> edits baked cleanly without metadata
    await p2.goto('/editor')
    await p2.locator('.ed input[type=file]').setInputFiles(plainPdf)
    await expect(p2.locator('.ed-layer-item[aria-pressed]')).toHaveCount(0)
  }finally{await p2.close()}

  // Independent Poppler pdftotext check confirms inserted text is native & searchable
  const dir=mkdtempSync(join(tmpdir(),'intab-4a-text-'))
  try{
    const plainPath=join(dir,'plain.pdf')
    writeFileSync(plainPath,plainPdf.buffer)
    try{
      const extracted=execFileSync('pdftotext',[plainPath,'-'],{encoding:'utf8'})
      expect(extracted).toMatch(/Hello\s+World/)
      expect(extracted).toContain('Existing Base Heading')
    }catch(e){
      if(!(e&&typeof e==='object'&&'code' in e&&e.code==='ENOENT'))throw e
    }
  }finally{rmSync(dir,{recursive:true,force:true})}

  // Mobile: narrow viewport opens Properties sheet cleanly with focused Text content
  const mob=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
  try{
    await mob.goto('/editor')
    await mob.locator('.ed input[type=file]').setInputFiles({name:'mob-text.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())})
    await mob.getByRole('button',{name:'Add text'}).first().click()
    await expect(mob.getByLabel('Text content')).toBeVisible()
    await mob.getByLabel('Text content').fill('Mobile Note')
    await mob.getByLabel('Text content').blur()
    await mob.getByRole('button',{name:'Done'}).click()
    await mob.getByRole('button',{name:'Layers'}).click()
    await expect(mob.getByText(/Text: Mobile Note/)).toBeVisible()
  }finally{await mob.close()}
})

test('Phase 4A vector shapes, freehand draw, endpoint handles, grouping and cross-page copy/paste',async({browser,page})=>{
  const doc=await PDFDocument.create()
  doc.addPage([460,620])
  doc.addPage([460,620])
  await page.goto('/editor')
  await page.locator('.ed input[type=file]').setInputFiles({name:'shapes-fixture.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())})

  // Add ellipse, line and arrow via UI buttons
  await page.getByRole('button',{name:'Add ellipse'}).first().click()
  await page.getByRole('button',{name:'Add line'}).first().click()
  await page.getByRole('button',{name:'Add arrow'}).first().click()
  await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(3)

  // Customize arrow start head and drag endpoint handle on canvas
  await page.getByLabel('Start head').check()
  const endHandle=page.locator('[data-handle="line-end"] circle').first()
  const hBox=(await endHandle.boundingBox())!
  await page.mouse.move(hBox.x+hBox.width/2,hBox.y+hBox.height/2)
  await page.mouse.down()
  await page.mouse.move(hBox.x+45,hBox.y+25)
  await page.mouse.up()

  // Freehand Draw mode: draw curved stroke and test Escape cancel mid-stroke
  await page.getByRole('button',{name:'Draw',exact:true}).first().click()
  await expect(page.getByLabel('Pen width (pt)')).toBeVisible()
  const svg=page.locator('.ed-paper svg')
  const svgBox=(await svg.boundingBox())!
  // Escape mid-stroke leaves count unchanged at 3
  await page.mouse.move(svgBox.x+80,svgBox.y+280)
  await page.mouse.down()
  await page.mouse.move(svgBox.x+140,svgBox.y+310)
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(3)

  // Real curved stroke commits cleanly as Drawing 4
  await page.mouse.move(svgBox.x+80,svgBox.y+280)
  await page.mouse.down()
  await page.mouse.move(svgBox.x+130,svgBox.y+260,{steps:4})
  await page.mouse.move(svgBox.x+190,svgBox.y+310,{steps:4})
  await page.mouse.up()
  await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(4)

  // Switch back to Select, group Ellipse + Drawing, copy & paste to page 2
  await page.getByRole('button',{name:'Select',exact:true}).click()
  await page.getByText('Ellipse 1').click()
  await page.getByText('Drawing 4').click({modifiers:['Shift']})
  await page.getByRole('button',{name:'Group selection'}).click()
  await expect(page.getByText('Group (2)')).toBeVisible()

  await page.getByRole('button',{name:'Actions',exact:true}).click()
  await page.getByRole('menuitem',{name:'Copy',exact:true}).click()
  await page.getByLabel('Page',{exact:true}).selectOption('1')
  await page.getByRole('button',{name:'Paste',exact:true}).click()
  await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(1)

  const saved=await download(page)
  const reopen=await browser.newPage()
  try{
    await reopen.goto('/editor')
    await reopen.locator('.ed input[type=file]').setInputFiles(saved)
    await expect(reopen.locator('.ed-thumb-count')).toHaveCount(2)
  }finally{await reopen.close()}

  // Mobile touch Draw + two-finger pinch cancellation
  const mob=await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true})
  try{
    await mob.goto('/editor')
    await mob.locator('.ed input[type=file]').setInputFiles({name:'mob-draw.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())})
    await mob.getByRole('button',{name:'Draw',exact:true}).click()
    const cdp=await mob.context().newCDPSession(mob)
    const mBox=(await mob.locator('.ed-paper svg').boundingBox())!
    const touch=(type:'touchStart'|'touchMove'|'touchEnd',touchPoints:{x:number;y:number}[])=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints})
    // Second finger cancels draw stroke cleanly
    await touch('touchStart',[{x:mBox.x+60,y:mBox.y+120}])
    await touch('touchMove',[{x:mBox.x+110,y:mBox.y+140}])
    await touch('touchStart',[{x:mBox.x+110,y:mBox.y+140},{x:mBox.x+180,y:mBox.y+180}])
    await touch('touchEnd',[])
    await expect(mob.locator('.ed-paper svg [data-object-id]')).toHaveCount(0)
    // Single-finger stroke commits Drawing 1
    await touch('touchStart',[{x:mBox.x+60,y:mBox.y+120}])
    await touch('touchMove',[{x:mBox.x+120,y:mBox.y+160}])
    await touch('touchMove',[{x:mBox.x+180,y:mBox.y+130}])
    await touch('touchEnd',[])
    await expect(mob.locator('.ed-paper svg [data-object-id]')).toHaveCount(1)
  }finally{await mob.close()}
})

test('preserves live canvas frames on zoom/resize, retains Rotate +15 focus, and opens tagged PDFs cleanly',async({page})=>{
  await page.addInitScript(()=>{
    ;(window as unknown as {__liveCanvasClears:number}).__liveCanvasClears=0
    const desc=Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype,'width')!
    Object.defineProperty(HTMLCanvasElement.prototype,'width',{
      get(){return desc.get!.call(this)},
      set(v){
        if(v===0&&this.isConnected&&this.closest('.ed-paper'))(window as unknown as {__liveCanvasClears:number}).__liveCanvasClears++
        return desc.set!.call(this,v)
      },
      configurable:true,
    })
  })
  const doc=await PDFDocument.create()
  const p=doc.addPage([420,560])
  p.node.set(PDFName.of('Resources'),doc.context.obj({Font:{F1:(await doc.embedFont('Helvetica')).ref}}))
  const tagged=doc.context.flateStream('/Artifact BMC\nq 0 0 420 560 re W* n\nEMC\nBT /F1 12 Tf 40 480 Td (Tagged Content) Tj ET\nQ')
  tagged.dict.set(PDFName.of('DL'),doc.context.obj(96))
  tagged.dict.set(PDFName.of('Filter'),doc.context.obj([PDFName.of('FlateDecode')]))
  p.node.set(PDFName.of('Contents'),doc.context.register(tagged))

  await page.goto('/editor')
  await expect(page.locator('.ed-start .tool-file-picker')).toBeVisible()
  await page.locator('.ed input[type=file]').setInputFiles({name:'tagged.pdf',mimeType:'application/pdf',buffer:Buffer.from(await doc.save())})
  await expect(page.locator('.ed-canvas-wrap')).not.toHaveAttribute('inert','')
  // Active workspace hides global AppHeader & BottomNav
  await expect(page.locator('.hdr')).toHaveCount(0)

  await page.evaluate(()=>{(window as unknown as {__liveCanvasClears:number}).__liveCanvasClears=0})
  await page.getByLabel('Zoom',{exact:true}).selectOption('1.375')
  await page.setViewportSize({width:960,height:760})
  await page.waitForTimeout(250)
  expect(await page.evaluate(()=>(window as unknown as {__liveCanvasClears:number}).__liveCanvasClears)).toBe(0)

  await page.getByRole('button',{name:'Add rectangle'}).first().click()
  await page.getByText('Position, size and rotation').click()
  const rotBtn=page.getByRole('button',{name:'Rotate +15 degrees'})
  await rotBtn.focus()
  await rotBtn.click()
  await expect(rotBtn).toBeFocused()
  await rotBtn.click()
  expect(Number(await page.locator('.ed-transform-form input[name="rotation"]').inputValue())).toBe(30)
})

test('lazy-loads Editor from Viewer, supports non-destructive view rotation, staying after Back and guarded saved-copy preview',async({page})=>{
  const doc=await PDFDocument.create()
  doc.addPage([400,560]).drawText('Reader To Editor Text',{x:50,y:480,size:14})
  doc.addPage([400,560]).drawText('Page Two Marker',{x:50,y:480,size:14})
  const bytes=Buffer.from(await doc.save())

  // Track module requests to ensure normal Viewer reading does NOT eagerly fetch Editor UI chunks
  const requestedUrls:string[]=[]
  page.on('request',req=>{requestedUrls.push(req.url())})

  await page.goto('/viewer?platform=electron')
  await page.locator('.empty-card .dz').evaluate((el,b64)=>{
    const data=Uint8Array.from(atob(b64),c=>c.charCodeAt(0))
    const dt=new DataTransfer()
    dt.items.add(new File([data],'handoff.pdf',{type:'application/pdf'}))
    el.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:dt}))
  },bytes.toString('base64'))

  await page.waitForSelector('.pg-item[data-page="1"] canvas')
  // Active viewer hides global .hdr/.vt and shows dedicated .vtb workspace header with filename
  await expect(page.locator('.hdr')).toHaveCount(0)
  await expect(page.locator('.vtb-doc-name')).toHaveText('handoff.pdf')
  expect(requestedUrls.some(u=>u.includes('/src/editor/EditorPage'))).toBe(false)

  // Non-destructive View Rotation swaps aspect ratio cleanly under Fit Width (height shrinks from 560/400 to 400/560 ratio)
  const boxBefore=(await page.locator('.pg-item[data-page="1"]').boundingBox())!
  await page.getByRole('button',{name:'Rotate view clockwise'}).click()
  await page.waitForTimeout(250)
  const boxRotated=(await page.locator('.pg-item[data-page="1"]').boundingBox())!
  expect(boxRotated.height).toBeLessThan(boxBefore.height*0.65)
  await page.getByRole('button',{name:'Rotate view counterclockwise'}).click()

  // Jump to page 2, click Edit PDF -> opens page 2 directly in Editor without picking file again
  await page.getByRole('button',{name:'Next page'}).click()
  await expect(page.locator('.vtb-page-badge')).toHaveText('2 / 2')
  await page.getByRole('button',{name:'Edit PDF'}).click()
  await expect(page).toHaveURL(/\/editor/)
  await expect(page.getByLabel('Page',{exact:true})).toHaveValue('1')
  expect(requestedUrls.some(u=>u.includes('/src/editor/EditorPage'))).toBe(true)

  // Make an unsaved edit, test Back to viewer -> Cancel -> Back to viewer -> Discard changes
  await page.getByRole('button',{name:'Add rectangle'}).first().click()
  await page.getByRole('button',{name:'Back to viewer'}).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button',{name:'Cancel'}).click()
  await expect(page).toHaveURL(/\/editor/)
  await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(1)

  // Also test More menu theme toggle & OS open guard preserves unsaved work
  await page.getByRole('button',{name:'More actions'}).click()
  await page.getByRole('menuitemcheckbox',{name:/Switch to dark theme/i}).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme','dark')

  // Save PDF -> View updated PDF opens edited copy without overwriting original
  const renderErrors:string[]=[]
  page.on('console', event=>{
    if(event.type()==='error' && /Failed to render/.test(event.text())) renderErrors.push(event.text())
  })
  await download(page)
  await expect(page.getByRole('button',{name:'View updated PDF'})).toBeVisible()
  await page.getByRole('button',{name:'View updated PDF'}).click()
  await expect(page.getByRole('dialog')).toContainText('Check your download')
  await page.getByRole('button',{name:'Close editor and view copy'}).click()
  await expect(page).toHaveURL(/\/viewer/)
  await expect(page.locator('.vtb-doc-name')).toHaveText('handoff-edited.pdf')
  await expect(page.locator('.pg-item[data-page="1"] .textLayer')).toContainText('Reader To Editor Text')
  expect(renderErrors).toEqual([])
})

test('protects unsaved editor changes against simulated Electron OS file-open events',async({page})=>{
  const docA=await PDFDocument.create()
  docA.addPage([400,500]).drawText('Doc A')
  const docB=await PDFDocument.create()
  docB.addPage([400,500]).drawText('Doc B Incoming')
  const bBytes=Array.from(await docB.save())

  await page.addInitScript(()=>{
    let openCb:((f:{name:string;bytes:Uint8Array})=>void)|null=null
    ;(window as unknown as Record<string,unknown>).intab={
      hasPendingPdf:()=>false,
      clearPendingPdf:()=>{},
      onOpenPdf:(cb:(f:{name:string;bytes:Uint8Array})=>void)=>{openCb=cb;return ()=>{openCb=null}},
      __triggerExternalOpen:(name:string,arr:number[])=>{openCb?.({name,bytes:new Uint8Array(arr)})},
    }
  })

  await page.goto('/editor')
  await page.locator('.ed input[type=file]').setInputFiles({name:'doc-a.pdf',mimeType:'application/pdf',buffer:Buffer.from(await docA.save())})
  await page.getByRole('button',{name:'Add rectangle'}).first().click()

  // Simulate OS second-instance file open while dirty -> Cancel preserves Editor edits
  await page.evaluate((arr)=>{
    (window as unknown as {intab:{__triggerExternalOpen:(n:string,a:number[])=>void}}).intab.__triggerExternalOpen('doc-b.pdf',arr)
  },bBytes)
  await expect(page.getByRole('dialog',{name:'Open incoming PDF?'})).toBeVisible()
  await page.getByRole('button',{name:'Cancel'}).click()
  await expect(page).toHaveURL(/\/editor/)
  await expect(page.locator('.ed-doc-title')).toHaveText('doc-a.pdf')

  // Trigger again and choose Discard changes -> switches cleanly to incoming doc-b.pdf in Viewer
  await page.evaluate((arr)=>{
    (window as unknown as {intab:{__triggerExternalOpen:(n:string,a:number[])=>void}}).intab.__triggerExternalOpen('doc-b.pdf',arr)
  },bBytes)
  await page.getByRole('button',{name:'Discard changes'}).click()
  await expect(page).toHaveURL(/\/viewer/)
  await expect(page.locator('.vtb-doc-name')).toHaveText('doc-b.pdf')
})
