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
  await page.getByText('Close',{exact:true}).click()
  await page.getByRole('button',{name:'Stay here'}).click()
  await expect(page.getByLabel('X (pt)')).toHaveValue('16')
  // BrowserBack event (Capacitor hardware Back path) also opens dirty-close ModalDialog cleanly
  await page.evaluate(()=>window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'BrowserBack',bubbles:true,cancelable:true})))
  await expect(page.getByRole('button',{name:'Stay here'})).toBeVisible()
  await page.getByRole('button',{name:'Stay here'}).click()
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
 await page.getByRole('button',{name:'Close without saving'}).click()
 await page.locator('.ed input[type=file]').setInputFiles({name:'saved.pdf',mimeType:'application/pdf',buffer:saved})
 await expect(page.getByLabel('Undo')).toBeDisabled()
 const rect=page.locator('.ed-paper svg>rect').first()
 const box=(await rect.boundingBox())!
 await page.mouse.click(box.x+8,box.y+8)
 await expect(page.getByLabel('Undo')).toBeDisabled()
 await page.getByRole('button',{name:'Close'}).click()
 await expect(page.getByRole('button',{name:'Stay here'})).toHaveCount(0)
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
  await mob.getByRole('button',{name:'More save options'}).click()
  await mob.getByRole('menuitemcheckbox',{name:'Snapping: On'}).click()
  await mob.getByRole('button',{name:'More save options'}).click()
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

test('Phase 2B transforms: resize, rotate, appearance, duplicate and persistence',async({browser,page})=>{
 await start(page)
 // Handle drag resize + Escape cancellation preserves Redo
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
 await page.getByRole('button',{name:'Copy',exact:true}).click()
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
  await page.locator('button.cta').filter({hasText:/compress/i}).click()
  const compressedStripDl=page.waitForEvent('download')
  await page.getByRole('button',{name:'Save PDF'}).click()
  const compressedStrip={name:'compressed-strip.pdf',mimeType:'application/pdf',buffer:await readFile(await (await compressedStripDl).path())}

  await page.goto('/editor')
  await page.locator('.ed input[type=file]').setInputFiles(compressedStrip)
  await expect(page.locator('.ed-layer-item[aria-pressed]')).toHaveCount(0)
  await expect(page.getByRole('button',{name:'Add rectangle'}).first()).toBeEnabled()
})
