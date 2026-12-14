import { describe, expect, it } from 'vitest';
import {
  createZip,
  crc32,
  MAX_ZIP32_ENTRY_COUNT,
  MAX_ZIP32_NAME_BYTES,
  MAX_ZIP32_UINT32,
  type ZipEntry,
} from './zip';

function syntheticBytesWithLength(length: number): Uint8Array {
  return { length } as unknown as Uint8Array;
}

describe('ZIP32 archive writer and boundary validation', () => {
  it('preserves exact byte-for-byte ZIP32 structure for empty and multi-entry UTF-8 archives', () => {
    const emptyZip = createZip([]);
    expect(emptyZip.byteLength).toBe(22);
    const emptyView = new DataView(emptyZip.buffer, emptyZip.byteOffset, emptyZip.byteLength);
    expect(emptyView.getUint32(0, true)).toBe(0x06054b50);
    expect(emptyView.getUint16(8, true)).toBe(0);
    expect(emptyView.getUint16(10, true)).toBe(0);
    expect(emptyView.getUint32(12, true)).toBe(0);
    expect(emptyView.getUint32(16, true)).toBe(0);

    const payload1 = new TextEncoder().encode('Alpha content');
    const payload2 = new TextEncoder().encode('Café résumé €');
    const zip = createZip([
      { name: '01-first.txt', bytes: payload1 },
      { name: '02-café.txt', bytes: payload2 },
    ]);

    const name1Len = new TextEncoder().encode('01-first.txt').length;
    const name2Len = new TextEncoder().encode('02-café.txt').length;
    const local1Size = 30 + name1Len + payload1.length;
    const local2Size = 30 + name2Len + payload2.length;
    const cdOffset = local1Size + local2Size;
    const cdSize = (46 + name1Len) + (46 + name2Len);
    expect(zip.byteLength).toBe(cdOffset + cdSize + 22);

    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    // Local header 1
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(6, true)).toBe(0x0800);
    expect(view.getUint32(14, true)).toBe(crc32(payload1));
    expect(view.getUint32(18, true)).toBe(payload1.length);
    expect(view.getUint32(22, true)).toBe(payload1.length);
    expect(view.getUint16(26, true)).toBe(name1Len);
    expect(zip.subarray(30 + name1Len, local1Size)).toEqual(payload1);

    // Local header 2
    expect(view.getUint32(local1Size, true)).toBe(0x04034b50);
    expect(view.getUint32(local1Size + 14, true)).toBe(crc32(payload2));
    expect(zip.subarray(local1Size + 30 + name2Len, cdOffset)).toEqual(payload2);

    // Central directory entries preserve offsets & order
    expect(view.getUint32(cdOffset, true)).toBe(0x02014b50);
    expect(view.getUint32(cdOffset + 42, true)).toBe(0);
    const cd2Offset = cdOffset + 46 + name1Len;
    expect(view.getUint32(cd2Offset, true)).toBe(0x02014b50);
    expect(view.getUint32(cd2Offset + 42, true)).toBe(local1Size);

    // EOCD
    const eocdOffset = cdOffset + cdSize;
    expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
    expect(view.getUint16(eocdOffset + 8, true)).toBe(2);
    expect(view.getUint16(eocdOffset + 10, true)).toBe(2);
    expect(view.getUint32(eocdOffset + 12, true)).toBe(cdSize);
    expect(view.getUint32(eocdOffset + 16, true)).toBe(cdOffset);
  });

  it('accepts exactly MAX_ZIP32_ENTRY_COUNT (65535) entries and rejects 65536 entries', () => {
    const empty = new Uint8Array(0);
    const maxEntries: ZipEntry[] = Array.from({ length: MAX_ZIP32_ENTRY_COUNT }, (_, i) => ({
      name: `${i}`,
      bytes: empty,
    }));

    const zip = createZip(maxEntries);
    const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
    const eocdOffset = zip.byteLength - 22;
    expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
    expect(view.getUint16(eocdOffset + 8, true)).toBe(MAX_ZIP32_ENTRY_COUNT);
    expect(view.getUint16(eocdOffset + 10, true)).toBe(MAX_ZIP32_ENTRY_COUNT);

    expect(() =>
      createZip([...maxEntries, { name: 'overflow', bytes: empty }])
    ).toThrow(/maximum ZIP32 entry count/i);
  });

  it('accepts a 65535-byte filename and rejects filenames exceeding 65535 UTF-8 bytes', () => {
    const maxAsciiName = 'a'.repeat(MAX_ZIP32_NAME_BYTES);
    const validZip = createZip([{ name: maxAsciiName, bytes: new Uint8Array([1, 2, 3]) }]);
    const view = new DataView(validZip.buffer, validZip.byteOffset, validZip.byteLength);
    expect(view.getUint16(26, true)).toBe(MAX_ZIP32_NAME_BYTES);

    expect(() =>
      createZip([{ name: 'a'.repeat(MAX_ZIP32_NAME_BYTES + 1), bytes: new Uint8Array([1]) }])
    ).toThrow(/filename exceeds maximum ZIP32 length/i);

    // Multi-byte UTF-8 name whose JS string length (21846) <= 65535, but UTF-8 byte length (65538) > 65535
    const utf8OverflowName = '€'.repeat(21846);
    expect(utf8OverflowName.length).toBeLessThanOrEqual(MAX_ZIP32_NAME_BYTES);
    expect(() =>
      createZip([{ name: utf8OverflowName, bytes: new Uint8Array([1]) }])
    ).toThrow(/filename exceeds maximum ZIP32 length/i);
  });

  it('rejects single-entry sizes exceeding 32-bit unsigned limits before allocation', () => {
    expect(() =>
      createZip([{ name: 'too-big.bin', bytes: syntheticBytesWithLength(MAX_ZIP32_UINT32 + 1) }])
    ).toThrow(/exceeds maximum ZIP32 entry size/i);

    expect(() =>
      createZip([{ name: 'negative.bin', bytes: syntheticBytesWithLength(-1) }])
    ).toThrow(/exceeds maximum ZIP32 entry size/i);
  });

  it('rejects cumulative central-directory offset and total-size overflows before allocation', () => {
    // Two 2 GiB synthetic entries overflow central directory offset (> 0xffffffff)
    expect(() =>
      createZip([
        { name: 'part1.bin', bytes: syntheticBytesWithLength(0x80000000) },
        { name: 'part2.bin', bytes: syntheticBytesWithLength(0x80000000) },
      ])
    ).toThrow(/exceeds maximum ZIP32 central directory offset/i);

    // Single entry where centralDirStartOffset <= 0xffffffff and centralDirSize <= 0xffffffff,
    // but centralDirStartOffset + centralDirSize + 22 exceeds 0xffffffff
    expect(() =>
      createZip([{ name: 'a.bin', bytes: syntheticBytesWithLength(MAX_ZIP32_UINT32 - 40) }])
    ).toThrow(/exceeds maximum ZIP32 total size/i);
  });
});
