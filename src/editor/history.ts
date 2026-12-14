import type {Scene} from '../core/editor/scene'

export type History={past:Scene[];current:Scene;future:Scene[]}

export function history(state:History,action:Scene|'undo'|'redo'):History{
  const {past,current,future}=state
  if(action==='undo')return past.length?{past:past.slice(0,-1),current:past.at(-1)!,future:[current,...future]}:state
  if(action==='redo')return future.length?{past:[...past,current],current:future[0],future:future.slice(1)}:state
  if(JSON.stringify(current)===JSON.stringify(action))return state
  // Each immutable revision contains at most two small rectangles, never PDF bytes.
  return {past:[...past.slice(-99),current],current:action,future:[]}
}

export function newId(){
  return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('')
}
