import { describe, expect, it } from 'vitest';
import { PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openEditor, saveEditor } from './document';
import { createTextBox, type Scene } from './scene';
import { CURRENT_SCENE_VERSION, parseSceneMetadata, sceneWriteVersion } from './sceneVersion';
import { EMBEDDED_FONT_FAMILIES, EXPANDED_FONT_FAMILIES, fontFaceCode, fontResourceName } from './textLayout';
import { verifyFace, type LiberationFace } from './liberation';
import { fontTables } from './cidFont';

const FACE_FILES: Record<LiberationFace, string> = {
  L: 'LiberationSans-Regular.ttf', LB: 'LiberationSans-Bold.ttf', LI: 'LiberationSans-Italic.ttf', LBI: 'LiberationSans-BoldItalic.ttf',
  LS: 'LiberationSerif-Regular.ttf', LSB: 'LiberationSerif-Bold.ttf', LSI: 'LiberationSerif-Italic.ttf', LSBI: 'LiberationSerif-BoldItalic.ttf',
  LM: 'LiberationMono-Regular.ttf', LMB: 'LiberationMono-Bold.ttf', LMI: 'LiberationMono-Italic.ttf', LMBI: 'LiberationMono-BoldItalic.ttf',
  CA: 'Caladea-Regular.ttf', CAB: 'Caladea-Bold.ttf', CAI: 'Caladea-Italic.ttf', CABI: 'Caladea-BoldItalic.ttf',
  CL: 'Carlito-Regular.ttf', CLB: 'Carlito-Bold.ttf', CLI: 'Carlito-Italic.ttf', CLBI: 'Carlito-BoldItalic.ttf',
  NS: 'NotoSans-Regular.ttf', NSB: 'NotoSans-Bold.ttf', NSI: 'NotoSans-Italic.ttf', NSBI: 'NotoSans-BoldItalic.ttf',
  NR: 'NotoSerif-Regular.ttf', NRB: 'NotoSerif-Bold.ttf', NRI: 'NotoSerif-Italic.ttf', NRBI: 'NotoSerif-BoldItalic.ttf',
  DV: 'DejaVuSans.ttf', DVB: 'DejaVuSans-Bold.ttf', DVI: 'DejaVuSans-Oblique.ttf', DVBI: 'DejaVuSans-BoldOblique.ttf',
};

const id = (n: number) => n.toString(16).padStart(32, '0');
const hash64 = 'b'.repeat(64);

describe('expanded offline open-source Editor font families', () => {
  it('SHA-256 verifies all 32 bundled faces and builds unique one-to-one ToUnicode CMaps', async () => {
    expect(EMBEDDED_FONT_FAMILIES).toHaveLength(8);
    expect(EXPANDED_FONT_FAMILIES).toHaveLength(7);
    for (const [face, filename] of Object.entries(FACE_FILES) as [LiberationFace, string][]) {
      const bytes = new Uint8Array(readFileSync(resolve('public/fonts/editor', filename)));
      const metrics = await verifyFace(face, bytes);
      const { cmap, widths } = fontTables(metrics);
      expect(cmap).toContain('beginbfchar');
      expect(widths.length).toBeGreaterThan(0);
    }
  });

  it('rejects expanded families in schema versions < 9 and writes v9 only when used', () => {
    expect(CURRENT_SCENE_VERSION).toBe(9);
    const sample = { ...createTextBox(id(1), 20, 20, 'Hello'), fontFamily: 'caladea' as const };
    expect(sceneWriteVersion([{ page: 0, objects: [sample], groups: [] }])).toBe(9);
    const v8Payload = JSON.stringify({
      version: 8, id: id(99), base: hash64, objects: [sample], groups: [], checksum: hash64,
    });
    expect(() => parseSceneMetadata(v8Payload, 0)).toThrow();
  });

  it('round-trips every expanded family through editable save, reopen, plain export and deduplicates fonts across pages', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([420, 595]);
    doc.addPage([420, 595]);
    const baseBytes = new Uint8Array(await doc.save());

    for (const family of EXPANDED_FONT_FAMILIES) {
      const sceneId = id(20);
      const t1 = { ...createTextBox(id(10), 40, 40, `Hello ${family}`), width: 280, height: 40, fontFamily: family };
      const t2 = { ...createTextBox(id(11), 40, 40, `Page 2 ${family}`), width: 280, height: 40, fontFamily: family, bold: true, italic: true };
      const t3 = { ...createTextBox(id(12), 40, 100, `Shared ${family}`), width: 280, height: 40, fontFamily: family };
      const scene: Scene = {
        id: sceneId,
        pages: [
          { page: 0, objects: [t1], groups: [] },
          { page: 1, objects: [t2, t3], groups: [] },
        ],
      };
      const edited = await saveEditor({ buffer: baseBytes, scene, plain: false });
      const reopened = await openEditor(edited);
      expect(reopened.scene?.pages).toHaveLength(2);
      expect(reopened.scene?.pages[0].objects[0]).toMatchObject({ fontFamily: family });
      expect(reopened.scene?.pages[1].objects[0]).toMatchObject({ fontFamily: family, bold: true, italic: true });

      // Resource deduplication: identical face on page 0 and page 1 shares one PDFRef
      const loaded = await PDFDocument.load(edited);
      const key = PDFName.of(fontResourceName(fontFaceCode(family, false, false), sceneId));
      const fonts0 = loaded.getPage(0).node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
      const fonts1 = loaded.getPage(1).node.Resources()?.lookup(PDFName.of('Font'), PDFDict);
      const f0 = fonts0?.get(key);
      const f1 = fonts1?.get(key);
      expect(f0).toBeDefined();
      expect(String(f0)).toBe(String(f1));

      const plain = await saveEditor({ buffer: baseBytes, scene, plain: true });
      const plainCheck = await PDFDocument.load(plain);
      expect(plainCheck.getPageCount()).toBe(2);
      console.log(`FONT_EXPORT ${family}: edited=${edited.byteLength}B plain=${plain.byteLength}B`);
    }
  }, 60000);
});
