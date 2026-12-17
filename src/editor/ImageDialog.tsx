import { useRef, useState, useEffect } from 'react'
import ModalDialog from '../components/ModalDialog'
import { startSignature, typedSignature } from '../tools/modules/signatureCanvas'
import { canvasBlob, importImage } from './imageImport'
import type { ImageAsset } from '../core/editor/assets'

type Props = { signature: boolean; replace: boolean; onClose: () => void; onInsert: (a: ImageAsset) => void }

export default function ImageDialog({ signature, replace, onClose, onInsert }: Props) {
  const pad = useRef<HTMLCanvasElement>(null)
  const active = useRef<number | null>(null)
  const [drawn, setDrawn] = useState(false)
  const [typed, setTyped] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  async function insert(blob: Blob | Promise<Blob>) {
    if (pending) return
    setPending(true)
    setError('')
    try {
      const image = await importImage(await blob)
      if (live.current) onInsert(image)
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : 'Cannot use this image.')
    } finally {
      if (live.current) setPending(false)
    }
  }
  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const c = e.currentTarget,
      r = c.getBoundingClientRect()
    return [((e.clientX - r.left) * c.width) / r.width, ((e.clientY - r.top) * c.height) / r.height] as const
  }
  return (
    <ModalDialog
      isOpen
      title={replace ? 'Replace image' : signature ? 'Visual signature' : 'Insert image'}
      description={
        signature
          ? 'A visible stamp only. No digital certificate or identity verification.'
          : 'PNG, JPEG or WebP · up to 8 MiB and 6 megapixels. Images stay on this device.'
      }
      onClose={onClose}
    >
      <fieldset
        disabled={pending}
        className="ed-media"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          const f = e.dataTransfer.files[0]
          if (f) void insert(f)
        }}
        onPaste={(e) => {
          const f = e.clipboardData.files[0]
          if (f) {
            e.preventDefault()
            void insert(f)
          }
        }}
      >
        <label>
          Choose or drop {signature ? 'a signature image' : 'an image'}
          <input
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(e) => {
              const f = e.target.files?.[0]
              e.target.value = ''
              if (f) void insert(f)
            }}
          />
        </label>
        {signature && (
          <>
            <canvas
              ref={pad}
              width={600}
              height={180}
              aria-label="Draw signature"
              onPointerDown={(e) => {
                if (!e.isPrimary || e.button !== 0) return
                active.current = e.pointerId
                e.currentTarget.setPointerCapture(e.pointerId)
                startSignature(e.currentTarget.getContext('2d')!, ...point(e))
              }}
              onPointerMove={(e) => {
                if (e.pointerId !== active.current) return
                const ctx = e.currentTarget.getContext('2d')!
                ctx.lineTo(...point(e))
                ctx.stroke()
                setDrawn(true)
              }}
              onLostPointerCapture={() => {
                active.current = null
              }}
            />
            <div>
              <button
                className="btn btn-secondary"
                type="button"
                onClick={() => {
                  pad.current?.getContext('2d')?.clearRect(0, 0, 600, 180)
                  setDrawn(false)
                }}
              >
                Clear
              </button>
              <button
                className="btn btn-primary"
                disabled={!drawn}
                type="button"
                onClick={() => void insert(canvasBlob(pad.current!))}
              >
                Insert drawing
              </button>
            </div>
            <label>
              Type a signature
              <input maxLength={40} value={typed} onChange={(e) => setTyped(e.target.value)} />
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={!typed.trim()}
              onClick={() => {
                const c = typedSignature(typed)
                if (
                  !c ||
                  !/^[\x20-\x7e]+$/.test(typed) ||
                  c.getContext('2d')!.measureText(typed.trim()).width > 375
                ) {
                  setError('Use a shorter Latin name, draw or import your signature.')
                  return
                }
                void insert(canvasBlob(c))
              }}
            >
              Insert typed signature
            </button>
          </>
        )}
        {pending && <span role="status">Preparing image…</span>}
        {error && <span role="alert">{error}</span>}
      </fieldset>
    </ModalDialog>
  )
}
