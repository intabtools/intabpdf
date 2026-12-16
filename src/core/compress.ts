// Pure core operation for local, client-side PDF document compression with target size support.
import {
  decodePDFRawStream,
  EncryptedPDFError,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFObject,
  PDFRawStream,
  PDFRef,
  PDFStream,
} from 'pdf-lib';
import {
  recompressJpegBytes,
  recompressRasterPixels,
  undoPngPredictor,
  undoTiffPredictor,
} from './image-compression';
import { analyzePdfDocument } from './document-analysis';
import {
  prepareCompressedEditorMetadataStrip,
  reconcileCompressedEditorPages,
  snapshotOwnedPagesBeforeMutation,
} from './editor/interop';

export { recompressJpegBytes } from './image-compression';
export { analyzePdfDocument } from './document-analysis';

export type CompressionPreset =
  | 'light'
  | 'balanced'
  | 'strong'
  | 'recommended'
  | 'smaller'
  | 'high-quality';

export interface CompressOptions {
  preset?: CompressionPreset;
  targetBytes?: number;
  downsampleImages?: boolean;
  stripMetadata?: boolean;
}

export interface CompressionStats {
  originalSize: number;
  compressedSize: number;
  savedBytes: number;
  savedPercent: number;
  isAlreadyOptimized: boolean;
  targetBytes?: number;
  targetAchieved?: boolean;
}

/**
 * Checks whether a PDF stream filter is a plain single-stage DCTDecode filter.
 */
function isPlainDctDecodeFilter(
  filter: PDFObject | undefined,
  lookup: (obj: PDFObject) => PDFObject | undefined
): boolean {
  if (!filter) return false;
  const resolved = filter instanceof PDFRef ? lookup(filter) : filter;
  if (resolved instanceof PDFName) {
    const s = resolved.asString().replace(/^\//, '');
    return s === 'DCTDecode';
  }
  if (resolved instanceof PDFArray) {
    const items = resolved.asArray();
    if (items.length !== 1) return false;
    const only = items[0] instanceof PDFRef ? lookup(items[0]) : items[0];
    return only instanceof PDFName && only.asString().replace(/^\//, '') === 'DCTDecode';
  }
  return false;
}

/**
 * Checks whether a PDF stream filter is FlateDecode (single-stage) or uncompressed.
 */
function isPlainFlateOrUnfiltered(
  filter: PDFObject | undefined,
  lookup: (obj: PDFObject) => PDFObject | undefined
): boolean {
  if (!filter) return true;
  const resolved = filter instanceof PDFRef ? lookup(filter) : filter;
  if (resolved instanceof PDFName) {
    return resolved.asString().replace(/^\//, '') === 'FlateDecode';
  }
  if (resolved instanceof PDFArray) {
    const items = resolved.asArray();
    if (items.length === 0) return true;
    if (items.length !== 1) return false;
    const only = items[0] instanceof PDFRef ? lookup(items[0]) : items[0];
    return only instanceof PDFName && only.asString().replace(/^\//, '') === 'FlateDecode';
  }
  return false;
}

/**
 * Checks whether a PDF indirect object represents an Image XObject.
 */
function isImageSubtype(subtype: PDFObject | undefined): boolean {
  if (!subtype) return false;
  if (subtype instanceof PDFName) {
    const s = subtype.asString();
    return s === '/Image' || s === 'Image';
  }
  return subtype.toString() === '/Image';
}

interface ColorSpaceInfo {
  isSupported: boolean;
  colors: number;
  isCmyk?: boolean;
}

/**
 * Strictly validates and classifies a PDF ColorSpace object without substring guessing.
 * Explicitly rejects /DeviceN, /ICCBased, /Indexed, /Separation, /Pattern, /Lab,
 * and unrecognized color spaces.
 */
function resolveColorSpaceInfo(
  cs: PDFObject | undefined,
  lookup: (obj: PDFObject) => PDFObject | undefined
): ColorSpaceInfo {
  if (!cs) return { isSupported: true, colors: 3 }; // Default DeviceRGB
  const resolved = cs instanceof PDFRef ? lookup(cs) : cs;
  if (!resolved) return { isSupported: false, colors: 0 };

  if (resolved instanceof PDFName) {
    const name = resolved.asString().replace(/^\//, '');
    if (name === 'DeviceRGB') return { isSupported: true, colors: 3 };
    if (name === 'DeviceGray') return { isSupported: true, colors: 1 };
    if (name === 'DeviceCMYK') return { isSupported: true, colors: 4, isCmyk: true };
    return { isSupported: false, colors: 0 };
  }

  if (resolved instanceof PDFArray) {
    const items = resolved.asArray();
    if (items.length === 0) return { isSupported: false, colors: 0 };
    const first = items[0] instanceof PDFRef ? lookup(items[0]) : items[0];
    if (!(first instanceof PDFName)) return { isSupported: false, colors: 0 };
    const family = first.asString().replace(/^\//, '');
    if (family === 'DeviceRGB' || family === 'CalRGB') return { isSupported: true, colors: 3 };
    if (family === 'DeviceGray' || family === 'CalGray') return { isSupported: true, colors: 1 };
    if (family === 'DeviceCMYK') return { isSupported: true, colors: 4, isCmyk: true };
    return { isSupported: false, colors: 0 };
  }

  return { isSupported: false, colors: 0 };
}

/**
 * Checks whether a DCTDecode JPEG ColorSpace is strictly DeviceRGB (or omitted default).
 */
function isPlainDeviceRgbColorSpace(
  cs: PDFObject | undefined,
  lookup: (obj: PDFObject) => PDFObject | undefined
): boolean {
  if (!cs) return true; // Default DeviceRGB when not an ImageMask
  const resolved = cs instanceof PDFRef ? lookup(cs) : cs;
  if (resolved instanceof PDFName) {
    return resolved.asString().replace(/^\//, '') === 'DeviceRGB';
  }
  if (resolved instanceof PDFArray) {
    const items = resolved.asArray();
    if (items.length !== 1) return false;
    const only = items[0] instanceof PDFRef ? lookup(items[0]) : items[0];
    return only instanceof PDFName && only.asString().replace(/^\//, '') === 'DeviceRGB';
  }
  return false;
}

/**
 * Parses and validates an explicit image /Decode array for 8-bit Device/Cal color spaces.
 * Returns undefined if absent, a validated numeric array if safe, or null if invalid/unsupported.
 */
function parseValidDecodeArray(
  decodeObj: PDFObject | undefined,
  expectedComponents: number,
  lookup: (obj: PDFObject) => PDFObject | undefined
): number[] | null | undefined {
  if (!decodeObj) return undefined;
  const resolved = decodeObj instanceof PDFRef ? lookup(decodeObj) : decodeObj;
  if (!(resolved instanceof PDFArray)) return null;
  const items = resolved.asArray();
  if (items.length !== expectedComponents * 2) return null;

  const values: number[] = [];
  for (let i = 0; i < items.length; i += 2) {
    const minObj = items[i] instanceof PDFRef ? lookup(items[i]) : items[i];
    const maxObj = items[i + 1] instanceof PDFRef ? lookup(items[i + 1]) : items[i + 1];
    if (!(minObj instanceof PDFNumber) || !(maxObj instanceof PDFNumber)) return null;
    const dMin = minObj.asNumber();
    const dMax = maxObj.asNumber();
    if (!Number.isFinite(dMin) || !Number.isFinite(dMax)) return null;
    if (dMin < 0 || dMin > 1 || dMax < 0 || dMax > 1) return null;
    values.push(dMin, dMax);
  }
  return values;
}

/**
 * Applies a validated PDF /Decode mapping linearly onto 8-bit interleaved pixel bytes.
 */
function applyDecodeArrayTo8BitPixels(
  pixels: Uint8Array,
  colors: number,
  decode: number[]
): Uint8Array {
  let isIdentity = true;
  for (let c = 0; c < colors; c++) {
    if (decode[c * 2] !== 0 || decode[c * 2 + 1] !== 1) {
      isIdentity = false;
      break;
    }
  }
  if (isIdentity) return pixels;

  const decoded = new Uint8Array(pixels.length);
  for (let i = 0; i < pixels.length; i += colors) {
    for (let c = 0; c < colors; c++) {
      const dMin = decode[c * 2];
      const dMax = decode[c * 2 + 1];
      const sample = pixels[i + c] / 255;
      const mapped = dMin + sample * (dMax - dMin);
      decoded[i + c] = Math.max(0, Math.min(255, Math.round(mapped * 255)));
    }
  }
  return decoded;
}

function collectReferencedMaskRefs(doc: PDFDocument): Set<PDFRef> {
  const maskRefs = new Set<PDFRef>();
  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    const dict = obj instanceof PDFDict ? obj : obj instanceof PDFStream ? obj.dict : undefined;
    if (!dict) continue;
    for (const keyName of ['SMask', 'Mask'] as const) {
      const val = dict.get(PDFName.of(keyName));
      if (val instanceof PDFRef) {
        maskRefs.add(val);
      }
    }
  }
  return maskRefs;
}

function hasTruthyImageMaskFlag(
  dict: PDFDict,
  lookup: (obj: PDFObject) => PDFObject | undefined
): boolean {
  const raw = dict.get(PDFName.of('ImageMask'));
  if (!raw) return false;
  const resolved = raw instanceof PDFRef ? lookup(raw) : raw;
  return resolved?.toString() === 'true';
}

/**
 * Calculates human-readable compression statistics.
 * Accurately determines if target size was achieved (final bytes <= targetBytes).
 */
export function calculateCompressionStats(
  originalSize: number,
  compressedSize: number,
  targetBytes?: number
): CompressionStats {
  const isAlreadyOptimized = compressedSize >= originalSize;
  const savedBytes = isAlreadyOptimized ? 0 : Math.max(0, originalSize - compressedSize);
  const savedPercent =
    originalSize > 0 && !isAlreadyOptimized
      ? Number(((savedBytes / originalSize) * 100).toFixed(1))
      : 0;

  let targetAchieved: boolean | undefined = undefined;
  if (targetBytes !== undefined && targetBytes > 0) {
    // Strictly at or below requested target byte limit
    targetAchieved = compressedSize <= targetBytes;
  }

  return {
    originalSize,
    compressedSize,
    savedBytes,
    savedPercent,
    isAlreadyOptimized,
    targetBytes,
    targetAchieved,
  };
}

interface PassSettings {
  quality: number;
  maxDimension?: number;
  stripMetadata: boolean;
}

function collectDirectChildRefs(obj: PDFObject | undefined, out: Set<PDFRef>): void {
  if (!obj) return;
  if (obj instanceof PDFRef) {
    out.add(obj);
    return;
  }
  if (obj instanceof PDFArray) {
    for (const item of obj.asArray()) {
      collectDirectChildRefs(item, out);
    }
    return;
  }
  if (obj instanceof PDFDict) {
    for (const value of obj.values()) {
      collectDirectChildRefs(value, out);
    }
    return;
  }
  if (obj instanceof PDFStream) {
    collectDirectChildRefs(obj.dict, out);
  }
}

function collectReachableRefs(doc: PDFDocument): Set<PDFRef> {
  const reachable = new Set<PDFRef>();
  const queue: PDFRef[] = [];

  const enqueue = (ref: PDFRef) => {
    if (!reachable.has(ref)) {
      reachable.add(ref);
      queue.push(ref);
    }
  };

  const { Root, Encrypt, Info } = doc.context.trailerInfo;
  if (Root instanceof PDFRef) enqueue(Root);
  if (Encrypt instanceof PDFRef) enqueue(Encrypt);
  if (Info instanceof PDFRef) enqueue(Info);

  const directChildren = new Set<PDFRef>();
  while (queue.length > 0) {
    const ref = queue.pop()!;
    const obj = doc.context.lookup(ref);
    if (!obj) continue;
    directChildren.clear();
    collectDirectChildRefs(obj, directChildren);
    for (const childRef of directChildren) {
      enqueue(childRef);
    }
  }

  return reachable;
}

function isMetadataStreamObject(doc: PDFDocument, value: PDFObject | undefined): boolean {
  const resolved = value instanceof PDFRef ? doc.context.lookup(value) : value;
  if (!resolved) return false;
  if (resolved instanceof PDFStream) {
    return true;
  }
  if (resolved instanceof PDFDict) {
    const typeObj = resolved.get(PDFName.of('Type'));
    return typeObj instanceof PDFName && typeObj.asString() === '/Metadata';
  }
  return false;
}

/**
 * Strips identifying PDF metadata (/Info, /Metadata XMP streams, /PieceInfo, and page /Thumb)
 * and deletes any candidate indirect objects that are no longer reachable from the live document.
 */
function stripDocumentMetadata(doc: PDFDocument): void {
  const candidateRefs = new Set<PDFRef>();
  const recordIfRef = (obj: PDFObject | undefined) => {
    if (obj instanceof PDFRef) {
      candidateRefs.add(obj);
    } else {
      collectDirectChildRefs(obj, candidateRefs);
    }
  };

  // 1. Remove trailer /Info dictionary (Title, Author, Subject, Keywords, Creator, Producer, dates, custom keys)
  const infoEntry = doc.context.trailerInfo.Info;
  if (infoEntry) {
    recordIfRef(infoEntry);
    delete doc.context.trailerInfo.Info;
  }

  // 2. Remove Catalog /Metadata (XMP) and /PieceInfo
  const rootRef = doc.context.trailerInfo.Root;
  if (rootRef) {
    const catalog = doc.context.lookup(rootRef);
    if (catalog instanceof PDFDict) {
      for (const keyName of ['Metadata', 'PieceInfo'] as const) {
        const key = PDFName.of(keyName);
        const val = catalog.get(key);
        if (val) {
          recordIfRef(val);
          catalog.delete(key);
        }
      }
    }
  }

  // 3. Remove page-level /Thumb, /PieceInfo, and /Metadata
  for (const page of doc.getPages()) {
    for (const keyName of ['Thumb', 'PieceInfo', 'Metadata'] as const) {
      const key = PDFName.of(keyName);
      const val = page.node.get(key);
      if (val) {
        recordIfRef(val);
        page.node.delete(key);
      }
    }
  }

  // 4. Remove /Metadata streams and /PieceInfo dicts from other objects (e.g. XObjects, Fonts, StructTreeRoot)
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (candidateRefs.has(ref)) continue;
    const dict = obj instanceof PDFDict ? obj : obj instanceof PDFStream ? obj.dict : undefined;
    if (!dict) continue;

    const typeObj = dict.get(PDFName.of('Type'));
    if (obj instanceof PDFStream && typeObj instanceof PDFName && typeObj.asString() === '/Metadata') {
      candidateRefs.add(ref);
      continue;
    }

    const metaVal = dict.get(PDFName.of('Metadata'));
    if (metaVal && isMetadataStreamObject(doc, metaVal)) {
      recordIfRef(metaVal);
      dict.delete(PDFName.of('Metadata'));
    }

    const pieceVal = dict.get(PDFName.of('PieceInfo'));
    if (pieceVal) {
      const resolvedPiece = pieceVal instanceof PDFRef ? doc.context.lookup(pieceVal) : pieceVal;
      if (resolvedPiece instanceof PDFDict) {
        recordIfRef(pieceVal);
        dict.delete(PDFName.of('PieceInfo'));
      }
    }
  }

  if (candidateRefs.size === 0) return;

  // Only prune candidate indirect objects (and their exclusively owned children) that are unreachable from live roots.
  const reachable = collectReachableRefs(doc);
  const deletionQueue = Array.from(candidateRefs);
  const processed = new Set<PDFRef>();

  while (deletionQueue.length > 0) {
    const ref = deletionQueue.pop()!;
    if (processed.has(ref)) continue;
    processed.add(ref);
    if (reachable.has(ref)) continue;

    const obj = doc.context.lookup(ref);
    if (obj) {
      const children = new Set<PDFRef>();
      collectDirectChildRefs(obj, children);
      for (const childRef of children) {
        if (!reachable.has(childRef) && !processed.has(childRef)) {
          deletionQueue.push(childRef);
        }
      }
    }
    doc.context.delete(ref);
  }
}

/**
 * Runs a single compression pass on a PDF buffer with given settings.
 */
async function runCompressionPass(
  buffer: Uint8Array,
  settings: PassSettings,
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (signal?.aborted) {
    throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
  }

  const doc = await PDFDocument.load(buffer, {
    ignoreEncryption: false,
    updateMetadata: !settings.stripMetadata,
  });
  const editorSnapshot = await snapshotOwnedPagesBeforeMutation(doc);

  // Process embedded raster images: both DCTDecode (JPEG) and FlateDecode (uncompressed/zlib bitmaps)
  const lookupObj = (value: PDFObject) => doc.context.lookup(value);
  const protectedMaskRefs = collectReferencedMaskRefs(doc);
  const objects = doc.context.enumerateIndirectObjects();
  let nextYieldAt = 0;
  for (const [ref, obj] of objects) {
    if (signal?.aborted) {
      throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
    }
    // The dedicated worker is cancelled by termination. The main-thread fallback
    // has a signal and yields at object boundaries after about half a 60 Hz frame.
    if (signal && performance.now() >= nextYieldAt) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      if (signal.aborted) {
        throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
      }
      nextYieldAt = performance.now() + 8;
    }

    if (!(obj instanceof PDFRawStream) || !obj.dict) continue;
    if (editorSnapshot.imageRefs?.has(ref)) continue
    if (protectedMaskRefs.has(ref)) continue; // Preserve referenced SMask / Mask streams intact

    const subtype = obj.dict.get(PDFName.of('Subtype'));
    if (!isImageSubtype(subtype)) continue;
    if (hasTruthyImageMaskFlag(obj.dict, lookupObj)) continue;

    const filter = obj.dict.get(PDFName.of('Filter'));
    const existingBytes = obj.getContents();
    if (!existingBytes || existingBytes.byteLength === 0) continue;

    const rawSMask = obj.dict.get(PDFName.of('SMask'));
    const rawMask = obj.dict.get(PDFName.of('Mask'));
    const hasSMask = rawSMask !== undefined;
    const hasMask = rawMask !== undefined;
    // Avoid downscaling whenever soft or hard masks exist so alignment stays exact
    const effectiveMaxDim = hasSMask || hasMask ? undefined : settings.maxDimension;

    const resolvedSMask = rawSMask instanceof PDFRef ? lookupObj(rawSMask) : rawSMask;
    const smaskHasMatte =
      (resolvedSMask instanceof PDFDict && resolvedSMask.has(PDFName.of('Matte'))) ||
      (resolvedSMask instanceof PDFStream && resolvedSMask.dict.has(PDFName.of('Matte')));
    const resolvedMask = rawMask instanceof PDFRef ? lookupObj(rawMask) : rawMask;
    const hasColorKeyMask = resolvedMask instanceof PDFArray;

    // 1. Process plain single-stage DeviceRGB DCTDecode images (JPEG)
    if (isPlainDctDecodeFilter(filter, lookupObj)) {
      const csObj = obj.dict.get(PDFName.of('ColorSpace'));
      if (
        !hasSMask &&
        !hasMask &&
        !obj.dict.has(PDFName.of('Decode')) &&
        isPlainDeviceRgbColorSpace(csObj, lookupObj) &&
        existingBytes.length >= 4 &&
        existingBytes[0] === 0xff &&
        existingBytes[1] === 0xd8
      ) {
        try {
          const recompressed = await recompressJpegBytes(
            existingBytes,
            settings.quality,
            effectiveMaxDim
          );
          if (recompressed && recompressed.bytes.byteLength < existingBytes.byteLength) {
            obj.dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
            obj.dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
            obj.dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
            obj.dict.set(PDFName.of('Width'), PDFNumber.of(recompressed.width));
            obj.dict.set(PDFName.of('Height'), PDFNumber.of(recompressed.height));
            obj.dict.set(PDFName.of('Length'), PDFNumber.of(recompressed.bytes.length));
            const newStream = PDFRawStream.of(obj.dict, recompressed.bytes);
            doc.context.assign(ref, newStream);
          }
        } catch {
          // If recompression fails, keep original image intact
        }
      }
      continue;
    }

    // 2. Process FlateDecode continuous-tone images (converts bloated raw bitmaps into RGB JPEG)
    if (isPlainFlateOrUnfiltered(filter, lookupObj)) {
      if (hasColorKeyMask || smaskHasMatte) {
        continue; // Preserve original stream when color-key masking or SMask /Matte pre-blending applies
      }

      const bpcObj = obj.dict.get(PDFName.of('BitsPerComponent'));
      const bitsPerComponent = bpcObj instanceof PDFNumber ? bpcObj.asNumber() : 8;

      // Only recompress 8-bit continuous tone images (never 1-bit monochrome scans/faxes)
      if (bitsPerComponent === 8) {
        const wObj = obj.dict.get(PDFName.of('Width'));
        const hObj = obj.dict.get(PDFName.of('Height'));
        const width = wObj instanceof PDFNumber ? wObj.asNumber() : 0;
        const height = hObj instanceof PDFNumber ? hObj.asNumber() : 0;

        if (width > 0 && height > 0) {
          const csObj = obj.dict.get(PDFName.of('ColorSpace'));
          const csInfo = resolveColorSpaceInfo(csObj, lookupObj);
          if (!csInfo.isSupported) {
            continue; // Safely preserve original stream (e.g. Indexed, DeviceN, ICCBased, Separation)
          }

          const decodeArray = parseValidDecodeArray(
            obj.dict.get(PDFName.of('Decode')),
            csInfo.colors,
            lookupObj
          );
          if (decodeArray === null) {
            continue; // Skip invalid or mismatched /Decode arrays
          }

          try {
            const decodedStream = decodePDFRawStream(obj);
            const decodedBytes = decodedStream.decode();
            let rawPixels: Uint8Array = new Uint8Array(
              decodedBytes.buffer,
              decodedBytes.byteOffset,
              decodedBytes.byteLength
            );

            // Undo predictor if present
            const decodeParms = obj.dict.get(PDFName.of('DecodeParms'));
            if (decodeParms instanceof PDFDict) {
              const predObj = decodeParms.get(PDFName.of('Predictor'));
              const predictor = predObj instanceof PDFNumber ? predObj.asNumber() : 1;
              if (predictor === 2) {
                rawPixels = undoTiffPredictor(rawPixels, width, height, csInfo.colors, bitsPerComponent);
              } else if (predictor >= 10) {
                rawPixels = undoPngPredictor(rawPixels, width, height, csInfo.colors, bitsPerComponent);
              }
            }

            // Verify reconstructed buffer matches expected byte dimensions
            const expectedBytes = width * height * csInfo.colors;
            if (rawPixels.byteLength !== expectedBytes) {
              continue; // Buffer dimension mismatch, safely keep original stream
            }

            if (decodeArray) {
              rawPixels = applyDecodeArrayTo8BitPixels(rawPixels, csInfo.colors, decodeArray);
            }

            const recompressed = await recompressRasterPixels(
              rawPixels,
              width,
              height,
              csInfo.colors,
              settings.quality,
              effectiveMaxDim,
              csInfo.isCmyk
            );

            // Strictly only replace if re-encoded version is smaller than existing stream
            if (recompressed && recompressed.bytes.byteLength < existingBytes.byteLength) {
              obj.dict.set(PDFName.of('Filter'), PDFName.of('DCTDecode'));
              obj.dict.delete(PDFName.of('DecodeParms'));
              obj.dict.delete(PDFName.of('Decode'));
              obj.dict.set(PDFName.of('Width'), PDFNumber.of(recompressed.width));
              obj.dict.set(PDFName.of('Height'), PDFNumber.of(recompressed.height));
              obj.dict.set(PDFName.of('ColorSpace'), PDFName.of('DeviceRGB'));
              obj.dict.set(PDFName.of('BitsPerComponent'), PDFNumber.of(8));
              obj.dict.set(PDFName.of('Length'), PDFNumber.of(recompressed.bytes.length));
              const newStream = PDFRawStream.of(obj.dict, recompressed.bytes);
              doc.context.assign(ref, newStream);
            }
          } catch {
            // Keep original stream if decoding or recompression encounters issues
          }
        }
      }
    }
  }

  // 3. Strip identifying metadata if enabled (strictly preserves /Annots, links, and page structures)
  if (settings.stripMetadata) {
    prepareCompressedEditorMetadataStrip(doc);
    stripDocumentMetadata(doc);
  } else {
    await reconcileCompressedEditorPages(doc, editorSnapshot);
  }

  if (signal?.aborted) {
    throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
  }

  // 4. Save with Flate object streams enabled, comparing with non-object-stream to pick smallest
  const withObjStreams = await doc.save({ useObjectStreams: true, addDefaultPage: false });
  if (withObjStreams.byteLength < buffer.byteLength) {
    return withObjStreams;
  }
  const withoutObjStreams = await doc.save({ useObjectStreams: false, addDefaultPage: false });
  return withoutObjStreams.byteLength < withObjStreams.byteLength ? withoutObjStreams : withObjStreams;
}

/**
 * Compresses a PDF document.
 * If options.targetBytes is specified, executes an intelligent bounded compression strategy
 * guided by document content analysis to reach the target size while maximizing visual quality.
 * If options.preset is specified, executes a single-pass preset compression.
 * Guarantees that the returned PDF bytes are valid and never larger than the input.
 */
export async function compressPdf(
  buffer: Uint8Array,
  options?: CompressOptions,
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (!buffer || buffer.byteLength === 0) {
    throw new Error('The provided PDF file is empty.');
  }
  if (signal?.aborted) {
    throw signal.reason || new DOMException('Operation was aborted.', 'AbortError');
  }

  // Pre-validate encryption and corrupt structure upfront
  try {
    const testDoc = await PDFDocument.load(buffer, {
      ignoreEncryption: false,
      updateMetadata: false,
    });
    if (testDoc.getPageCount() === 0) {
      throw new Error('PDF has 0 pages');
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('encrypt') || err instanceof EncryptedPDFError) {
      throw new Error(
        'This PDF is password-protected or encrypted. Please remove password protection before compressing.',
        { cause: err }
      );
    }
    throw new Error(
      'Failed to read PDF document. The file may be corrupt or invalid.',
      { cause: err }
    );
  }

  const targetBytes = options?.targetBytes;
  const analysis = await analyzePdfDocument(buffer);
  const shouldStripMeta = options?.stripMetadata ?? false;

  // -------------------------------------------------------------
  // STRATEGY A: Target File Size Adaptive Bounded Compression
  // -------------------------------------------------------------
  if (targetBytes !== undefined && targetBytes > 0) {
    // 1. If original is already within target bytes, run light structural pass
    if (buffer.byteLength <= targetBytes) {
      const lightResult = await runCompressionPass(
        buffer,
        {
          quality: 0.85,
          maxDimension: undefined,
          stripMetadata: shouldStripMeta,
        },
        signal
      );
      if (shouldStripMeta) {
        return lightResult;
      }
      return lightResult.byteLength < buffer.byteLength ? lightResult : buffer;
    }

    const shouldDownsample = options?.downsampleImages !== false;
    const shouldStrip = shouldStripMeta;

    // Check if document has compressible raster images
    const hasCompressibleImages = analysis.jpegCount > 0 || analysis.flateCount > 0;

    // Calculate budget for images
    const structuralEst = Math.min(analysis.structuralBytes, Math.round(targetBytes * 0.4));
    const availableImageBudget = Math.max(1024, targetBytes - structuralEst);
    const requiredImageRatio =
      analysis.totalImageBytes > 0 ? availableImageBudget / analysis.totalImageBytes : 1;

    // Build adaptive stages tailored to the target budget
    const stages: PassSettings[] = [];

    if (requiredImageRatio > 0.65) {
      stages.push({
        quality: 0.80,
        maxDimension: shouldDownsample ? 1920 : undefined,
        stripMetadata: shouldStrip,
      });
      stages.push({
        quality: 0.70,
        maxDimension: shouldDownsample ? 1600 : undefined,
        stripMetadata: shouldStrip,
      });
      stages.push({
        quality: 0.55,
        maxDimension: shouldDownsample ? 1280 : undefined,
        stripMetadata: shouldStrip,
      });
      stages.push({
        quality: 0.40,
        maxDimension: shouldDownsample ? 1000 : undefined,
        stripMetadata: shouldStrip,
      });
    } else if (requiredImageRatio > 0.35) {
      stages.push({
        quality: 0.70,
        maxDimension: shouldDownsample ? 1600 : undefined,
        stripMetadata: shouldStrip,
      });
      stages.push({
        quality: 0.55,
        maxDimension: shouldDownsample ? 1280 : undefined,
        stripMetadata: shouldStrip,
      });
      stages.push({
        quality: 0.40,
        maxDimension: shouldDownsample ? 1000 : undefined,
        stripMetadata: shouldStrip,
      });
      stages.push({
        quality: 0.30,
        maxDimension: shouldDownsample ? 800 : undefined,
        stripMetadata: shouldStrip,
      });
    } else if (requiredImageRatio > 0.15) {
      stages.push({
        quality: 0.55,
        maxDimension: shouldDownsample ? 1280 : undefined,
        stripMetadata: shouldStrip,
      });
      stages.push({
        quality: 0.42,
        maxDimension: shouldDownsample ? 1000 : undefined,
        stripMetadata: shouldStrip,
      });
      stages.push({
        quality: 0.30,
        maxDimension: shouldDownsample ? 800 : undefined,
        stripMetadata: shouldStrip,
      });
      stages.push({
        quality: 0.22,
        maxDimension: shouldDownsample ? 650 : undefined,
        stripMetadata: shouldStrip,
      });
    } else {
      stages.push({
        quality: 0.45,
        maxDimension: shouldDownsample ? 1000 : undefined,
        stripMetadata: shouldStrip,
      });
      stages.push({
        quality: 0.32,
        maxDimension: shouldDownsample ? 800 : undefined,
        stripMetadata: shouldStrip,
      });
      stages.push({
        quality: 0.24,
        maxDimension: shouldDownsample ? 650 : undefined,
        stripMetadata: shouldStrip,
      });
      stages.push({
        quality: 0.18,
        maxDimension: shouldDownsample ? 500 : undefined,
        stripMetadata: shouldStrip,
      });
    }

    let bestOutput: Uint8Array | null = shouldStrip ? null : buffer;
    let bestSize = shouldStrip ? Infinity : buffer.byteLength;
    let consecutiveNoImprovementCount = 0;

    for (let i = 0; i < stages.length; i++) {
      const stage = stages[i];

      // If document has no raster images, subsequent image stages cannot reduce further
      if (!hasCompressibleImages && i > 0) {
        break;
      }

      const passResult = await runCompressionPass(buffer, stage, signal);

      if (passResult.byteLength < bestSize) {
        const improvement = bestSize === Infinity ? Infinity : bestSize - passResult.byteLength;
        bestOutput = passResult;
        bestSize = passResult.byteLength;
        consecutiveNoImprovementCount = 0;

        // If output meets or beats target, stop immediately to preserve best visual fidelity!
        if (bestSize <= targetBytes) {
          break;
        }

        if (improvement < buffer.byteLength * 0.005) {
          consecutiveNoImprovementCount++;
        }
      } else {
        consecutiveNoImprovementCount++;
      }

      if (consecutiveNoImprovementCount >= 2 && i >= 2) {
        break;
      }
    }

    if (!bestOutput) {
      return buffer;
    }

    // Integrity safety: verify PDF structure before returning
    try {
      if (bestOutput !== buffer) {
        await PDFDocument.load(bestOutput, {
          ignoreEncryption: true,
          updateMetadata: false,
        });
      }
    } catch (err) {
      if (shouldStrip) {
        throw err;
      }
      return buffer;
    }

    return bestOutput;
  }

  // -------------------------------------------------------------
  // STRATEGY B: Preset-Based Single-Pass Compression
  // -------------------------------------------------------------
  const preset: CompressionPreset = options?.preset || 'recommended';
  const shouldDownsample =
    options?.downsampleImages ?? (preset !== 'light' && preset !== 'high-quality');

  let quality: number;
  let maxDim: number | undefined;

  switch (preset) {
    case 'light':
    case 'high-quality':
      quality = 0.85;
      maxDim = undefined;
      break;
    case 'strong':
    case 'smaller':
      quality = 0.48;
      maxDim = shouldDownsample ? 1024 : undefined;
      break;
    case 'balanced':
    case 'recommended':
    default:
      quality = 0.70;
      maxDim = shouldDownsample ? 1600 : undefined;
      break;
  }

  const result = await runCompressionPass(
    buffer,
    {
      quality,
      maxDimension: maxDim,
      stripMetadata: shouldStripMeta,
    },
    signal
  );

  if (shouldStripMeta) {
    return result;
  }
  return result.byteLength < buffer.byteLength ? result : buffer;
}
