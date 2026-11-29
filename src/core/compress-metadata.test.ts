import { describe, expect, it, vi } from 'vitest';
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  PDFString,
} from 'pdf-lib';
import { compressPdf, type CompressionPreset } from './compress';
import { executeBatchCompression } from '../tools/modules/compress/batchCompress';
import { getToolById } from '../tools/registry';
import type { StagedFile } from '../tools/types';

function extractZipEntries(zipBytes: Uint8Array): { name: string; bytes: Uint8Array }[] {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder();
  const entries: { name: string; bytes: Uint8Array }[] = [];
  let pos = 0;

  while (pos + 4 <= zipBytes.byteLength) {
    const sig = view.getUint32(pos, true);
    if (sig !== 0x04034b50) break;
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    const dataSize = view.getUint32(pos + 18, true);
    const nameStart = pos + 30;
    const dataStart = nameStart + nameLen + extraLen;
    const name = decoder.decode(zipBytes.subarray(nameStart, nameStart + nameLen));
    const bytes = zipBytes.slice(dataStart, dataStart + dataSize);
    entries.push({ name, bytes });
    pos = dataStart + dataSize;
  }
  return entries;
}

/**
 * Recursively collects decoded text from all indirect objects (including objects unpacked
 * from compressed ObjStm streams and decoded stream payloads) for thorough structural inspection.
 */
function collectAllStructuralStrings(doc: PDFDocument): string[] {
  const collected: string[] = [];
  const latin1 = new TextDecoder('latin1');

  const visitObject = (obj: unknown) => {
    if (!obj) return;
    if (obj instanceof PDFString || obj instanceof PDFHexString) {
      collected.push(obj.decodeText());
      return;
    }
    if (obj instanceof PDFArray) {
      for (const item of obj.asArray()) {
        visitObject(item);
      }
      return;
    }
    if (obj instanceof PDFDict) {
      for (const [k, v] of obj.entries()) {
        collected.push(k.asString());
        visitObject(v);
      }
      return;
    }
    if (obj instanceof PDFRawStream) {
      visitObject(obj.dict);
      try {
        const decoded = decodePDFRawStream(obj).decode();
        collected.push(latin1.decode(decoded));
      } catch {
        collected.push(latin1.decode(obj.getContents()));
      }
      return;
    }
    if (obj instanceof PDFStream) {
      visitObject(obj.dict);
      collected.push(obj.getContentsString());
    }
  };

  for (const [, obj] of doc.context.enumerateIndirectObjects()) {
    visitObject(obj);
  }
  return collected;
}

async function createMetadataRichPdf(options?: { sharedThumbColorSpace?: boolean }): Promise<{
  bytes: Uint8Array;
  sharedCsRef?: PDFRef;
}> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle('Secret Audit Title');
  doc.setAuthor('Jane Confidential');
  doc.setSubject('Private Financial Subject');
  doc.setKeywords(['classified', 'internal-only']);
  doc.setCreator('CustomCreatorTool');
  doc.setProducer('CustomProducerSuite');
  doc.setCreationDate(new Date('2024-01-15T10:20:30Z'));
  doc.setModificationDate(new Date('2025-02-20T11:22:33Z'));

  // Add custom /Info entry
  const infoRef = doc.context.trailerInfo.Info;
  const infoDict = doc.context.lookup(infoRef, PDFDict);
  infoDict.set(PDFName.of('CustomSecretTag'), PDFHexString.fromText('TopSecretCustomValue'));

  const root = doc.context.lookup(doc.context.trailerInfo.Root, PDFDict);
  const xmpCatalog =
    '<?xpacket begin=""?><x:xmpmeta><dc:title>XMP Secret Catalog Title</dc:title><dc:creator>Jane XMP</dc:creator></x:xmpmeta><?xpacket end="w"?>';
  const catalogXmpRef = doc.context.register(
    doc.context.flateStream(xmpCatalog, { Type: 'Metadata', Subtype: 'XML' })
  );
  root.set(PDFName.of('Metadata'), catalogXmpRef);
  root.set(
    PDFName.of('PieceInfo'),
    doc.context.register(
      doc.context.obj({
        VendorApp: { Private: PDFHexString.fromText('CatalogPieceSecret') },
      })
    )
  );

  const page = doc.addPage([400, 600]);
  page.drawText('Document Body Text', { x: 50, y: 500, size: 12 });

  const xmpPage =
    '<?xpacket begin=""?><x:xmpmeta><dc:description>PageXmpSecret</dc:description></x:xmpmeta><?xpacket end="w"?>';
  page.node.set(
    PDFName.of('Metadata'),
    doc.context.register(doc.context.flateStream(xmpPage, { Type: 'Metadata', Subtype: 'XML' }))
  );
  page.node.set(
    PDFName.of('PieceInfo'),
    doc.context.register(
      doc.context.obj({
        PageApp: { Private: PDFHexString.fromText('PagePieceSecret') },
      })
    )
  );

  let sharedCsRef: PDFRef | undefined;
  if (options?.sharedThumbColorSpace) {
    sharedCsRef = doc.context.register(PDFName.of('DeviceGray'));
    const imgStream = doc.context.flateStream(new Uint8Array([120, 120, 120, 120]), {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 2,
      Height: 2,
      BitsPerComponent: 8,
      ColorSpace: sharedCsRef,
    });
    const imgRef = doc.context.register(imgStream);
    page.node.set(
      PDFName.of('Resources'),
      doc.context.obj({ XObject: { SharedImg: imgRef } })
    );
  }

  const thumbStream = doc.context.stream(new Uint8Array([10, 20, 30, 40]), {
    Type: 'XObject',
    Subtype: 'Image',
    Width: 2,
    Height: 2,
    BitsPerComponent: 8,
    ColorSpace: sharedCsRef ?? PDFName.of('DeviceGray'),
  });
  page.node.set(PDFName.of('Thumb'), doc.context.register(thumbStream));

  const bytes = await doc.save({ useObjectStreams: true });
  return { bytes, sharedCsRef };
}

async function createCompactMetadataPdf(): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle('Compact Secret Title');
  doc.setAuthor('Compact Secret Author');
  doc.setCreator('CompactCreator');
  doc.setProducer('CompactProducer');
  doc.setCreationDate(new Date('2024-06-01T00:00:00Z'));
  doc.setModificationDate(new Date('2024-06-02T00:00:00Z'));
  doc.addPage([200, 200]);
  return await doc.save({ useObjectStreams: true });
}

function assertMetadataStripped(outDoc: PDFDocument): void {
  expect(outDoc.context.trailerInfo.Info).toBeUndefined();
  expect(outDoc.getTitle()).toBeUndefined();
  expect(outDoc.getAuthor()).toBeUndefined();
  expect(outDoc.getSubject()).toBeUndefined();
  expect(outDoc.getKeywords()).toBeUndefined();
  expect(outDoc.getCreator()).toBeUndefined();
  expect(outDoc.getProducer()).toBeUndefined();
  expect(outDoc.getCreationDate()).toBeUndefined();
  expect(outDoc.getModificationDate()).toBeUndefined();

  const catalog = outDoc.context.lookup(outDoc.context.trailerInfo.Root, PDFDict);
  expect(catalog.has(PDFName.of('Metadata'))).toBe(false);
  expect(catalog.has(PDFName.of('PieceInfo'))).toBe(false);

  for (const page of outDoc.getPages()) {
    expect(page.node.has(PDFName.of('Thumb'))).toBe(false);
    expect(page.node.has(PDFName.of('PieceInfo'))).toBe(false);
    expect(page.node.has(PDFName.of('Metadata'))).toBe(false);
  }

  const allStrings = collectAllStructuralStrings(outDoc).join('\n');
  const forbiddenMarkers = [
    'Secret Audit Title',
    'Jane Confidential',
    'Private Financial Subject',
    'classified',
    'internal-only',
    'CustomCreatorTool',
    'CustomProducerSuite',
    'TopSecretCustomValue',
    'XMP Secret Catalog Title',
    'Jane XMP',
    'CatalogPieceSecret',
    'PageXmpSecret',
    'PagePieceSecret',
    'Compact Secret Title',
    'Compact Secret Author',
    'CompactCreator',
    'CompactProducer',
    'pdf-lib',
    'x:xmpmeta',
  ];
  for (const marker of forbiddenMarkers) {
    expect(allStrings).not.toContain(marker);
  }
}

describe('PDF Metadata Stripping Regression Suite', () => {
  it('removes Info dictionary, custom Info keys, XMP streams, PieceInfo, and Thumb when stripMetadata is true', async () => {
    const { bytes } = await createMetadataRichPdf({ sharedThumbColorSpace: true });

    const out = await compressPdf(bytes, { preset: 'recommended', stripMetadata: true });
    const outDoc = await PDFDocument.load(out, { updateMetadata: false });

    expect(outDoc.getPageCount()).toBe(1);
    assertMetadataStripped(outDoc);

    // Ensure shared resources referenced by live page images are preserved safely
    const page = outDoc.getPage(0);
    const resources = page.node.lookup(PDFName.of('Resources'), PDFDict);
    const xObjects = resources.lookup(PDFName.of('XObject'), PDFDict);
    const sharedImg = xObjects.lookup(PDFName.of('SharedImg'), PDFStream);
    expect(sharedImg.dict.lookup(PDFName.of('ColorSpace'))?.toString()).toBe('/DeviceGray');
  });

  it('never returns the unstripped original buffer when stripMetadata is true even if output is larger', async () => {
    const compact = await createCompactMetadataPdf();

    // Test preset path, targetBytes >= original path, and targetBytes < original path
    const outputs = [
      await compressPdf(compact, { preset: 'recommended', stripMetadata: true }),
      await compressPdf(compact, { preset: 'high-quality', stripMetadata: true }),
      await compressPdf(compact, { targetBytes: compact.byteLength + 10000, stripMetadata: true }),
      await compressPdf(compact, { targetBytes: 50, stripMetadata: true }),
    ];

    for (const out of outputs) {
      expect(Buffer.compare(out, compact)).not.toBe(0);
      const outDoc = await PDFDocument.load(out, { updateMetadata: false });
      assertMetadataStripped(outDoc);
    }
  });

  it('preserves existing metadata when stripMetadata is false', async () => {
    const { bytes } = await createMetadataRichPdf();

    const out = await compressPdf(bytes, { preset: 'recommended', stripMetadata: false });
    const outDoc = await PDFDocument.load(out, { updateMetadata: false });

    expect(outDoc.getTitle()).toBe('Secret Audit Title');
    expect(outDoc.getAuthor()).toBe('Jane Confidential');
    expect(outDoc.getSubject()).toBe('Private Financial Subject');
    expect(outDoc.getKeywords()).toBe('classified internal-only');
    expect(outDoc.getCreator()).toBe('CustomCreatorTool');

    const catalog = outDoc.context.lookup(outDoc.context.trailerInfo.Root, PDFDict);
    expect(catalog.has(PDFName.of('Metadata'))).toBe(true);
    expect(catalog.has(PDFName.of('PieceInfo'))).toBe(true);

    const page = outDoc.getPage(0);
    expect(page.node.has(PDFName.of('Thumb'))).toBe(true);
    expect(page.node.has(PDFName.of('PieceInfo'))).toBe(true);
    expect(page.node.has(PDFName.of('Metadata'))).toBe(true);
  });

  it('defaults stripMetadata consistently to false when omitted across presets, target-size, and UI definition', async () => {
    const compressTool = getToolById('compress');
    const stripOption = compressTool?.options.find((o) => o.id === 'strip-meta');
    expect(stripOption?.defaultValue).toBe(false);

    const { bytes } = await createMetadataRichPdf();
    const presets: CompressionPreset[] = [
      'light',
      'balanced',
      'strong',
      'recommended',
      'smaller',
      'high-quality',
    ];

    for (const preset of presets) {
      const out = await compressPdf(bytes, { preset });
      const outDoc = await PDFDocument.load(out, { updateMetadata: false });
      expect(outDoc.getAuthor()).toBe('Jane Confidential');
      expect(outDoc.getTitle()).toBe('Secret Audit Title');
      const catalog = outDoc.context.lookup(outDoc.context.trailerInfo.Root, PDFDict);
      expect(catalog.has(PDFName.of('Metadata'))).toBe(true);
    }

    // Both target-size paths (already <= target and > target) default to false when omitted
    const targetMetOut = await compressPdf(bytes, { targetBytes: bytes.byteLength + 10000 });
    expect((await PDFDocument.load(targetMetOut, { updateMetadata: false })).getAuthor()).toBe(
      'Jane Confidential'
    );

    const targetSearchOut = await compressPdf(bytes, { targetBytes: 50 });
    expect((await PDFDocument.load(targetSearchOut, { updateMetadata: false })).getAuthor()).toBe(
      'Jane Confidential'
    );
  });

  it('respects stripMetadata in batch compression for both enabled and omitted/disabled modes', async () => {
    const compact = await createCompactMetadataPdf();
    const { bytes: rich } = await createMetadataRichPdf();

    const staged: StagedFile[] = [
      { id: '1', name: 'compact.pdf', size: compact.byteLength, bytes: compact },
      { id: '2', name: 'rich.pdf', size: rich.byteLength, bytes: rich },
    ];

    // 1. Explicitly enabled -> all ZIP entries stripped (including compact PDF)
    const strippedZip = await executeBatchCompression(staged, {
      mode: 'recommended',
      corePreset: 'recommended',
      downsampleImages: true,
      stripMetadata: true,
    });
    const strippedEntries = extractZipEntries(strippedZip);
    expect(strippedEntries).toHaveLength(2);
    for (const entry of strippedEntries) {
      const entryDoc = await PDFDocument.load(entry.bytes, { updateMetadata: false });
      assertMetadataStripped(entryDoc);
    }

    // 2. Omitted -> defaults to false and preserves metadata
    const omittedZip = await executeBatchCompression(staged, {
      mode: 'recommended',
      corePreset: 'recommended',
      downsampleImages: true,
    });
    const omittedEntries = extractZipEntries(omittedZip);
    expect(omittedEntries).toHaveLength(2);
    expect((await PDFDocument.load(omittedEntries[0].bytes, { updateMetadata: false })).getAuthor()).toBe(
      'Compact Secret Author'
    );
    expect((await PDFDocument.load(omittedEntries[1].bytes, { updateMetadata: false })).getAuthor()).toBe(
      'Jane Confidential'
    );

    vi.restoreAllMocks();
  });
});
