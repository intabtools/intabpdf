import {expect,it} from 'vitest'
import {history,newId,type History} from './history'
it('caps history, redoes once and discards a divergent future',()=>{
 const initial={id:newId(),page:0,objects:[]}
 let s:History={current:initial,past:[],future:[]}
 for(let x=1;x<=110;x++)s=history(s,{...initial,objects:[{id:newId(),x,y:0,fill:'blue'}]})
 expect(s.past).toHaveLength(100)
 const prev=history(s,'undo')
 expect(prev.current.objects[0].x).toBe(109)
 expect(history(prev,'redo').current).toBe(s.current)
 expect(history(prev,initial).future).toHaveLength(0)
})
