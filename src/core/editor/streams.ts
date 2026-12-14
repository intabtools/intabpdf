import { PDFName, PDFRawStream } from 'pdf-lib'
import { check, inputLimit } from './scene'

export async function digest(bytes:Uint8Array|string){
  const data=typeof bytes==='string'?new TextEncoder().encode(bytes):bytes.slice()
  const hash=await crypto.subtle.digest('SHA-256',data)
  return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
}

// Only the narrow content/scene stream profile emitted here is editable.
// Stop reading as soon as the output budget is exhausted, including for Flate.
export async function decode(stream:unknown,limit:number,prefixOnly=false){
  check(stream instanceof PDFRawStream && (prefixOnly?stream.contents.length<=inputLimit:stream.contents.length<=limit))
  check(stream.dict.keys().every(k=>k===PDFName.Length||k===PDFName.of('Filter')))
  const filter=stream.dict.get(PDFName.of('Filter'))
  if(!filter)return prefixOnly?stream.contents.subarray(0,limit):stream.contents
  check(filter===PDFName.of('FlateDecode') && typeof DecompressionStream==='function',
    'This page requires unsupported stream decoding.')
  const reader=new Blob([stream.contents.slice()]).stream().pipeThrough(new DecompressionStream('deflate')).getReader()
  const parts:Uint8Array[]=[]
  let size=0
  try{
    while(true){
      const {value,done}=await reader.read()
      if(done)break
      if(prefixOnly){
        const take=value.subarray(0,limit-size)
        parts.push(take)
        size+=take.length
        if(size>=limit)break
      }else{
        size+=value.length
        check(size<=limit,'PDF stream is too large for editing.')
        parts.push(value)
      }
    }
  }catch(err){
    if(err instanceof Error && err.message==='PDF stream is too large for editing.')throw err
    throw new Error('The PDF stream could not be decoded safely.',{cause:err})
  }finally{await reader.cancel().catch(()=>{})}
  const out=new Uint8Array(size)
  let offset=0
  for(const part of parts){out.set(part,offset);offset+=part.length}
  return out
}

// Lex only structural operators. Never interpret tokens inside strings, comments
// or names as graphics state. Inline image data needs a full parser, so decline it.
export function checkBalance(source:string){
  const stack:string[]=[]
  const space=/[\0\t\n\f\r ]/
  const stop=/[\0\t\n\f\r ()<>[\]{}/%]/
  let i=0
  while(i<source.length){
    const c=source[i++]
    if(space.test(c))continue
    if(c==='%'){while(i<source.length && !/[\r\n]/.test(source[i]))i++;continue}
    if(c==='('){
      let depth=1
      while(i<source.length&&depth){
        const a=source[i++]
        if(a==='\\')i++
        else if(a==='(')depth++
        else if(a===')')depth--
      }
      check(!depth);continue
    }
    if(c==='<' && source[i]!=='<'){
      const end=source.indexOf('>',i)
      check(end>=0 && /^[\da-fA-F\s]*$/.test(source.slice(i,end)))
      i=end+1;continue
    }
    if(c==='<'||c==='>'){check(source[i++]===c)}
    if(c==='<'||c==='['){stack.push(c==='<'?'>':']');continue}
    if(c==='>'||c===']'){check(stack.pop()===c);continue}
    check(!'){}'.includes(c))
    const start=i-1
    while(i<source.length&&!stop.test(source[i]))i++
    const token=source.slice(start,i)
    if(c==='/')continue
    check(!['BI','ID','EI'].includes(token),'Inline image data is unsupported in this editor.')
    if(token==='q')stack.push('Q')
    if(token==='BT')stack.push('ET')
    if(token==='BX')stack.push('EX')
    if(token==='BMC'||token==='BDC')stack.push('EMC')
    if(['Q','ET','EX','EMC'].includes(token))check(stack.pop()===token)
    check(stack.length<=256)
  }
  check(stack.length===0,'Unbalanced page graphics cannot be edited safely.')
}
