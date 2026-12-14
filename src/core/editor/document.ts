import {PDFName,PDFRawStream,PDFString,type PDFDocument,type PDFRef} from 'pdf-lib'
import {loadEditablePdf} from '../editablePdf'
import {inspect,key,metadata,modified,pieces} from './ownership'
import {artwork,check,inputLimit,prefix,validateScene,type EditorRequest,type OpenResult} from './scene'

async function read(buffer:Uint8Array){
  check(buffer.length && buffer.length<=inputLimit,'The development editor supports PDFs up to 16 MiB.')
  const doc=await loadEditablePdf(buffer)
  return {doc,...await inspect(doc)}
}

type Input=Awaited<ReturnType<typeof read>>

// Compare every unrelated registered object, including annotation appearances,
// against the opened graph. The selected leaf has a small explicit change set.
function verifyOriginal(input:Input,next:PDFDocument,index:number,changed:Set<PDFRef>){
  const page=input.doc.getPage(index)
  const leaf=page.node.clone()
  const saved=next.getPage(index).node.clone()
  for(const k of [pieces,modified,PDFName.Contents]){leaf.delete(k);saved.delete(k)}
  check(String(leaf)===String(saved))
  for(const [ref,v] of input.doc.context.enumerateIndirectObjects()){
    if(changed.has(ref)||ref===page.ref)continue
    const w=next.context.lookup(ref)
    if(v instanceof PDFRawStream){
      check(w instanceof PDFRawStream && String(v.dict)===String(w.dict) && v.contents.length===w.contents.length && v.contents.every((x,i)=>x===w.contents[i]))
    }else check(String(v)===String(w))
  }
}

async function rewrite(input:Input,{scene,plain}:Pick<EditorRequest,'scene'|'plain'>){
  const {doc,owned,info}=input
  const {page:index,objects}=scene
  check(info[index] && (!owned || (index===owned.scene.page && scene.id===owned.scene.id)))
  const {g,hash,base}=info[index]
  validateScene(scene,g)
  const node=doc.getPage(index).node,c=doc.context
  const changed=new Set<PDFRef>()
  let expected=base
  if(owned){
    node.delete(pieces);node.delete(modified)
    for(const r of [owned.begin,owned.end,owned.data])changed.add(r)
  }else check(!node.has(modified) || plain || !objects.length,'Existing private modification dates cannot be replaced.')
  if(objects.length){
    const begin=owned?.begin??c.nextRef(),end=owned?.end??c.nextRef()
    changed.add(begin);changed.add(end)
    c.assign(begin,c.stream(prefix))
    c.assign(end,c.stream(artwork(g,objects)))
    expected=[begin,...base,end]
    if(!plain){
      const data=owned?.data??c.nextRef()
      changed.add(data)
      c.assign(data,c.stream(await metadata(scene,hash)))
      const date=PDFString.fromDate(new Date())
      node.set(modified,date)
      node.set(pieces,c.obj({[key.decodeText()]:{LastModified:date,Private:{Begin:begin,End:end,Data:data}}}))
    }else if(owned)c.delete(owned.data)
  }else if(owned){
    for(const ref of changed)c.delete(ref)
  }
  node.set(PDFName.Contents,c.obj(expected))
  const out=await doc.save({updateFieldAppearances:false})
  const validated=await read(out)
  check(JSON.stringify(validated.owned?.scene??null)===JSON.stringify(!plain&&objects.length?{page:index,id:scene.id,objects}:null))
  check(validated.info.length===info.length && validated.info.every(({g},i)=>JSON.stringify(g)===JSON.stringify(info[i].g)))
  verifyOriginal(input,validated.doc,index,changed)
  check(String(validated.doc.getPage(index).node.Contents())===String(node.Contents()))
  for(const r of changed)check(String(c.lookup(r))===String(validated.doc.context.lookup(r)))
  return out
}

export async function openEditor(buffer:Uint8Array):Promise<OpenResult>{
  const input=await read(buffer)
  const scene=input.owned?.scene??null
  const background=scene?await rewrite(input,{scene:{...scene,objects:[]},plain:true}):undefined
  const readonlyPages=input.info.flatMap((item,i)=>item.readonly?[i]:[])
  return {pages:input.info.map(i=>i.g),scene,background,...(readonlyPages.length?{readonlyPages}:{})}
}

export async function saveEditor(request:EditorRequest){
  return rewrite(await read(request.buffer),request)
}
