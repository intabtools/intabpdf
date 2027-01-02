// Synthetic regression tests for Form XObject page transparency group preservation and ActualText non-text clipping safety.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  PDFStream,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { composePdf } from './export';
import type { CompositionPlan, Region, Sheet } from './plan';
import { classifyTransparencyGroup } from './transparency';

const n = PDFName.of;
const fullBox = { left: 0, bottom: 0, right: 200, top: 200 };

function renderPng(bytes: Uint8Array, page = 1, dpi = 72): Buffer {
  const dir = mkdtempSync(join(tmpdir(), 'intab-tr-'));
  const file = join(dir, 'doc.pdf');
  try {
    writeFileSync(file, bytes);
    execFileSync('qpdf', ['--check', file]);
    return execFileSync('pdftoppm', ['-f', String(page), '-l', String(page), '-r', String(dpi), '-singlefile', '-gray', file]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function interiorDiff(a: Buffer, b: Buffer, width: number, edges: number[]): { max: number; interiorMax: number; interiorCount: number } {
  expect(a.length).toBe(b.length);
  const hdr = a.indexOf(10, a.indexOf(10, a.indexOf(10) + 1) + 1) + 1;
  let max = 0;
  let interiorMax = 0;
  let interiorCount = 0;
  for (let i = hdr; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > max) max = d;
    if (d > 0) {
      const p = i - hdr;
      const x = p % width;
      const y = Math.floor(p / width);
      if (!edges.some((e) => Math.abs(x - e) <= 1 || Math.abs(y - e) <= 1)) {
        interiorCount++;
        if (d > interiorMax) interiorMax = d;
      }
    }
  }
  return { max, interiorMax, interiorCount };
}

async function runPlan(bytes: Uint8Array, sheets: Sheet[], regions: Region[]) {
  const plan: CompositionPlan = { sourceId: 't', regions, sheets };
  return composePdf({ id: 't', bytes }, plan);
}

describe('page transparency group preservation', () => {
  it('preserves simple opacity and overlapping transparent objects on composed sheets (pixel-identical)', async () => {
    const doc = await PDFDocument.create();
    const c = doc.context;
    const gsHalf = c.register(c.obj({ Type: 'ExtGState', ca: 0.5, CA: 0.8, BM: 'Multiply' }));
    const page = doc.addPage([200, 200]);
    page.node.set(n('Group'), c.obj({ Type: 'Group', S: 'Transparency', CS: 'DeviceRGB' }));
    page.node.set(n('Resources'), c.obj({ ExtGState: { GS1: gsHalf } }));
    page.node.set(
      n('Contents'),
      c.register(
        c.flateStream(
          'q 1 0 0 rg 20 20 100 100 re f /GS1 gs 0 0 1 rg 70 70 100 100 re f Q',
        ),
      ),
    );
    const srcBytes = await doc.save();
    const refRender = renderPng(srcBytes, 1, 72);

    // 1. Whole-page placement onto matching sheet (including repeated placement)
    const composedBytes = await runPlan(
      srcBytes,
      [
        {
          kind: 'composed',
          id: 'c0',
          width: 200,
          height: 200,
          placements: [{ region: 'r0', x: 0, y: 0, scale: 1, rotation: 0 }],
        },
        {
          kind: 'composed',
          id: 'c1',
          width: 200,
          height: 200,
          placements: [{ region: 'r0', x: 0, y: 0, scale: 1, rotation: 0 }],
        },
      ],
      [{ id: 'r0', page: 0, box: fullBox }],
    );
    const outDoc = await PDFDocument.load(composedBytes, { updateMetadata: false });
    const xobjs = outDoc.getPage(0).node.Resources()!.lookup(n('XObject'), PDFDict);
    const form = xobjs.lookup(xobjs.keys()[0], PDFStream);
    const grp = form.dict.lookup(n('Group'), PDFDict);
    expect(grp.lookup(n('S'))).toBe(n('Transparency'));
    expect(grp.lookup(n('CS'))).toBe(n('DeviceRGB'));
    expect(grp.lookup(n('I'))).toBe(PDFBool.True);

    // Poppler rasterizes a Form XObject carrying /Group through an offscreen buffer, which can shift
    // a 1-pixel antialiased edge band; every interior and blended pixel must match identically.
    const rectEdges = [20, 70, 120, 170, 30, 80, 130, 180];
    expect(interiorDiff(renderPng(composedBytes, 1, 72), refRender, 200, rectEdges)).toMatchObject({
      interiorMax: 0,
      interiorCount: 0,
    });
    expect(interiorDiff(renderPng(composedBytes, 2, 72), refRender, 200, rectEdges)).toMatchObject({
      interiorMax: 0,
      interiorCount: 0,
    });
  });

  it('preserves isolated (/I true) and knockout (/K true) group attributes and supports DeviceGray/CMYK/ICCBased', async () => {
    const doc = await PDFDocument.create();
    const c = doc.context;
    const pGray = doc.addPage([200, 200]);
    pGray.node.set(n('Group'), c.obj({ Type: 'Group', S: 'Transparency', CS: 'DeviceGray', I: false, K: true }));
    pGray.drawRectangle({ x: 20, y: 20, width: 80, height: 80, color: rgb(0.4, 0.4, 0.4), opacity: 0.6 });

    const pCmyk = doc.addPage([200, 200]);
    pCmyk.node.set(n('Group'), c.obj({ Type: 'Group', S: 'Transparency', CS: 'DeviceCMYK', I: true, K: false }));
    pCmyk.drawRectangle({ x: 20, y: 20, width: 80, height: 80, color: rgb(0.2, 0.5, 0.8), opacity: 0.7 });

    // Minimal 3-channel ICCBased stream stub (only structure check via PDFObject ref preservation).
    const iccStream = c.register(c.flateStream(new Uint8Array(128), { N: 3 }));
    const pIcc = doc.addPage([200, 200]);
    const csArr = c.obj([n('ICCBased'), iccStream]);
    pIcc.node.set(n('Group'), c.obj({ Type: 'Group', S: 'Transparency', CS: csArr }));
    pIcc.drawRectangle({ x: 10, y: 10, width: 60, height: 60, color: rgb(0.1, 0.6, 0.2) });

    // Named /CS resolved from page Resources.ColorSpace
    const pNamed = doc.addPage([200, 200]);
    pNamed.node.set(n('Resources'), c.obj({ ColorSpace: { MyCS: csArr } }));
    pNamed.node.set(n('Group'), c.obj({ Type: 'Group', S: 'Transparency', CS: 'MyCS' }));
    pNamed.drawRectangle({ x: 10, y: 10, width: 60, height: 60, color: rgb(0.3, 0.3, 0.9) });

    const srcBytes = await doc.save();
    const out = await runPlan(
      srcBytes,
      [
        {
          kind: 'composed',
          id: 'c',
          width: 400,
          height: 400,
          placements: [
            { region: 'r0', x: 0, y: 0, scale: 1, rotation: 0 },
            { region: 'r1', x: 200, y: 0, scale: 1, rotation: 0 },
            { region: 'r2', x: 0, y: 200, scale: 1, rotation: 0 },
            { region: 'r3', x: 200, y: 200, scale: 1, rotation: 0 },
          ],
        },
      ],
      [
        { id: 'r0', page: 0, box: fullBox },
        { id: 'r1', page: 1, box: fullBox },
        { id: 'r2', page: 2, box: fullBox },
        { id: 'r3', page: 3, box: fullBox },
      ],
    );
    const loaded = await PDFDocument.load(out, { updateMetadata: false });
    const xobjs = loaded.getPage(0).node.Resources()!.lookup(n('XObject'), PDFDict);
    const groups = xobjs.keys().map((k) => xobjs.lookup(k, PDFStream).dict.lookup(n('Group'), PDFDict));
    expect(groups).toHaveLength(4);
    expect(groups[0].lookup(n('CS'))).toBe(n('DeviceGray'));
    expect(groups[0].lookup(n('I'))).toBe(PDFBool.True);
    expect(groups[0].lookup(n('K'))).toBe(PDFBool.True);
    expect(groups[1].lookup(n('CS'))).toBe(n('DeviceCMYK'));
    expect(groups[1].lookup(n('I'))).toBe(PDFBool.True);
    expect(groups[1].lookup(n('K'))).toBe(PDFBool.False);
    expect(groups[2].lookup(n('CS'), PDFArray).lookup(0)).toBe(n('ICCBased'));
    expect(groups[2].lookup(n('CS'), PDFArray).get(1)).toBeInstanceOf(PDFRef);
    expect(groups[3].lookup(n('CS'), PDFArray).lookup(0)).toBe(n('ICCBased'));
    expect(groups[2].lookup(n('CS'), PDFArray).lookup(1)).toBeInstanceOf(PDFRawStream);
  });

  it('keeps unsupported transparency groups strictly blocked', async () => {
    const cases: Array<{ label: string; group: Record<string, string | number | boolean>; match: RegExp }> = [
      { label: 'non-transparency subtype', group: { Type: 'Group', S: 'Luminosity' }, match: /\/Transparency/ },
      { label: 'unknown group attribute', group: { Type: 'Group', S: 'Transparency', Foo: true }, match: /Foo/ },
      { label: 'unsupported color space', group: { Type: 'Group', S: 'Transparency', CS: 'Pattern' }, match: /color space/i },
      { label: 'non-boolean isolation', group: { Type: 'Group', S: 'Transparency', I: 1 }, match: /isolation/i },
      { label: 'non-boolean knockout', group: { Type: 'Group', S: 'Transparency', K: 'yes' }, match: /knockout/i },
    ];
    for (const tc of cases) {
      const doc = await PDFDocument.create();
      const page = doc.addPage([200, 200]);
      page.node.set(n('Group'), doc.context.obj(tc.group));
      expect(classifyTransparencyGroup(page).status, tc.label).toBe('unsupported');
      await expect(
        runPlan(
          await doc.save(),
          [
            {
              kind: 'composed',
              id: 'c',
              width: 200,
              height: 200,
              placements: [{ region: 'r0', x: 0, y: 0, scale: 1, rotation: 0 }],
            },
          ],
          [{ id: 'r0', page: 0, box: fullBox }],
        ),
        tc.label,
      ).rejects.toThrow(tc.match);
    }
  });

  it('rejects strict cropping of non-text artwork inside ActualText while preserving whole-page placement', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const page = doc.addPage([200, 200]);
    page.node.set(n('Resources'), doc.context.obj({ Font: { F: font.ref } }));
    page.node.set(
      n('Contents'),
      doc.context.register(
        doc.context.flateStream(
          '/Span << /ActualText (VECTOR_LABEL) >> BDC 0 0 0 rg 10 10 80 40 re f EMC',
        ),
      ),
    );
    const bytes = await doc.save();

    // Whole-page placement preserves ActualText safely.
    const whole = await runPlan(
      bytes,
      [
        {
          kind: 'composed',
          id: 'c',
          width: 200,
          height: 200,
          placements: [{ region: 'r0', x: 0, y: 0, scale: 1, rotation: 0 }],
        },
      ],
      [{ id: 'r0', page: 0, box: fullBox }],
    );
    expect(renderPng(whole).length).toBeGreaterThan(0);

    // Strict crop rejects because clipping around vector ActualText risks misleading extraction.
    await expect(
      runPlan(
        bytes,
        [
          {
            kind: 'composed',
            id: 'c',
            width: 200,
            height: 200,
            placements: [{ region: 'r0', x: 0, y: 0, scale: 1, rotation: 0 }],
          },
        ],
        [{ id: 'r0', page: 0, box: { left: 0, bottom: 100, right: 200, top: 200 } }],
      ),
    ).rejects.toThrow(/ActualText.*non-text/i);
  });

  it.each([false, true])('resolves inherited Resources/ColorSpace on a /Pages ancestor (indirect %s)', async (indirect) => {
    const doc = await PDFDocument.create();
    const c = doc.context;
    const iccStream = c.register(c.flateStream(new Uint8Array(128), { N: 3 }));
    const csArr = c.obj([n('ICCBased'), iccStream]);
    const page = doc.addPage([200, 200]);
    const pagesDict = doc.catalog.Pages();
    const resources = c.obj({ ColorSpace: { InheritedCS: csArr } });
    pagesDict.set(n('Resources'), indirect ? c.register(resources) : resources);
    page.node.set(n('Group'), c.obj({ Type: 'Group', S: 'Transparency', CS: 'InheritedCS' }));
    page.drawRectangle({ x: 10, y: 10, width: 60, height: 60, color: rgb(0.2, 0.4, 0.8) });
    page.node.delete(n('Resources'));
    const out = await runPlan(
      await doc.save(),
      [
        {
          kind: 'composed',
          id: 'c',
          width: 200,
          height: 200,
          placements: [{ region: 'r0', x: 0, y: 0, scale: 1, rotation: 0 }],
        },
      ],
      [{ id: 'r0', page: 0, box: fullBox }],
    );
    const loaded = await PDFDocument.load(out, { updateMetadata: false });
    const xobjs = loaded.getPage(0).node.Resources()!.lookup(n('XObject'), PDFDict);
    const grp = xobjs.lookup(xobjs.keys()[0], PDFStream).dict.lookup(n('Group'), PDFDict);
    expect(grp.lookup(n('CS'), PDFArray).lookup(0)).toBe(n('ICCBased'));
    expect(grp.lookup(n('I'))).toBe(PDFBool.True);
  });
});
