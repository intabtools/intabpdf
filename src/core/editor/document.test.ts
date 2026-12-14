import {describe,expect,it} from 'vitest'
import {randomBytes} from 'node:crypto'
import {deflateSync} from 'node:zlib'
import {degrees,PDFArray,PDFRef,PDFDict,PDFDocument,PDFName,PDFRawStream,PDFString} from 'pdf-lib'
import {saveEditor,openEditor} from './document'
import {key,pieces} from './ownership'
import {prefix,toDisplay,toPdf,type Scene} from './scene'
import {checkBalance,decode} from './streams'
import {mergePdfs} from '../merge'
import {rotatePdfPages} from '../rotate'
import {compressPdf} from '../compress'
import {splitPdfPages} from '../split'
import {removePdfPages} from '../remove-pages'
import {reorderPdfPages} from '../reorder'
import {signPdf} from '../sign'
import {createCanvas} from '@napi-rs/canvas'

const n=PDFName.of
const scene:Scene={id:'0'.repeat(32),page:0,objects:[{id:'1'.repeat(32),x:12,y:35,fill:'blue'},{id:'2'.repeat(32),x:99,y:41,fill:'orange'}]}
async function source(){
 const doc=await PDFDocument.create()
 for(const a of [0,90,180,270]){
  const p=doc.addPage()
  p.setMediaBox(-20,10,420.5,550.5)
  p.setCropBox(-10,20.75,390.25,510.5)
  p.node.set(n('UserUnit'),doc.context.obj(2))
  p.setRotation(degrees(a))
  p.drawText('Original (Q)',{x:50,y:130})
 }
 return doc.save()
}
const save=(buffer:Uint8Array,s=scene,plain=false)=>saveEditor({buffer,scene:s,plain})
function owned(doc:PDFDocument){
 return doc.getPage(0).node.lookup(pieces,PDFDict).lookup(key,PDFDict).lookup(n('Private'),PDFDict)
}
function stream(dict:PDFDict,k:string){
 const value=dict.lookup(n(k))
 if(!(value instanceof PDFRawStream))throw new Error('Missing stream')
 return value
}
describe('editable rectangle PDF',()=>{
 it('uses a replaceable isolated stream and restores a clean background',async()=>{
  const b=await source(),copy=b.slice()
  const two=await save(b)
  expect(b).toEqual(copy)
  const opened=await openEditor(two)
  expect(opened.scene).toEqual(scene)
  const original=await PDFDocument.load(b)
  const count=original.context.enumerateIndirectObjects().length
  for(const page of opened.pages)for(const zoom of [.25,1,1.375,4])for(const dpr of [1,2,3]){
   const x=17.125,y=87.75
   const p=toDisplay(page,...(toPdf(page,(x*zoom*dpr)/dpr/zoom,(y*zoom*dpr)/dpr/zoom) as [number,number]))
   expect(p.x).toBeCloseTo(x,8);expect(p.y).toBeCloseTo(y,8)
  }
  const initial=await PDFDocument.load(two)
  expect(initial.context.enumerateIndirectObjects()).toHaveLength(count+3)
  expect(stream(owned(initial),'Begin').getContentsString()).toBe(prefix)
  const sizes=[]
  let result=two
  for(let x=20;x<45;x++){
   const previous=(await openEditor(result)).scene!
   const next={...previous,objects:[{...previous.objects[0],x}]}
   result=await save(result,next)
   const out=await PDFDocument.load(result)
   expect(out.context.enumerateIndirectObjects()).toHaveLength(count+3)
   expect(stream(owned(out),'End').getContentsString().match(/re f/g)).toHaveLength(1)
   expect(stream(owned(out),'Data').getContentsString()).not.toContain(scene.objects[1].id)
   sizes.push(result.length)
  }
  expect(Math.max(...sizes)-Math.min(...sizes)).toBeLessThanOrEqual(128)
  for(const clean of [opened.background!,await save(two,{...scene,objects:[]}),await save(two,scene,true)]){
   expect((await openEditor(clean)).scene).toBeNull()
   expect(new TextDecoder().decode(clean)).not.toContain(scene.objects[0].id)
  }
  expect((await PDFDocument.load(opened.background!)).context.enumerateIndirectObjects()).toHaveLength(count)
 },20000)
 it('checks ownership before replacement or preview',async()=>{
  const b=await save(await source())
  for(const change of ['alias','geometry','resources','art','data','version','id','foreign','sign','date','checksum','base','array','empty']){
   const d=await PDFDocument.load(b),c=d.context,p=d.getPage(0),priv=owned(d)
   const data=stream(priv,'Data'),raw=data.getContentsString()
   const body=JSON.parse(raw)
   if(change==='alias')d.catalog.set(n('Other'),c.obj([priv.get(n('End'))!]))
   if(change==='geometry')p.setRotation(degrees(90))
   if(change==='resources')p.node.Resources()!.set(n('Extra'),c.obj(1))
   if(change==='art')stream(priv,'End').contents.fill(32)
   if(change==='data')data.contents.fill(0)
   if(change==='version')body.version=2
   if(change==='id')body.objects[1].id=body.objects[0].id
   if(change==='empty')body.objects=[]
   if(change==='checksum')body.checksum='stale'
   if(change==='foreign')p.node.lookup(pieces,PDFDict).set(n('Other'),c.obj({}))
   if(change==='sign')d.catalog.set(n('Perms'),c.obj({}))
   if(change==='date')p.node.set(n('LastModified'),PDFString.of('yesterday'))
   if(change==='base')p.node.lookup(PDFName.Contents,PDFArray).set(1,c.register(c.stream('q Q')))
   if(change==='array')p.node.set(PDFName.Contents,c.register(p.node.Contents()!))
   if(['version','id','empty','checksum'].includes(change))c.assign(priv.get(n('Data')) as PDFRef,c.stream(JSON.stringify(body)))
   const bytes=await d.save()
   await expect(openEditor(bytes),change).rejects.toThrow()
   await expect(save(bytes),change).rejects.toThrow()
  }
 })
 it('declines ambiguous documents even on plain export',async()=>{
  const b=await save(await source())
  for(const change of ['image','signature','page','date','missing','orphan','flate orphan','large orphan','large flate orphan','duplicate key']){
   const d=await PDFDocument.load(b),c=d.context,p=d.getPage(0).node
   const priv=owned(d),raw=stream(priv,'Data').getContentsString()
   if(change==='image')c.register(c.stream('x',{Subtype:c.register(n('Image')),Width:9000,Height:9000}))
   if(change==='signature')d.catalog.set(n('Example'),c.obj({Type:c.register(n('Sig'))}))
   if(change==='page')p.set(n('Annots'),c.obj([{Subtype:'Link',Rect:[0,0,1,1],P:d.getPage(1).ref}]))
   if(change==='date'){
    const invalid=PDFString.of('D:20260230000000Z')
    p.set(n('LastModified'),invalid)
    p.lookup(pieces,PDFDict).lookup(key,PDFDict).set(n('LastModified'),invalid)
   }
   if(change==='missing')d.getPage(1).node.set(PDFName.Contents,c.nextRef())
   if(change==='orphan')c.register(c.stream(raw))
   if(change==='flate orphan')c.register(c.flateStream(raw))
   if(change==='large orphan')c.register(c.stream(raw+' '.repeat(4500)))
   if(change==='large flate orphan'){
    const deflated=deflateSync(Buffer.concat([Buffer.from(raw),randomBytes(6000)]))
    expect(deflated.length).toBeGreaterThan(4096)
    c.register(PDFRawStream.of(c.obj({Length:deflated.length,Filter:n('FlateDecode')}),deflated))
   }
   if(change==='duplicate key')c.assign(priv.get(n('Data')) as PDFRef,c.stream('{"version":1,'+raw.slice(1)))
   const bytes=await d.save()
   await expect(openEditor(bytes),change).rejects.toThrow()
   await expect(save(bytes,scene,true),change).rejects.toThrow()
  }
 })
 it('limits inflation and rejects unfinished graphics states',async()=>{
  const doc=await PDFDocument.create()
  await expect(decode(doc.context.flateStream('x'.repeat(50000)),4096)).rejects.toThrow()
  expect(()=>checkBalance('q BT (Q) Tj ET % Q\n Q')).not.toThrow()
  for(const source of ['Q','q','BT','BI','q (unterminated','/Span BMC'])expect(()=>checkBalance(source)).toThrow()
 })
 it('checks existing tool rewrites and refuses ambiguous pages',async()=>{
  const b=await save(await source())
  const signed=await signPdf(b,createCanvas(5,5).toBuffer('image/png'),{pageIndex:0})
  for(const bad of [signed,await mergePdfs([b,b]),await rotatePdfPages(b)]){
   await expect(openEditor(bad)).rejects.toThrow()
  }
  const split=await splitPdfPages(b,[{start:1,end:1}])
  for(const good of [split.outputs[0].bytes,await removePdfPages(b,[3]),await compressPdf(b,{stripMetadata:false})]){
   expect((await openEditor(good)).scene).toEqual(scene)
  }
  expect((await openEditor(await reorderPdfPages(b,[3,2,1,0]))).scene?.page).toBe(3)
  for(const flat of [await removePdfPages(b,[0]),await compressPdf(b,{stripMetadata:true})])expect((await openEditor(flat)).scene).toBeNull()
 })
 it('supports multi-stream boundaries, preserves foreign orphans and rejects upfront with clean errors',async()=>{
  // F2: multi-stream /Contents without trailing whitespace + F1: foreign >4 KiB orphan preserved
  const doc=await PDFDocument.create(),c=doc.context,page=doc.addPage([300,300])
  const s1=c.register(c.stream('q 0 0 10 10 re f')),s2=c.register(c.stream('Q'))
  page.node.set(PDFName.Contents,c.obj([s1,s2]))
  const foreignData=Buffer.from('% foreign comment\n'.repeat(350))
  const foreignRef=c.register(c.stream(foreignData))
  const multiBytes=await doc.save({useObjectStreams:false})
  expect((await openEditor(multiBytes)).scene).toBeNull()
  const singleScene:Scene={id:'a'.repeat(32),page:0,objects:[{id:'b'.repeat(32),x:20,y:20,fill:'blue'}]}
  const editedMulti=await save(multiBytes,singleScene)
  expect((await openEditor(editedMulti)).scene).toEqual(singleScene)
  const plainMulti=await save(editedMulti,singleScene,true)
  const loadedPlain=await PDFDocument.load(plainMulti)
  expect((loadedPlain.context.lookup(foreignRef) as PDFRawStream).contents).toEqual(new Uint8Array(foreignData))

  // F5: foreign page /LastModified without /PieceInfo is flagged on initial open
  const lmDoc=await PDFDocument.load(await source())
  lmDoc.getPage(0).node.set(n('LastModified'),PDFString.fromDate(new Date()))
  const lmBytes=await lmDoc.save()
  expect((await openEditor(lmBytes)).readonlyPages).toEqual([0])
  await expect(save(lmBytes,singleScene,false)).rejects.toThrow(/modification dates/i)
  expect((await openEditor(await save(lmBytes,singleScene,true))).scene).toBeNull()

  // F6: malformed JSON, corrupt Flate stream, missing image Width and bad annotation Rect hide parser internals
  const editable=await save(await source())
  const cases:[string,(d:PDFDocument)=>void][]=[
   ['bad json',d=>d.context.assign(owned(d).get(n('Data')) as PDFRef,d.context.stream('{not json'))],
   ['corrupt zlib',d=>d.context.assign(owned(d).get(n('Data')) as PDFRef,PDFRawStream.of(d.context.obj({Length:6,Filter:n('FlateDecode')}),new Uint8Array([120,156,255,0,1,2])))],
   ['missing image dims',d=>d.context.register(d.context.stream('x',{Subtype:n('Image')}))],
   ['bad annot rect',d=>d.getPage(0).node.set(n('Annots'),d.context.obj([{Subtype:'Link',Rect:['bad']}]))],
  ]
  for(const [label,mutate] of cases){
   const d=await PDFDocument.load(editable)
   mutate(d)
   const err=await openEditor(await d.save()).catch(e=>e as Error)
   expect(err,label).toBeInstanceOf(Error)
   if(!(err instanceof Error))throw new Error('Expected error')
   expect(err.message,label).not.toMatch(/SyntaxError|Unexpected token|Expected instance of|zlib/i)
   if(label==='bad json'||label==='corrupt zlib')expect(err.cause,label).toBeDefined()
  }
 })
})
