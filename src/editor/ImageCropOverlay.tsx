import { useContext, useRef } from 'react';
import { ImageContext } from './imageContext';
import {
  applyCropHandleDelta,
  fullImageLocalRect,
  type CropHandle,
} from '../core/editor/imageCrop';
import { isDefaultCrop, type ImageCrop, type ImageObject } from '../core/editor/scene';

interface ImageCropOverlayProps {
  image: ImageObject;
  pendingCrop: ImageCrop;
  scale: number;
  onChange: (next: ImageCrop) => void;
}

const HANDLES: { id: CropHandle; lx: number; ly: number; label: string; cursor: string }[] = [
  { id: 'nw', lx: 0, ly: 0, label: 'Crop top-left corner', cursor: 'nwse-resize' },
  { id: 'n', lx: 0.5, ly: 0, label: 'Crop top edge', cursor: 'ns-resize' },
  { id: 'ne', lx: 1, ly: 0, label: 'Crop top-right corner', cursor: 'nesw-resize' },
  { id: 'e', lx: 1, ly: 0.5, label: 'Crop right edge', cursor: 'ew-resize' },
  { id: 'se', lx: 1, ly: 1, label: 'Crop bottom-right corner', cursor: 'nwse-resize' },
  { id: 's', lx: 0.5, ly: 1, label: 'Crop bottom edge', cursor: 'ns-resize' },
  { id: 'sw', lx: 0, ly: 1, label: 'Crop bottom-left corner', cursor: 'nesw-resize' },
  { id: 'w', lx: 0, ly: 0.5, label: 'Crop left edge', cursor: 'ew-resize' },
];

export default function ImageCropOverlay({
  image,
  pendingCrop,
  scale,
  onChange,
}: ImageCropOverlayProps) {
  const imageUrl = useContext(ImageContext).get(image.asset);
  const dragRef = useRef<{
    pointerId: number;
    handle: CropHandle;
    startClientX: number;
    startClientY: number;
    startCrop: ImageCrop;
    svg: SVGSVGElement | null;
    fw: number;
    fh: number;
  } | null>(null);

  const cx = image.x + image.width / 2;
  const cy = image.y + image.height / 2;
  const { fx, fy, fw, fh } = fullImageLocalRect(image);

  const cropX = fx + pendingCrop.left * fw;
  const cropY = fy + pendingCrop.top * fh;
  const cropW = Math.max(1, fw * (1 - pendingCrop.left - pendingCrop.right));
  const cropH = Math.max(1, fh * (1 - pendingCrop.top - pendingCrop.bottom));

  const handleSize = Math.max(6, 10 / Math.max(scale, 0.25));
  const hitRadius = Math.max(10, 18 / Math.max(scale, 0.25));

  const startDrag = (handle: CropHandle, e: React.PointerEvent<SVGGElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const target = e.currentTarget;
    target.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCrop: { ...pendingCrop },
      svg: target.ownerSVGElement,
      fw,
      fh,
    };
  };

  const moveDrag = (e: React.PointerEvent<SVGGElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();

    let dxPdf = (e.clientX - d.startClientX) / Math.max(scale, 0.01);
    let dyPdf = (e.clientY - d.startClientY) / Math.max(scale, 0.01);
    const ctm = d.svg?.getScreenCTM();
    if (ctm) {
      const inv = ctm.inverse();
      dxPdf = (e.clientX - d.startClientX) * inv.a + (e.clientY - d.startClientY) * inv.c;
      dyPdf = (e.clientX - d.startClientX) * inv.b + (e.clientY - d.startClientY) * inv.d;
    }

    const rad = (-image.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const dxLocal = dxPdf * cos - dyPdf * sin;
    const dyLocal = dxPdf * sin + dyPdf * cos;

    const next = applyCropHandleDelta(d.startCrop, d.handle, dxLocal, dyLocal, d.fw, d.fh);
    onChange(next);
  };

  const endDrag = (e: React.PointerEvent<SVGGElement>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    } catch {
      // ignore if already released
    }
    dragRef.current = null;
  };

  const clipId = `ed-crop-preview-${image.id}`;
  const isUnchanged = isDefaultCrop(pendingCrop);

  return (
    <g
      className="ed-crop-overlay"
      data-crop-overlay={image.id}
      transform={`translate(${cx} ${cy}) rotate(${image.rotation})`}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <defs>
        <clipPath id={clipId}>
          <rect x={cropX} y={cropY} width={cropW} height={cropH} />
        </clipPath>
      </defs>

      {/* Full original image dimmed behind mask */}
      {imageUrl && (
        <>
          <image
            href={imageUrl}
            x={fx}
            y={fy}
            width={fw}
            height={fh}
            opacity={image.opacity * 0.4}
            preserveAspectRatio="none"
            pointerEvents="none"
          />
          <image
            href={imageUrl}
            x={fx}
            y={fy}
            width={fw}
            height={fh}
            opacity={image.opacity}
            clipPath={`url(#${clipId})`}
            preserveAspectRatio="none"
            pointerEvents="none"
          />
        </>
      )}

      {/* Dimmed regions outside the crop box */}
      {!isUnchanged && (
        <g fill="rgba(15, 23, 42, 0.48)" pointerEvents="none">
          <rect x={fx} y={fy} width={fw} height={Math.max(0, cropY - fy)} />
          <rect x={fx} y={cropY + cropH} width={fw} height={Math.max(0, fy + fh - (cropY + cropH))} />
          <rect x={fx} y={cropY} width={Math.max(0, cropX - fx)} height={cropH} />
          <rect x={cropX + cropW} y={cropY} width={Math.max(0, fx + fw - (cropX + cropW))} height={cropH} />
        </g>
      )}

      {/* Outer full-image reference border */}
      <rect
        x={fx}
        y={fy}
        width={fw}
        height={fh}
        fill="none"
        stroke="rgba(255, 255, 255, 0.65)"
        strokeDasharray="4 3"
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
        pointerEvents="none"
      />

      {/* Active crop frame */}
      <rect
        data-crop-frame="true"
        x={cropX}
        y={cropY}
        width={cropW}
        height={cropH}
        fill="none"
        stroke="var(--accent, #2556cb)"
        strokeWidth={2}
        vectorEffect="non-scaling-stroke"
        pointerEvents="none"
      />

      {/* Four corners + four edges */}
      {HANDLES.map((h) => {
        const hx = cropX + h.lx * cropW;
        const hy = cropY + h.ly * cropH;
        const isCorner = h.id.length === 2;
        const w = isCorner ? handleSize : h.id === 'n' || h.id === 's' ? handleSize * 1.8 : handleSize * 0.7;
        const ht = isCorner ? handleSize : h.id === 'e' || h.id === 'w' ? handleSize * 1.8 : handleSize * 0.7;
        return (
          <g
            key={h.id}
            data-crop-handle={h.id}
            role="button"
            aria-label={h.label}
            style={{ cursor: h.cursor, touchAction: 'none' }}
            onPointerDown={(e) => startDrag(h.id, e)}
            onPointerMove={moveDrag}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            <circle cx={hx} cy={hy} r={hitRadius} fill="transparent" />
            <rect
              x={hx - w / 2}
              y={hy - ht / 2}
              width={w}
              height={ht}
              rx={1.5 / Math.max(scale, 0.25)}
              fill="#ffffff"
              stroke="var(--accent, #2556cb)"
              strokeWidth={1.75}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        );
      })}
    </g>
  );
}
