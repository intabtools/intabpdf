import { PDFArray, PDFDict, PDFName, PDFNull, PDFRawStream } from 'pdf-lib'
import { check } from './scene'
import { checkBudget, InspectionLimitError, inputLimit } from './limits'

export async function digest(bytes:Uint8Array|string){
  const data=typeof bytes==='string'?new TextEncoder().encode(bytes):bytes.slice()
  const hash=await crypto.subtle.digest('SHA-256',data)
  return Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('')
}

// Only the narrow content/scene stream profile emitted here is editable.
// Stop reading as soon as the output budget is exhausted, including for Flate.
export async function decode(stream:unknown,limit:number,prefixOnly=false){
  check(stream instanceof PDFRawStream,'This page contains an unsupported stream structure.')
  checkBudget(
    prefixOnly?stream.contents.length<=inputLimit:stream.contents.length<=limit,
    'PDF stream is too large for editing.',
  )
  for(const unsupportedKey of ['F','FFilter','FDecodeParms','Crypt']){
    check(!stream.dict.has(PDFName.of(unsupportedKey)),'This page uses an unsupported external or encrypted stream.')
  }
  const decodeParms=stream.dict.get(PDFName.of('DecodeParms'))
  if(decodeParms!==undefined && decodeParms!==PDFNull){
    check(
      decodeParms instanceof PDFDict && decodeParms.keys().length===0,
      'This page uses compressed stream parameters that are unsupported for editing.',
    )
  }
  const filter=stream.dict.get(PDFName.of('Filter'))
  if(!filter || (filter instanceof PDFArray && filter.size()===0)){
    return prefixOnly?stream.contents.subarray(0,limit):stream.contents
  }
  const isSingleFlate=
    filter===PDFName.of('FlateDecode') ||
    (filter instanceof PDFArray && filter.size()===1 && filter.get(0)===PDFName.of('FlateDecode'))
  check(isSingleFlate && typeof DecompressionStream==='function',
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
        checkBudget(size<=limit,'PDF stream is too large for editing.')
        parts.push(value)
      }
    }
  }catch(err){
    if(err instanceof InspectionLimitError)throw err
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
  const delims:string[]=[]
  let qDepth=0
  let btDepth=0
  let bxDepth=0
  let mcDepth=0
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
      check(!depth,'Unbalanced page graphics cannot be edited safely.');continue
    }
    if(c==='<' && source[i]!=='<'){
      const end=source.indexOf('>',i)
      check(end>=0 && /^[\da-fA-F\s]*$/.test(source.slice(i,end)),'Unbalanced page graphics cannot be edited safely.')
      i=end+1;continue
    }
    if(c==='<'||c==='>'){check(source[i++]===c,'Unbalanced page graphics cannot be edited safely.')}
    if(c==='<'||c==='['){
      delims.push(c==='<'?'>':']')
      check(delims.length<=256,'Unbalanced page graphics cannot be edited safely.')
      continue
    }
    if(c==='>'||c===']'){
      check(delims.pop()===c,'Unbalanced page graphics cannot be edited safely.')
      continue
    }
    check(!'){}'.includes(c),'Unbalanced page graphics cannot be edited safely.')
    const start=i-1
    while(i<source.length&&!stop.test(source[i]))i++
    const token=source.slice(start,i)
    if(c==='/')continue
    check(!['BI','ID','EI'].includes(token),'Inline image data is unsupported in this editor.')
    if(token==='q'){qDepth++;check(qDepth<=256,'Unbalanced page graphics cannot be edited safely.')}
    else if(token==='Q'){qDepth--;check(qDepth>=0,'Unbalanced page graphics cannot be edited safely.')}
    else if(token==='BT'){btDepth++;check(btDepth===1,'Unbalanced page graphics cannot be edited safely.')}
    else if(token==='ET'){btDepth--;check(btDepth>=0,'Unbalanced page graphics cannot be edited safely.')}
    else if(token==='BX'){bxDepth++;check(bxDepth<=256,'Unbalanced page graphics cannot be edited safely.')}
    else if(token==='EX'){bxDepth--;check(bxDepth>=0,'Unbalanced page graphics cannot be edited safely.')}
    else if(token==='BMC'||token==='BDC'){mcDepth++;check(mcDepth<=256,'Unbalanced page graphics cannot be edited safely.')}
    else if(token==='EMC'){mcDepth--;check(mcDepth>=0,'Unbalanced page graphics cannot be edited safely.')}
  }
  check(
    delims.length===0 && qDepth===0 && btDepth===0 && bxDepth===0 && mcDepth===0,
    'Unbalanced page graphics cannot be edited safely.',
  )
}
