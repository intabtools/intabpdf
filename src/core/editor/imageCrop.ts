import {
  check,
  cropVisibleSpan,
  isDefaultCrop,
  MIN_CROP_SPAN,
  normalizeCrop,
  type ImageCrop,
  type ImageObject,
} from './scene'
import { MIN_OBJECT_SIZE } from './geometry'
import { assetId, type ImageAsset } from './assets'

export type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

export const ZERO_CROP: ImageCrop = { left: 0, top: 0, right: 0, bottom: 0 }

export function effectiveCrop(crop?: ImageCrop): ImageCrop {
  return crop && !isDefaultCrop(crop) ? crop : ZERO_CROP
}

/**
 * Full uncropped image rectangle in object-local coordinates (origin at the object's center).
 */
export function fullImageLocalRect(obj: Pick<ImageObject, 'width' | 'height' | 'crop'>) {
  const crop = effectiveCrop(obj.crop)
  const { vw, vh } = cropVisibleSpan(crop)
  const fw = obj.width / vw
  const fh = obj.height / vh
  const fx = -obj.width / 2 - crop.left * fw
  const fy = -obj.height / 2 - crop.top * fh
  return { fx, fy, fw, fh, crop }
}

/**
 * Adjust normalized crop fractions for a drag delta expressed in image-local PDF points
 * (relative to the original full image frame `fw x fh`). Clamps all sides to [0, 1) and
 * enforces MIN_CROP_SPAN on both axes.
 */
export function applyCropHandleDelta(
  startCrop: ImageCrop,
  handle: CropHandle,
  dxLocal: number,
  dyLocal: number,
  fw: number,
  fh: number,
): ImageCrop {
  if (fw <= 0 || fh <= 0) return startCrop
  const dfx = dxLocal / fw
  const dfy = dyLocal / fh
  let { left, top, right, bottom } = startCrop

  if (handle.includes('w')) {
    left = Math.max(0, Math.min(1 - right - MIN_CROP_SPAN, left + dfx))
  }
  if (handle.includes('e')) {
    right = Math.max(0, Math.min(1 - left - MIN_CROP_SPAN, right - dfx))
  }
  if (handle.includes('n')) {
    top = Math.max(0, Math.min(1 - bottom - MIN_CROP_SPAN, top + dfy))
  }
  if (handle.includes('s')) {
    bottom = Math.max(0, Math.min(1 - top - MIN_CROP_SPAN, bottom - dfy))
  }

  return normalizeCrop({ left, top, right, bottom })
}

/**
 * Compute updated ImageObject geometry when committing a new crop relative to the object's
 * current state. Uncropped image pixels remain stationary in page space even when rotated.
 */
export function commitImageCrop(
  obj: ImageObject,
  nextCropRaw: ImageCrop,
): Pick<ImageObject, 'x' | 'y' | 'width' | 'height' | 'crop'> {
  const startCrop = effectiveCrop(obj.crop)
  const { fw, fh } = fullImageLocalRect(obj)
  const nextCrop = normalizeCrop(nextCropRaw)
  const { vw, vh } = cropVisibleSpan(nextCrop)

  const newW = Math.max(MIN_OBJECT_SIZE, fw * vw)
  const newH = Math.max(MIN_OBJECT_SIZE, fh * vh)

  // Local shift of the crop box center relative to the start crop box center.
  const startCxFrac = (startCrop.left + (1 - startCrop.right)) / 2
  const startCyFrac = (startCrop.top + (1 - startCrop.bottom)) / 2
  const nextCxFrac = (nextCrop.left + (1 - nextCrop.right)) / 2
  const nextCyFrac = (nextCrop.top + (1 - nextCrop.bottom)) / 2

  const dcxLocal = (nextCxFrac - startCxFrac) * fw
  const dcyLocal = (nextCyFrac - startCyFrac) * fh

  // Rotate local center shift into page space so the underlying photo never moves.
  const rad = (obj.rotation * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  const dcx = dcxLocal * cos - dcyLocal * sin
  const dcy = dcxLocal * sin + dcyLocal * cos

  const oldCx = obj.x + obj.width / 2
  const oldCy = obj.y + obj.height / 2
  const newCx = oldCx + dcx
  const newCy = oldCy + dcy

  return {
    x: newCx - newW / 2,
    y: newCy - newH / 2,
    width: newW,
    height: newH,
    crop: isDefaultCrop(nextCrop) ? undefined : nextCrop,
  }
}

/**
 * Restore the full uncropped image proportionally around the object's current center
 * without stretching.
 */
export function resetImageCrop(
  obj: ImageObject,
): Pick<ImageObject, 'x' | 'y' | 'width' | 'height' | 'crop'> {
  const { fw, fh } = fullImageLocalRect(obj)
  const cx = obj.x + obj.width / 2
  const cy = obj.y + obj.height / 2
  const newW = Math.max(MIN_OBJECT_SIZE, fw)
  const newH = Math.max(MIN_OBJECT_SIZE, fh)
  return {
    x: cx - newW / 2,
    y: cy - newH / 2,
    width: newW,
    height: newH,
    crop: undefined,
  }
}

/**
 * Compute integer pixel bounds inside an image asset for a normalized crop rectangle.
 */
export function cropPixelRect(width: number, height: number, crop: ImageCrop) {
  const x = Math.max(0, Math.min(width - 1, Math.round(crop.left * width)))
  const y = Math.max(0, Math.min(height - 1, Math.round(crop.top * height)))
  const x1 = Math.max(x + 1, Math.min(width, Math.round((1 - crop.right) * width)))
  const y1 = Math.max(y + 1, Math.min(height, Math.round((1 - crop.bottom) * height)))
  return { x, y, width: x1 - x, height: y1 - y }
}

/**
 * Extract only the visible cropped pixel region from an ImageAsset for plain PDF export.
 *
 * - For lossless RGB/alpha assets (`!asset.jpeg`), performs a pure bit-exact row copy
 *   preserving full resolution and transparency (`SMask`) with zero recompression.
 * - For JPEG assets (`asset.jpeg`), decodes once via `createImageBitmap` + canvas and
 *   outputs lossless RGB (`jpeg: false`) so no second lossy recompression occurs and no
 *   hidden cropped-out bytes remain.
 */
export async function materializeCroppedImageAsset(
  asset: ImageAsset,
  crop: ImageCrop,
): Promise<ImageAsset> {
  const rect = cropPixelRect(asset.width, asset.height, crop)
  if (!asset.jpeg) {
    const rgb = new Uint8Array(rect.width * rect.height * 3)
    const srcRowBytes = asset.width * 3
    const dstRowBytes = rect.width * 3
    for (let row = 0; row < rect.height; row++) {
      const srcStart = (rect.y + row) * srcRowBytes + rect.x * 3
      rgb.set(asset.rgb.subarray(srcStart, srcStart + dstRowBytes), row * dstRowBytes)
    }
    let alpha: Uint8Array | undefined
    if (asset.alpha) {
      alpha = new Uint8Array(rect.width * rect.height)
      for (let row = 0; row < rect.height; row++) {
        const srcStart = (rect.y + row) * asset.width + rect.x
        alpha.set(asset.alpha.subarray(srcStart, srcStart + rect.width), row * rect.width)
      }
    }
    const base: Omit<ImageAsset, 'id'> = {
      width: rect.width,
      height: rect.height,
      rgb,
      ...(alpha ? { alpha } : {}),
      jpeg: false,
    }
    return { ...base, id: await assetId(base) }
  }

  check(
    typeof createImageBitmap === 'function',
    'Cannot crop JPEG image for plain export in this environment.',
  )
  const blob = new Blob([asset.rgb as BlobPart], { type: 'image/jpeg' })
  const bitmap = await createImageBitmap(blob)
  try {
    const useOffscreen = typeof OffscreenCanvas !== 'undefined'
    const canvas = useOffscreen
      ? new OffscreenCanvas(rect.width, rect.height)
      : Object.assign(document.createElement('canvas'), { width: rect.width, height: rect.height })
    const ctx = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
    check(ctx, 'Could not initialize canvas for image cropping.')
    ctx.drawImage(bitmap, rect.x, rect.y, rect.width, rect.height, 0, 0, rect.width, rect.height)
    const rgba = ctx.getImageData(0, 0, rect.width, rect.height).data
    const rgb = new Uint8Array(rect.width * rect.height * 3)
    for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
      rgb[j] = rgba[i]
      rgb[j + 1] = rgba[i + 1]
      rgb[j + 2] = rgba[i + 2]
    }
    const base: Omit<ImageAsset, 'id'> = {
      width: rect.width,
      height: rect.height,
      rgb,
      jpeg: false,
    }
    return { ...base, id: await assetId(base) }
  } finally {
    bitmap.close?.()
  }
}
