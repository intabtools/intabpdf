import { assetId, checkDimensions, jpegSize, maxImageBytes, type ImageAsset } from '../core/editor/assets'
import { check } from '../core/editor/scene'

export function imageHeader(b: Uint8Array) {
  check(b.length >= 24 && b.length <= maxImageBytes, 'Choose a PNG, JPEG or WebP file up to 8 MiB.')
  const v = new DataView(b.buffer, b.byteOffset, b.length)
  const word = (i: number) => v.getUint32(i)
  if (word(0) === 0x89504e47 && word(4) === 0x0d0a1a0a && word(12) === 0x49484452) {
    return { width: word(16), height: word(20), type: 'image/png', preserve: false }
  }
  if (b[0] === 255 && b[1] === 216) return { ...jpegSize(b), type: 'image/jpeg' }
  if (word(0) === 0x52494646 && word(8) === 0x57454250 && b.length >= 30) {
    const tag = word(12)
    const u16 = (i: number) => v.getUint16(i, true)
    let width, height
    if (tag === 0x56503820) {
      width = u16(26) & 16383
      height = u16(28) & 16383
    } else if (tag === 0x5650384c) {
      const bits = v.getUint32(21, true)
      width = (bits & 16383) + 1
      height = ((bits >>> 14) & 16383) + 1
    } else {
      check(tag === 0x56503858 && !(b[20] & 2), 'Animated WebP is unsupported.')
      width = u16(24) + 65536 * b[26] + 1
      height = u16(27) + 65536 * b[29] + 1
    }
    return { width, height, type: 'image/webp', preserve: false }
  }
  throw new Error('Choose a PNG, JPEG or WebP image.')
}

export function canvasBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not prepare image.'))), 'image/png'),
  )
}

export async function importImage(file: Blob): Promise<ImageAsset> {
  check(file.size <= maxImageBytes, 'Choose an image up to 8 MiB.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const header = imageHeader(bytes)
  checkDimensions(header.width, header.height)
  // Never pass the picker MIME type or an arbitrary URL to an SVG element.
  const bitmap = await createImageBitmap(new Blob([bytes], { type: header.type })).catch(() => {
    throw new Error('This image could not be decoded.')
  })
  const canvas = document.createElement('canvas')
  try {
    const { width, height } = bitmap
    checkDimensions(width, height)
    check(width * height === header.width * header.height, 'Inconsistent image dimensions.')
    const jpeg = header.preserve && width === header.width
    let rgb: Uint8Array = bytes,
      alpha: Uint8Array | undefined
    if (!jpeg) {
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      check(ctx, 'Image decoding unavailable.')
      ctx.drawImage(bitmap, 0, 0)
      const data = ctx.getImageData(0, 0, width, height).data
      rgb = new Uint8Array(width * height * 3)
      for (let i = 0; i < width * height; i++) {
        rgb[3 * i] = data[4 * i]
        rgb[3 * i + 1] = data[4 * i + 1]
        rgb[3 * i + 2] = data[4 * i + 2]
        if (data[4 * i + 3] !== 255) {
          alpha ??= new Uint8Array(width * height).fill(255)
          alpha[i] = data[4 * i + 3]
        }
      }
    }
    const asset = { width, height, rgb, alpha, jpeg }
    return { ...asset, id: await assetId(asset) }
  } finally {
    bitmap.close()
    canvas.width = canvas.height = 0
  }
}

export async function imagePreview(a: ImageAsset) {
  if (a.jpeg) return new Blob([a.rgb.slice()], { type: 'image/jpeg' })
  const canvas = document.createElement('canvas')
  try {
    canvas.width = a.width
    canvas.height = a.height
    const ctx = canvas.getContext('2d')
    check(ctx, 'Image preview unavailable.')
    const data = ctx.createImageData(a.width, a.height)
    for (let i = 0; i < a.width * a.height; i++) {
      data.data[i * 4] = a.rgb[i * 3]
      data.data[i * 4 + 1] = a.rgb[i * 3 + 1]
      data.data[i * 4 + 2] = a.rgb[i * 3 + 2]
      data.data[i * 4 + 3] = a.alpha?.[i] ?? 255
    }
    ctx.putImageData(data, 0, 0)
    return await canvasBlob(canvas)
  } finally {
    canvas.width = canvas.height = 0
  }
}
