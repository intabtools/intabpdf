import {useContext,useEffect,useReducer,useRef,useState} from 'react'
import {useBlocker} from 'react-router-dom'
import {Download,Plus,Redo2,Save,Trash2,Undo2,X} from 'lucide-react'
import DropZone,{type ReadFailure} from '../components/DropZone'
import ModalDialog from '../components/ModalDialog'
import NoticeBanner from '../components/NoticeBanner'
import {getPlatformType,openPdfInNewTab,platform,type OpenedFile} from '../platform'
import {destroyPdf,loadPdf,type PdfDocument} from '../viewer/renderPage'
import {ViewerContext} from '../viewer/viewerContextDef'
import {pdfProcessingService as service} from '../core/worker/service'
import {colors,fits,height,inputLimit,width,type Geometry,type Point,type Rectangle,type Scene} from '../core/editor/scene'
import {history,newId} from './history'
import PageSurface from './PageSurface'
import './editor.css'

type Session={file:OpenedFile;pdf:PdfDocument;pages:Geometry[];initial:Scene;restored:boolean;readonlyPages:number[]}
const message=(e:unknown)=>e instanceof Error?e.message:'Unable to process this PDF.'
const confirmLoss=()=>window.confirm('Close this session? Check that you have saved your editable PDF first.')

export default function EditorPage(){
  // Unmount the state owner on Close. An alternate React tree can otherwise
  // retain the previous session's entire input buffer until another render.
  const [generation,reset]=useReducer((value:number)=>value+1,0)
  return <EditorSession key={generation} close={reset}/>
}

function EditorSession({close}:{close:()=>void}){
  const viewer=useContext(ViewerContext)
  const [session,setSession]=useState<Session|null>(null)
  const [failed,setFailed]=useState<OpenedFile|null>(null)
  const [readFailure,setReadFailure]=useState<ReadFailure|null>(null)
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const current=useRef<AbortController|null>(null)
  const seq=useRef(0)
  useEffect(()=>()=>{current.current?.abort();current.current=null},[])
  useEffect(()=>()=>{if(session)void destroyPdf(session.pdf)},[session])

  async function open(file:OpenedFile|undefined,request:number,failure?:ReadFailure){
    const job=current.current
    if(!job||seq.current!==request)return
    const signal=job.signal
    try{
      if(failure){setReadFailure(failure);return}
      if(!file)throw new Error('Could not read this file.')
      const {pages,scene,background,readonlyPages=[]}=await service.execute('editor-open',{buffer:file.bytes},{signal})
      signal.throwIfAborted()
      const pdf=await loadPdf(background??file.bytes,{stopAtErrors:true,onLoadingTask:task=>{
        signal.addEventListener('abort',()=>void task.destroy().catch(()=>{}),{once:true})
      }})
      if(signal.aborted||pdf.numPages!==pages.length){
        await destroyPdf(pdf)
        throw new Error('The reader and editor disagree about page count.')
      }
      setSession({file,pdf,pages,initial:scene??{page:0,id:newId(),objects:[]},restored:!!scene,readonlyPages})
    }catch(e){
      if(!signal.aborted){setError(message(e));setFailed(file??null)}
    }finally{
      if(current.current===job){current.current=null;setBusy(false)}
    }
  }
  if(session)return <Workspace session={session} close={close}/>
  return <section className="ed ed-start">
    <ModalDialog isOpen={!!readFailure} onClose={()=>setReadFailure(null)} title="Could not add files"
      description={<>
        <p>No files from this selection were added. These files could not be read.</p>
        <ul style={{overflowWrap:'anywhere',maxHeight:'30vh',overflowY:'auto',marginTop:'8px'}}>
          {readFailure?.names.map((name,i)=><li key={i}><bdi>{name}</bdi></li>)}
        </ul>
      </>}
      dismissOnBackdrop={false} showCloseButton={false}>
      <div style={{display:'flex',flexWrap:'wrap',gap:'8px',justifyContent:'flex-end',marginTop:'16px'}}>
        <button type="button" className="btn btn-secondary" onClick={()=>setReadFailure(null)}>Cancel import</button>
        <button type="button" className="btn btn-primary" onClick={()=>{setReadFailure(null);readFailure?.retry()}}>Try again</button>
      </div>
    </ModalDialog>
    <h1>PDF editor</h1>
    <p>Add up to two rectangles on one page. Reopen a saved PDF here to keep editing.</p>
    {busy?<div className="ed-row"><span role="status">Checking PDF…</span>
      <button onClick={()=>{current.current?.abort();current.current=null;setBusy(false)}}>Cancel</button></div>:
    <DropZone title="Open a PDF" ctaText="Choose PDF" subtitle="Local files up to 16 MiB and 50 pages"
      onFilesSelectedStart={files=>{
        setReadFailure(null);setFailed(null);setError('')
        if(files[0].size>inputLimit){setError('Choose a PDF up to 16 MiB.');return false}
        current.current?.abort()
        current.current=new AbortController()
        setBusy(true)
        return ++seq.current
      }}
      onFilesSelected={(files,id,failure)=>void open(files[0],id!,failure)} onFileRejected={setError}
      onMultipleRejected={()=>setError('Choose one PDF at a time.')}/>}
    {error&&<NoticeBanner variant="danger" role="alert" title="This file could not be opened for editing">{error}</NoticeBanner>}
    {failed&&<button onClick={()=>{
      if(getPlatformType()==='web'){
        if(!openPdfInNewTab(failed.bytes,failed.name))setError('Allow a new tab to view the original PDF.')
      }else viewer?.loadFile(failed)
    }}>View original PDF</button>}
  </section>
}

function Workspace({session,close}:{session:Session;close:()=>void}){
  const {file,pages,pdf,initial,restored,readonlyPages}=session
  const [state,dispatch]=useReducer(history,{past:[],current:initial,future:[]})
  const {current:scene}=state
  const [saved,setSaved]=useState(initial)
  const [selected,select]=useState(initial.objects[0]?.id??'')
  const [page,setPage]=useState(initial.page)
  const [zoom,setZoom]=useState(0)
  const [ready,setReady]=useState(false)
  const [error,setError]=useState('')
  const [notice,setNotice]=useState(restored?'Editable rectangles restored.':'')
  const [busy,setBusy]=useState<'checking'|'saving'|null>(null)
  const current=useRef<AbortController|null>(null)
  const dirty=scene!==saved
  const g=pages[page]
  const pageReadonly=readonlyPages.includes(page)
  const objects=scene.objects
  const item=objects.find(o=>o.id===selected)
  const locked=restored||!!objects.length
  useBlocker(()=>busy==='saving'||((dirty||!!busy)&&!confirmLoss()))
  useEffect(()=>()=>{current.current?.abort();current.current=null},[])
  useEffect(()=>{
    if(!dirty&&!busy)return
    const warn=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true}
    window.addEventListener('beforeunload',warn)
    return ()=>window.removeEventListener('beforeunload',warn)
  },[dirty,busy])

  function commit(next:Rectangle[]){
    setError('');setNotice('')
    dispatch({...scene,page,objects:next})
  }
  function add(){
    const fill=objects.some(o=>o.fill==='blue')?'orange':'blue'
    for(let y=16;y+height<=g.height;y+=height+12){
      for(let x=16;x+width<=g.width;x+=width+12){
        if(!fits(g,{x,y})||objects.some(o=>Math.abs(o.x-x)<width&&Math.abs(o.y-y)<height))continue
        const id=newId()
        commit([...objects,{id,x,y,fill}]);select(id)
        return
      }
    }
    setError('No clear space for a rectangle on this page.')
  }
  function move(id:string,p:Point){
    const prev=objects.find(o=>o.id===id)
    if(!prev)return
    const x=Math.round(p.x*1000)/1000,y=Math.round(p.y*1000)/1000
    if(x===prev.x&&y===prev.y)return
    if(!fits(g,{x,y})){setError('Stay inside the page and clear of links, annotations and fields.');return}
    commit(objects.map(o=>o.id===id?{...o,x,y}:o))
  }
  function remove(){
    const next=objects.filter(o=>o.id!==selected)
    commit(next);select(next[0]?.id??'')
  }
  function step(action:'undo'|'redo'){
    const target=action==='undo'?state.past.at(-1):state.future[0]
    if(!target)return
    if(page!==target.page){setReady(false);setPage(target.page)}
    dispatch(action);select(target.objects.find(o=>o.id===selected)?.id??target.objects[0]?.id??'')
    setError('');setNotice('')
  }
  async function save(plain:boolean){
    if(current.current||!ready)return
    const job=new AbortController()
    current.current=job
    setBusy('checking');setError('');setNotice('')
    try{
      const bytes=await service.execute('editor-save',{buffer:file.bytes,scene,plain},{signal:job.signal})
      job.signal.throwIfAborted()
      if(!platform.saveFile)throw new Error('File saving is unavailable.')
      setBusy('saving')
      const result=await platform.saveFile(bytes,file.name.replace(/\.pdf$/i,'')+(plain?'-plain.pdf':'-edited.pdf'),'application/pdf')
      if(job.signal.aborted)return
      if(!result?.saved){
        if(result?.outcome==='cancelled'){setNotice('Save cancelled. You can try again.');return}
        throw new Error(result?.message||'Could not save. Try again.')
      }
      if(result.outcome==='saved'||result.outcome==='replaced'){
        if(!plain)setSaved(scene)
        setNotice(result.cleanupWarning?.message||'PDF saved.')
      }else setNotice('Download started. Check your downloads before closing.')
    }catch(e){if(!job.signal.aborted)setError(message(e))}
    finally{if(current.current===job){setBusy(null);current.current=null}}
  }
  return <section className="ed" onKeyDown={e=>{
    if(busy||e.nativeEvent.isComposing||e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement)return
    const key=e.key.toLowerCase()
    if((e.ctrlKey||e.metaKey)&&(key==='z'||key==='y')){
      e.preventDefault();step(key==='y'||e.shiftKey?'redo':'undo')
    }else if(item&&ready){
      const delta=e.shiftKey?10:1
      if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){
        e.preventDefault()
        move(item.id,{x:item.x+delta*(Number(key==='arrowright')-Number(key==='arrowleft')),y:item.y+delta*(Number(key==='arrowdown')-Number(key==='arrowup'))})
      }
      if(e.key==='Delete'){e.preventDefault();remove()}
    }
  }}>
    <div className="ed-row ed-title">
      <h1>PDF editor</h1><span title={file.name}>{file.name}</span>
      <button disabled={!!busy} onClick={()=>{if(!dirty||confirmLoss())close()}}><X/>Close</button>
    </div>
    <div className="ed-grid">
      <div className="ed-stage">
        <div className="ed-row ed-tools">
          <select aria-label="Page" value={page} disabled={locked||!!busy} onChange={e=>{setReady(false);setError('');setPage(+e.target.value)}}>
            {pages.map((_,i)=><option value={i} key={i}>Page {i+1} of {pages.length}</option>)}
          </select>
          <select aria-label="Zoom" value={zoom} disabled={!!busy} onChange={e=>{setReady(false);setZoom(+e.target.value)}}>
            <option value="0">Fit width</option>
            {[.25,.5,1,1.375,2,4].map(z=><option key={z} value={z}>{z*100}%</option>)}
          </select>
          <button aria-label="Undo" title="Undo" disabled={!!busy||!state.past.length} onClick={()=>step('undo')}><Undo2/></button>
          <button aria-label="Redo" title="Redo" disabled={!!busy||!state.future.length} onClick={()=>step('redo')}><Redo2/></button>
        </div>
        <div inert={!!busy||!ready}>
          <PageSurface key={page+'-'+zoom} pdf={pdf} page={page} g={g} zoom={zoom} objects={objects}
            selected={selected} select={select} move={move} ready={setReady} error={setError}/>
        </div>
      </div>
      <aside>
        <div className="ed-panel" inert={!!busy}>
          <div className="ed-row"><h2>Rectangles</h2><span>{objects.length} / 2</span>
          <button disabled={!ready||objects.length>=2} onClick={add}><Plus/>Add rectangle</button></div>
          {objects.length===0?<p>Choose a page, then add a rectangle.</p>:<>
          <div className="ed-row">
            {objects.map((o,i)=><button key={o.id} aria-pressed={selected===o.id} onClick={()=>select(o.id)}>
              <i style={{background:colors[o.fill]}}/>Rectangle {i+1}</button>)}
          </div>
          {item?<form className="ed-row" key={item.id+'-'+item.x+'-'+item.y} onSubmit={e=>{
            e.preventDefault()
            const data=new FormData(e.currentTarget)
            move(item.id,{x:Number(data.get('x')),y:Number(data.get('y'))})
          }}>
            {(['x','y'] as const).map(axis=><label key={axis}>{axis.toUpperCase()} (pt)<input name={axis} required type="number" step="any" min="0" defaultValue={item[axis]}/></label>)}
            <button disabled={!ready}>Apply</button>
            <button type="button" aria-label="Delete rectangle" title="Delete rectangle" disabled={!ready} onClick={remove}><Trash2/></button>
          </form>:null}
          <p>Drag to move or use arrow keys. Hold Shift for 10 pt steps. Editing is limited to one page.</p></>}
        </div>
        {error&&<NoticeBanner role="alert" variant="danger" onDismiss={()=>setError('')}>{error}</NoticeBanner>}
        {pageReadonly&&<NoticeBanner role="status" variant="warning">This page has existing modification metadata. Editable saving is disabled; use Export plain PDF or choose another page.</NoticeBanner>}
        {notice&&<div role="status">{notice}</div>}
        <div className="ed-panel">
          {busy?<div className="ed-row"><span role="status">{busy==='checking'?'Checking output…':'Saving…'}</span>
            {busy==='checking'&&<button onClick={()=>{current.current?.abort();current.current=null;setBusy(null);setNotice('Save cancelled.')}}>Cancel</button>}</div>:<>
          <button className="ed-primary" disabled={!ready||pageReadonly||(!objects.length&&!restored)} onClick={()=>void save(false)}><Save/>Save PDF</button>
          <p>Reopen here to keep editing. Other PDF apps may remove editing information.</p>
          <button disabled={!ready||(!objects.length&&!restored)} onClick={()=>void save(true)}><Download/>Export plain PDF</button>
          <p>Removes InTabPDF editing data only. Original metadata and sensitive content may remain.</p></>}
        </div>
      </aside>
    </div>
  </section>
}
