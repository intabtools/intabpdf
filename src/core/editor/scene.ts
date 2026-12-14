export const inputLimit = 16 * 1024 * 1024
export const width = 48
export const height = 28
export const colors = { blue: '#2556cb', orange: '#dc5323' }

export type Point = { x: number; y: number }
export type Rectangle = Point & { id: string; fill: keyof typeof colors }
export type Scene = { page: number; id: string; objects: Rectangle[] }
export type Geometry = {
  width: number; height: number; rotation: number; unit: number; crop: number[]
  blocked: number[][]
}
export type OpenResult = { pages: Geometry[]; scene: Scene | null; background?: Uint8Array; readonlyPages?: number[] }
export type EditorRequest = { buffer: Uint8Array; scene: Scene; plain: boolean }

export function check(value: unknown, message = 'The PDF or its editing information has changed or is unsupported.'): asserts value {
  if (!value) throw new Error(message)
}

export function fits(g: Geometry, {x,y}:Point) {
  return x >= 0 && y >= 0 && x+width <= g.width && y+height <= g.height &&
    g.blocked.every(([l,t,r,b])=> x+width<=l || x>=r || y+height<=t || y>=b)
}

export function validateScene(scene:Scene,g:Geometry) {
  const ids=new Set([scene.id])
  const validId=(id:string)=>typeof id==='string' && /^[a-f0-9]{32}$/.test(id)
  check(validId(scene.id) && Number.isInteger(scene.page) && Array.isArray(scene.objects) && scene.objects.length<=2)
  for(const item of scene.objects) {
    check(Object.keys(item).sort().join() === 'fill,id,x,y' && validId(item.id) && !ids.has(item.id))
    ids.add(item.id)
    check((item.fill==='orange'||item.fill==='blue') && Number.isFinite(item.x) && Number.isFinite(item.y))
    check(fits(g,item),'Keep rectangles inside the page and clear of links, annotations and form fields.')
  }
}

export function toDisplay(g: Geometry,x:number,y:number):Point {
  const [l,b,r,t]=g.crop, u=g.unit
  switch(g.rotation){
    case 90:return {x:(y-b)*u,y:(x-l)*u}
    case 180:return {x:(r-x)*u,y:(y-b)*u}
    case 270:return {x:(t-y)*u,y:(r-x)*u}
    default:return {x:(x-l)*u,y:(t-y)*u}
  }
}

export function toPdf(g:Geometry,x:number,y:number) {
  const [l,b,r,t]=g.crop
  x/=g.unit
  y/=g.unit
  switch(g.rotation){
    case 90:return [l+y,b+x]
    case 180:return [r-x,b+y]
    case 270:return [r-y,t-x]
    default:return [l+x,t-y]
  }
}

export const prefix='q\n'
// End any pending path before restoring the original graphics state.
export function artwork(g: Geometry,objects:Rectangle[]){
  const decimal=(n:number)=>String(Number(n.toFixed(9))).includes('e')?n.toFixed(9):String(Number(n.toFixed(9)))
  return '\nn Q\n'+objects.map(({x,y,fill})=>{
    const [a,b]=toPdf(g,x,y),[c,d]=toPdf(g,x+width,y+height)
    const rgb=colors[fill].slice(1).match(/../g)!.map(v=>decimal(parseInt(v,16)/255))
    const rect=[Math.min(a,c),Math.min(b,d),Math.abs(a-c),Math.abs(b-d)]
    return 'q '+rgb.join(' ')+' rg '+rect.map(decimal).join(' ')+' re f Q\n'
  }).join('')
}
