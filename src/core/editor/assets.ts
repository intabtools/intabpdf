import { PDFDict, PDFName, PDFRawStream, PDFRef, type PDFDocument, type PDFPageLeaf } from 'pdf-lib'
import { check, type SceneObject } from './scene'
import { decode, digest } from './streams'

export type ImageAsset = {
  id: string
  width: number
  height: number
  rgb: Uint8Array
  alpha?: Uint8Array
  jpeg: boolean
}
export const maxImageBytes = 8 * 1024 * 1024
const name = PDFName.of
export const imageName = (id: string) => 'xxIT_I_' + id

export function checkDimensions(w: number, h: number) {
  check(
    Number.isInteger(w) &&
      Number.isInteger(h) &&
      w > 0 &&
      h > 0 &&
      w <= 8192 &&
      h <= 8192 &&
      w * h <= 6000000,
    'Choose an image up to 6 megapixels and 8,192 pixels per side.',
  )
}

export function checkAssetBudget(assets: ImageAsset[]) {
  let bytes = 0,
    pixels = 0
  for (const a of assets) {
    checkDimensions(a.width, a.height)
    bytes += a.rgb.length + (a.alpha?.length ?? 0)
    pixels += a.width * a.height
  }
  check(
    assets.length <= 64 && pixels <= 12000000 && bytes <= 48000000,
    'The image memory limit has been reached. Save and reopen or use smaller images.',
  )
}

export async function assetId(a: Omit<ImageAsset, 'id'>) {
  return digest(
    [a.width, a.height, a.jpeg, await digest(a.rgb), a.alpha && (await digest(a.alpha))].join(':'),
  )
}

export function imageIds(objects: SceneObject[]) {
  return new Set(objects.flatMap((o) => (o.type === 'image' ? [o.asset] : [])))
}

// Only baseline/progressive, 8-bit three-channel JPEG can pass through unchanged.
export function jpegSize(b: Uint8Array) {
  const v = new DataView(b.buffer, b.byteOffset, b.length)
  let offset = 2
  let preserve = true
  check(b[0] === 255 && b[1] === 216)
  while (offset + 9 < b.length && b[offset++] === 255) {
    while (b[offset] === 255) offset++
    const marker = b[offset++]
    const size = v.getUint16(offset)
    check(size >= 2 && offset + size <= b.length, 'Invalid JPEG header.')
    if (marker === 0xc0 || marker === 0xc2) {
      check(size >= 8 && b[offset + 2] === 8)
      return {
        width: v.getUint16(offset + 5),
        height: v.getUint16(offset + 3),
        preserve: preserve && b[offset + 7] === 3,
      }
    }
    if (marker === 0xda) break
    if (marker >= 0xe1 || marker === 0xfe) preserve = false
    offset += size
  }
  throw new Error('Unsupported JPEG image.')
}

function imageDict(width: number, height: number, mask = false) {
  return {
    Type: 'XObject',
    Subtype: 'Image',
    Width: width,
    Height: height,
    BitsPerComponent: 8,
    ColorSpace: mask ? 'DeviceGray' : 'DeviceRGB',
  }
}

// The PDF image and optional soft mask are the only binary copies. No data URLs
// or source-file attachments are written to PieceInfo.
export async function embedImage(doc: PDFDocument, a: ImageAsset) {
  checkDimensions(a.width, a.height)
  check((await assetId(a)) === a.id, 'Image data changed.')
  const c = doc.context
  const register = (s: PDFRawStream) => {
    s.updateDict()
    return c.register(s)
  }
  const d = imageDict(a.width, a.height)
  if (a.jpeg) {
    const size = jpegSize(a.rgb)
    check(
      size.preserve &&
        size.width === a.width &&
        size.height === a.height &&
        !a.alpha &&
        a.rgb.length <= maxImageBytes,
    )
    return register(c.stream(a.rgb, { ...d, Filter: 'DCTDecode' }))
  }
  check(a.rgb.length === a.width * a.height * 3 && (!a.alpha || a.alpha.length === a.width * a.height))
  const stream = c.flateStream(a.rgb, d)
  if (a.alpha)
    stream.dict.set(name('SMask'), register(c.flateStream(a.alpha, imageDict(a.width, a.height, true))))
  return register(stream)
}

export function changeImages(node: PDFPageLeaf, remove: Set<string>, add: Map<string, PDFRef>) {
  if (!remove.size && !add.size) return
  const c = node.context
  const res = node.Resources()?.clone() ?? PDFDict.withContext(c)
  const old = res.lookup(name('XObject'))
  check(!old || old instanceof PDFDict)
  const images = old?.clone() ?? PDFDict.withContext(c)
  for (const id of remove) images.delete(name(imageName(id)))
  for (const [id, ref] of add) {
    const key = name(imageName(id))
    check(!images.has(key), 'Conflicting image resource. Choose a different image.')
    images.set(key, ref)
  }
  if (images.keys().length) res.set(name('XObject'), images)
  else res.delete(name('XObject'))
  node.set(name('Resources'), res)
}

export class ImageReader {
  readonly assets = new Map<string, ImageAsset>()
  readonly edges = new Map<PDFRef, number>()
  private seen = new Map<PDFRef, string>()
  private decodedPixels = 0
  async read(node: PDFPageLeaf, objects: SceneObject[], program: string) {
    const images = node.Resources()?.lookup(name('XObject'))
    for (const id of imageIds(objects)) {
      check(images instanceof PDFDict && !program.includes(imageName(id)))
      const ref = images.get(name(imageName(id)))
      check(ref instanceof PDFRef)
      this.edges.set(ref, (this.edges.get(ref) ?? 0) + 1)
      if (this.seen.has(ref)) {
        check(this.seen.get(ref) === id)
        continue
      }
      this.seen.set(ref, id)
      const stream = node.context.lookup(ref)
      check(stream instanceof PDFRawStream)
      const width = Number(stream.dict.get(name('Width'))),
        height = Number(stream.dict.get(name('Height')))
      checkDimensions(width, height)
      this.decodedPixels += width * height
      check(this.decodedPixels <= 12000000 && this.seen.size <= 64, 'This PDF exceeds the image decoding limit.')
      const mask = stream.dict.get(name('SMask'))
      const jpeg = stream.dict.get(name('Filter')) === name('DCTDecode')
      const verify = (s: PDFRawStream, gray: boolean) => {
        const expected = { ...imageDict(width, height, gray), Filter: jpeg ? 'DCTDecode' : 'FlateDecode' }
        for (const [key, value] of Object.entries(expected)) {
          check(String(s.dict.get(name(key))) === (typeof value === 'string' ? '/' : '') + value)
        }
        check(s.dict.keys().length === Object.keys(expected).length + 1 + Number(!gray && !!mask))
      }
      verify(stream, false)
      let alpha
      if (mask) {
        check(!jpeg && mask instanceof PDFRef)
        this.edges.set(mask, (this.edges.get(mask) ?? 0) + 1)
        const s = node.context.lookup(mask)
        check(s instanceof PDFRawStream)
        verify(s, true)
        alpha = await decode(s, width * height + 65536)
        check(alpha.length === width * height)
      }
      const rgb = jpeg ? stream.contents : await decode(stream, width * height * 3 + 65536)
      if (jpeg) {
        const header = jpegSize(rgb)
        check(
          header.preserve &&
            rgb.length <= maxImageBytes &&
            header.width === width &&
            header.height === height,
        )
      } else check(rgb.length === width * height * 3)
      const asset = { id, width, height, rgb, alpha, jpeg }
      check((await assetId(asset)) === id, 'Image contents do not match the editing information.')
      this.assets.set(id, asset)
      checkAssetBudget([...this.assets.values()])
    }
  }
}
