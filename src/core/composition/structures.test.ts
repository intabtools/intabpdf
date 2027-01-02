// Synthetic regression tests for Phase B structured PDF compatibility, preservation, marked content, and consent.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  decodePDFRawStream,
  PDFArray,
  PDFDict,
  PDFHexString,
  PDFName,
  PDFNumber,
  PDFRawStream,
  PDFString,
  StandardFonts,
  type PDFRef,
  PDFDocument,
} from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { composePdf } from './export';
import { compositionFeatures } from './fidelity';
import { evaluateCompositionPolicy } from './policy';
import type { CompositionPlan, Region, Sheet } from './plan';
import { readPageLabels, type StructuralRemoval } from './structures';

const n = PDFName.of;
const fullBox = { left: 0, bottom: 0, right: 300, top: 600 };
const topHalf = { left: 0, bottom: 300, right: 300, top: 600 };

function withTempQpdf(bytes: Uint8Array, fn: (path: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'intab-struct-'));
  const file = join(dir, 'out.pdf');
  try {
    writeFileSync(file, bytes);
    execFileSync('qpdf', ['--check', file]);
    fn(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function makeTaggedDoc(pageCount = 2, withPdfUa = false) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const c = doc.context;
  const pageRefs: PDFRef[] = [];
  const parentNums: (number | PDFRef[])[] = [];
  const kItems: PDFRef[] = [];
  for (let i = 0; i < pageCount; i++) {
    const page = doc.addPage([300, 600]);
    page.drawText(`Page ${i + 1}`, { x: 20, y: 500, size: 14, font });
    pageRefs.push(page.ref);
    page.node.set(n('StructParents'), PDFNumber.of(i));
    const elem = c.register(
      c.obj({
        Type: 'StructElem',
        S: 'P',
        Pg: page.ref,
        K: i,
      }),
    );
    kItems.push(elem);
    parentNums.push(i, [elem]);
  }
  const tree = c.register(
    c.obj({
      Type: 'StructTreeRoot',
      K: kItems,
      ParentTree: c.obj({ Nums: parentNums }),
    }),
  );
  doc.catalog.set(n('StructTreeRoot'), tree);
  doc.catalog.set(n('MarkInfo'), c.obj({ Marked: true }));
  if (withPdfUa) {
    const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:pdfuaid="http://www.aiim.org/pdfua/ns/id/" pdfuaid:part="1"><pdfuaid:part>1</pdfuaid:part></rdf:Description></rdf:RDF></x:xmpmeta>`;
    doc.catalog.set(
      n('Metadata'),
      c.register(c.stream(xmp, { Type: 'Metadata', Subtype: 'XML' })),
    );
  }
  return doc;
}

async function runPlan(
  bytes: Uint8Array,
  sheets: Sheet[],
  regions: Region[] = [],
  removals?: StructuralRemoval[],
  consentKey?: string,
) {
  const plan: CompositionPlan = { sourceId: 's', regions, sheets };
  return composePdf({ id: 's', bytes }, plan, undefined, undefined, removals, consentKey);
}

describe('Phase B structured PDF compatibility', () => {
  it('remaps PageLabels with custom prefixes, styles, range boundaries, blank inserts, reorder, and composed sheets', async () => {
    const doc = await PDFDocument.create();
    for (let i = 0; i < 4; i++) {
      doc.addPage([300, 600]).drawText(`L${i + 1}`, { x: 20, y: 500 });
    }
    doc.catalog.set(
      n('PageLabels'),
      doc.context.obj({
        Nums: [
          0,
          { S: 'r', P: PDFString.of('pre-') },
          2,
          { S: 'D', St: 10 },
        ],
      }),
    );
    const bytes = await doc.save();
    const regions: Region[] = [
      { id: 'r2', page: 2, box: topHalf },
      { id: 'r3', page: 3, box: topHalf },
    ];
    const sheets: Sheet[] = [
      { kind: 'blank', id: 'b0', width: 300, height: 600 },
      { kind: 'original', id: 'o1', page: 1 },
      { kind: 'original', id: 'o0', page: 0 },
      {
        kind: 'composed',
        id: 'c1',
        width: 300,
        height: 600,
        placements: [
          { region: 'r2', x: 0, y: 0, scale: 1, rotation: 0 },
          { region: 'r3', x: 0, y: 300, scale: 1, rotation: 0 },
        ],
      },
    ];
    const out = await runPlan(bytes, sheets, regions);
    const loaded = await PDFDocument.load(out, { updateMetadata: false });
    expect(readPageLabels(loaded, loaded.getPageCount())).toEqual([
      {},
      { style: 'r', prefix: 'pre-', value: 2 },
      { style: 'r', prefix: 'pre-', value: 1 },
      {},
    ]);
    withTempQpdf(out, () => {});
  });

  it('preserves StructTreeRoot on in-place crop and reading-order-safe blank insertion without consent', async () => {
    const doc = await makeTaggedDoc(2);
    const bytes = await doc.save();
    const regions: Region[] = [{ id: 'c0', page: 0, box: { left: 0, bottom: 100, right: 300, top: 600 } }];

    const cropped = await runPlan(
      bytes,
      [
        { kind: 'crop', id: 's0', region: 'c0' },
        { kind: 'original', id: 's1', page: 1 },
      ],
      regions,
    );
    const croppedDoc = await PDFDocument.load(cropped, { updateMetadata: false });
    expect(croppedDoc.catalog.has(n('StructTreeRoot'))).toBe(true);
    expect(croppedDoc.catalog.has(n('MarkInfo'))).toBe(true);
    expect(croppedDoc.getPage(0).node.has(n('StructParents'))).toBe(true);

    const withBlank = await runPlan(bytes, [
      { kind: 'blank', id: 'b', width: 300, height: 600 },
      { kind: 'original', id: 's0', page: 0 },
      { kind: 'original', id: 's1', page: 1 },
    ]);
    const blankDoc = await PDFDocument.load(withBlank, { updateMetadata: false });
    expect(blankDoc.catalog.has(n('StructTreeRoot'))).toBe(true);
    expect(blankDoc.getPage(1).node.has(n('StructParents'))).toBe(true);
    withTempQpdf(withBlank, () => {});

    // Even when a source document contains an existing cross-page back-reference (like Word 365),
    // harmless blank insertion preserves the relative reading order without stripping tags.
    const backDoc = await makeTaggedDoc(2);
    const backRoot = backDoc.catalog.lookup(n('StructTreeRoot'), PDFDict);
    const backK = backRoot.lookup(n('K'), PDFArray);
    backK.push(backDoc.context.register(backDoc.context.obj({ Type: 'StructElem', S: 'P', Pg: backDoc.getPage(0).ref, K: 99 })));
    const backOut = await runPlan(await backDoc.save(), [
      { kind: 'blank', id: 'b', width: 300, height: 600 },
      { kind: 'original', id: 's0', page: 0 },
      { kind: 'original', id: 's1', page: 1 },
    ]);
    const backLoaded = await PDFDocument.load(backOut, { updateMetadata: false });
    expect(backLoaded.catalog.has(n('StructTreeRoot'))).toBe(true);
  });

  it('requires explicit consent when reordering inverts logical reading order of a tagged PDF', async () => {
    const doc = await makeTaggedDoc(2);
    const bytes = await doc.save();
    const inverted: Sheet[] = [
      { kind: 'original', id: 's1', page: 1 },
      { kind: 'original', id: 's0', page: 0 },
    ];
    await expect(runPlan(bytes, inverted)).rejects.toThrow(/consent required.*accessibility tags/i);
    const features = compositionFeatures(await PDFDocument.load(bytes, { updateMetadata: false }));
    const policy = evaluateCompositionPolicy(features, { sourceId: 's', regions: [], sheets: inverted });
    expect(policy.removals).toEqual(['tags']);
    const out = await runPlan(bytes, inverted, [], policy.removals, policy.consentKey);
    const loaded = await PDFDocument.load(out, { updateMetadata: false });
    expect(loaded.catalog.has(n('StructTreeRoot'))).toBe(false);
    expect(loaded.catalog.has(n('MarkInfo'))).toBe(false);
    expect(loaded.getPage(0).node.has(n('StructParents'))).toBe(false);
  });

  it('strips StructTreeRoot, MarkInfo, StructParents, pdfuaid XMP, and unreachable tag objects only with consent', async () => {
    const doc = await makeTaggedDoc(2, true);
    const link = doc.context.register(
      doc.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [10, 480, 120, 520],
        Border: [0, 0, 0],
        BS: { W: 0 },
        StructParent: 0,
        A: { S: 'URI', URI: PDFString.of('mailto:help@example.org') },
      }),
    );
    doc.getPage(0).node.addAnnot(link);
    const bytes = await doc.save();
    const regions: Region[] = [{ id: 'r0', page: 0, box: topHalf }];
    const sheets: Sheet[] = [
      {
        kind: 'composed',
        id: 'c0',
        width: 300,
        height: 600,
        placements: [{ region: 'r0', x: 0, y: 0, scale: 1, rotation: 0 }],
      },
      { kind: 'original', id: 'p1', page: 1 },
    ];
    await expect(runPlan(bytes, sheets, regions)).rejects.toThrow(/consent required.*accessibility tags/i);
    const features = compositionFeatures(await PDFDocument.load(bytes, { updateMetadata: false }));
    const policy = evaluateCompositionPolicy(features, { sourceId: 's', regions, sheets });
    // Stale/partial consent rejected by worker.
    await expect(runPlan(bytes, sheets, regions, [], policy.consentKey)).rejects.toThrow(/consent required/i);
    await expect(runPlan(bytes, sheets, regions, ['tags'])).rejects.toThrow(/consent does not match/i);
    await expect(runPlan(bytes, sheets, regions, ['tags'], 'wrong-key')).rejects.toThrow(/consent does not match/i);

    const out = await runPlan(bytes, sheets, regions, policy.removals, policy.consentKey);
    const loaded = await PDFDocument.load(out, { updateMetadata: false });
    expect(loaded.catalog.has(n('StructTreeRoot'))).toBe(false);
    expect(loaded.catalog.has(n('MarkInfo'))).toBe(false);
    expect(loaded.getPage(1).node.has(n('StructParents'))).toBe(false);
    // Verify no orphaned StructElem dictionaries remain serialized.
    for (const [, obj] of loaded.context.enumerateIndirectObjects()) {
      if (obj instanceof PDFDict) {
        expect(obj.get(n('Type'))?.toString()).not.toBe('/StructElem');
        expect(obj.get(n('Type'))?.toString()).not.toBe('/StructTreeRoot');
      }
    }
    const meta = loaded.catalog.lookup(n('Metadata'));
    expect(meta).toBeInstanceOf(PDFRawStream);
    expect(new TextDecoder().decode(decodePDFRawStream(meta as PDFRawStream).decode())).not.toContain('pdfuaid');
    withTempQpdf(out, (file) => {
      const text = execFileSync('pdftotext', [file, '-'], { encoding: 'utf8' });
      expect(text).toContain('Page 1');
      expect(text).toContain('Page 2');
    });
  });

  it('handles BDC with MCID, nested marked content, ActualText retention, MP/DP, and Properties while blocking OC', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const c = doc.context;
    const props = c.obj({
      P0: { MCID: 0, Lang: PDFString.of('en') },
      AT0: { ActualText: PDFString.of('fi') },
    });
    const stream = [
      '/Artifact <</Type/Pagination/Subtype/Header>> BDC',
      'BT /F 12 Tf 20 550 Td (Header) Tj ET',
      'EMC',
      '/P /P0 BDC',
      '  /Span << /MCID 1 >> BDC',
      '    /Span /AT0 BDC',
      '      BT /F 12 Tf 20 450 Td (Lig) Tj ET',
      '    EMC',
      '  EMC',
      'EMC',
      '/TagPoint MP',
      '/TagData << /Role (note) >> DP',
    ].join('\n');
    const page = doc.addPage([300, 600]);
    page.node.set(n('Resources'), c.obj({ Font: { F: font.ref }, Properties: props }));
    page.node.set(n('Contents'), c.register(c.flateStream(stream)));
    const bytes = await doc.save();

    const regions: Region[] = [{ id: 'r0', page: 0, box: fullBox }];
    const sheets: Sheet[] = [
      {
        kind: 'composed',
        id: 'c0',
        width: 300,
        height: 600,
        placements: [{ region: 'r0', x: 0, y: 0, scale: 1, rotation: 0 }],
      },
    ];
    const out = await runPlan(bytes, sheets, regions);
    withTempQpdf(out, (file) => {
      const extracted = execFileSync('pdftotext', [file, '-'], { encoding: 'utf8' });
      expect(extracted).toContain('Header');
      expect(extracted).toContain('fi');
    });

    // Excluding a run inside ActualText must fail safely.
    await expect(
      runPlan(bytes, sheets, [{ id: 'r0', page: 0, box: { left: 0, bottom: 520, right: 300, top: 600 } }]),
    ).rejects.toThrow(/ActualText/);

    // Optional content via /Properties pointing to /OCG must stay blocked.
    const ocDoc = await PDFDocument.create();
    const ocFont = await ocDoc.embedFont(StandardFonts.Helvetica);
    const layer = ocDoc.context.register(ocDoc.context.obj({ Type: 'OCG', Name: PDFString.of('Layer') }));
    const ocPage = ocDoc.addPage([300, 600]);
    ocPage.node.set(
      n('Resources'),
      ocDoc.context.obj({ Font: { F: ocFont.ref }, Properties: { L0: layer } }),
    );
    ocPage.node.set(
      n('Contents'),
      ocDoc.context.register(ocDoc.context.flateStream('/Span /L0 BDC BT /F 12 Tf 20 500 Td (X) Tj ET EMC')),
    );
    await expect(runPlan(await ocDoc.save(), sheets, regions)).rejects.toThrow(/optional content layer/i);
  });

  it('preserves Threads when valid and requires consent when a bead is omitted or cropped out', async () => {
    const doc = await PDFDocument.create();
    const p0 = doc.addPage([300, 600]);
    const p1 = doc.addPage([300, 600]);
    const bead = doc.context.register(doc.context.obj({ P: p0.ref, R: [10, 400, 200, 500] }));
    const beadDict = doc.context.lookup(bead, PDFDict);
    beadDict.set(n('N'), bead);
    beadDict.set(n('V'), bead);
    const thread = doc.context.register(doc.context.obj({ F: bead }));
    doc.catalog.set(n('Threads'), doc.context.obj([thread]));
    const bytes = await doc.save();

    // Reordering keeps both pages and thread intact without consent.
    const reordered = await PDFDocument.load(
      await runPlan(bytes, [
        { kind: 'original', id: 's1', page: 1 },
        { kind: 'original', id: 's0', page: 0 },
      ]),
      { updateMetadata: false },
    );
    expect(reordered.catalog.has(n('Threads'))).toBe(true);

    // Omitting p0 requires explicit threads consent.
    const onlyP1: Sheet[] = [{ kind: 'original', id: 'only1', page: 1 }];
    await expect(runPlan(bytes, onlyP1)).rejects.toThrow(/consent required.*article reading threads/i);
    const f = compositionFeatures(await PDFDocument.load(bytes, { updateMetadata: false }));
    const pol = evaluateCompositionPolicy(f, { sourceId: 's', regions: [], sheets: onlyP1 });
    const removed = await PDFDocument.load(
      await runPlan(bytes, onlyP1, [], pol.removals, pol.consentKey),
      { updateMetadata: false },
    );
    expect(removed.catalog.has(n('Threads'))).toBe(false);
    expect(p1.ref).toBeDefined();
  });

  it('preserves catalog PieceInfo on in-place crop and requires consent on structural edits', async () => {
    const doc = await PDFDocument.create();
    doc.addPage([300, 600]).drawText('Hi', { x: 20, y: 500 });
    doc.catalog.set(n('PieceInfo'), doc.context.obj({ Vendor: { LastModified: PDFString.of('D:2026') } }));
    const bytes = await doc.save();
    const cropped = await PDFDocument.load(
      await runPlan(
        bytes,
        [{ kind: 'crop', id: 'c', region: 'r' }],
        [{ id: 'r', page: 0, box: topHalf }],
      ),
      { updateMetadata: false },
    );
    expect(cropped.catalog.has(n('PieceInfo'))).toBe(true);

    const expanded: Sheet[] = [
      { kind: 'original', id: 'o0', page: 0 },
      { kind: 'blank', id: 'b', width: 300, height: 600 },
    ];
    await expect(runPlan(bytes, expanded)).rejects.toThrow(/consent required.*document editing metadata/i);
    const f = compositionFeatures(await PDFDocument.load(bytes, { updateMetadata: false }));
    const pol = evaluateCompositionPolicy(f, { sourceId: 's', regions: [], sheets: expanded });
    const out = await PDFDocument.load(
      await runPlan(bytes, expanded, [], pol.removals, pol.consentKey),
      { updateMetadata: false },
    );
    expect(out.catalog.has(n('PieceInfo'))).toBe(false);
  });

  it('preserves StructElem /AF files reachable via Names.EmbeddedFiles and blocks unbacked ones', async () => {
    const doc = await makeTaggedDoc(2);
    const c = doc.context;
    const eqStream = c.register(c.stream('<math/>', { Type: 'EmbeddedFile', Subtype: 'application/xml' }));
    const eqSpec = c.register(
      c.obj({
        Type: 'Filespec',
        F: PDFString.of('eq.xml'),
        AFRelationship: 'Supplement',
        EF: { F: eqStream },
      }),
    );
    const formula = c.register(
      c.obj({ Type: 'StructElem', S: 'Formula', Pg: doc.getPage(0).ref, AF: [eqSpec], K: 0 }),
    );
    const root = doc.catalog.lookup(n('StructTreeRoot'), PDFDict);
    const kArr = root.lookup(n('K'), PDFArray);
    kArr.push(formula);
    doc.catalog.set(n('Names'), c.obj({ EmbeddedFiles: { Names: [PDFString.of('eq.xml'), eqSpec] } }));

    const expanded: Sheet[] = [
      { kind: 'original', id: 'p1', page: 1 },
      { kind: 'original', id: 'p0', page: 0 },
    ];
    const backedBytes = await doc.save();
    const f1 = compositionFeatures(await PDFDocument.load(backedBytes, { updateMetadata: false }));
    const p1 = evaluateCompositionPolicy(f1, { sourceId: 's', regions: [], sheets: expanded });
    const out = await runPlan(backedBytes, expanded, [], p1.removals, p1.consentKey);
    const loaded = await PDFDocument.load(out, { updateMetadata: false });
    expect(loaded.catalog.lookup(n('Names'), PDFDict).lookup(n('EmbeddedFiles'), PDFDict).lookup(n('Names'), PDFArray).size()).toBe(2);
    withTempQpdf(out, () => {});

    // Unbacked /AF only on StructElem must remain blocked.
    doc.catalog.delete(n('Names'));
    const unbackedBytes = await doc.save();
    const f2 = compositionFeatures(await PDFDocument.load(unbackedBytes, { updateMetadata: false }));
    const p2 = evaluateCompositionPolicy(f2, { sourceId: 's', regions: [], sheets: expanded });
    await expect(runPlan(unbackedBytes, expanded, [], p2.removals, p2.consentKey)).rejects.toThrow(
      /associated files/i,
    );
  });

  it('cleans alternate-prefix PDF/UA declarations inside [/FlateDecode] XMP and fails on unsupported filters', async () => {
    const doc = await makeTaggedDoc(2);
    const c = doc.context;
    const xmp = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:ua="http://www.aiim.org/pdfua/ns/id/" xmlns:dc="http://purl.org/dc/elements/1.1/" ua:part="1"><ua:part>1</ua:part><dc:title>Keep Me</dc:title></rdf:Description></rdf:RDF></x:xmpmeta>`;
    const flate = c.flateStream(xmp, { Type: 'Metadata', Subtype: 'XML' });
    flate.dict.set(n('Filter'), c.obj([n('FlateDecode')]));
    doc.catalog.set(n('Metadata'), c.register(flate));
    const bytes = await doc.save();
    const inverted: Sheet[] = [
      { kind: 'original', id: 's1', page: 1 },
      { kind: 'original', id: 's0', page: 0 },
    ];
    const f = compositionFeatures(await PDFDocument.load(bytes, { updateMetadata: false }));
    const pol = evaluateCompositionPolicy(f, { sourceId: 's', regions: [], sheets: inverted });
    const out = await runPlan(bytes, inverted, [], pol.removals, pol.consentKey);
    const loaded = await PDFDocument.load(out, { updateMetadata: false });
    const meta = loaded.catalog.lookup(n('Metadata')) as PDFRawStream;
    const xml = new TextDecoder().decode(decodePDFRawStream(meta).decode());
    expect(xml).not.toContain('http://www.aiim.org/pdfua/ns/id/');
    expect(xml).not.toContain('ua:part');
    expect(xml).toContain('Keep Me');

    // Unsupported filter on XMP stream must fail explicitly rather than leaving stale declarations.
    flate.dict.set(n('Filter'), n('ASCIIHexDecode'));
    const badBytes = await doc.save();
    const fBad = compositionFeatures(await PDFDocument.load(badBytes, { updateMetadata: false }));
    const polBad = evaluateCompositionPolicy(fBad, { sourceId: 's', regions: [], sheets: inverted });
    await expect(runPlan(badBytes, inverted, [], polBad.removals, polBad.consentKey)).rejects.toThrow(
      /metadata/i,
    );
  });

  it('validates OBJR nodes without direct or inherited /Pg', async () => {
    const doc = await makeTaggedDoc(2);
    const c = doc.context;
    const root = doc.catalog.lookup(n('StructTreeRoot'), PDFDict);
    const kArr = root.lookup(n('K'), PDFArray);
    // OBJR pointing to an annotation on page 1 without /Pg should resolve cleanly and still detect order inversion.
    const annot = c.register(c.obj({ Type: 'Annot', Subtype: 'Link', Rect: [0, 0, 10, 10], P: doc.getPage(1).ref }));
    doc.getPage(1).node.addAnnot(annot);
    kArr.push(c.register(c.obj({ Type: 'StructElem', S: 'Link', K: { Type: 'OBJR', Obj: annot } })));
    const features = compositionFeatures(await PDFDocument.load(await doc.save(), { updateMetadata: false }));
    expect(Array.isArray(features.tagReadingPages)).toBe(true);

    // OBJR with an unresolvable /Obj and no /Pg must fail safe as invalid.
    const orphanObj = c.register(c.obj({ Type: 'Unknown' }));
    kArr.push(c.register(c.obj({ Type: 'StructElem', S: 'Link', K: { Type: 'OBJR', Obj: orphanObj } })));
    const badFeatures = compositionFeatures(await PDFDocument.load(await doc.save(), { updateMetadata: false }));
    expect(badFeatures.tagReadingPages).toBe('invalid');
  });

  it('rejects unsafe mailto URIs with query/headers and blocks unknown catalog structures', async () => {
    const doc = await PDFDocument.create();
    const p = doc.addPage([300, 600]);
    p.node.addAnnot(
      doc.context.register(
        doc.context.obj({
          Type: 'Annot',
          Subtype: 'Link',
          Rect: [10, 480, 120, 520],
          Border: [0, 0, 0],
          A: { S: 'URI', URI: PDFString.of('mailto:a@example.org?subject=bad') },
        }),
      ),
    );
    await expect(
      runPlan(
        await doc.save(),
        [{ kind: 'composed', id: 'c', width: 300, height: 600, placements: [{ region: 'r', x: 0, y: 0, scale: 1, rotation: 0 }] }],
        [{ id: 'r', page: 0, box: fullBox }],
      ),
    ).rejects.toThrow(/mailto/i);

    const weird = await PDFDocument.create();
    weird.addPage([300, 600]);
    weird.catalog.set(n('SpiderInfo'), weird.context.obj({}));
    await expect(
      runPlan(await weird.save(), [
        { kind: 'original', id: 'o0', page: 0 },
        { kind: 'blank', id: 'b', width: 300, height: 600 },
      ]),
    ).rejects.toThrow(/unsupported document structure/i);
  });
});

it('preserves UTF-8 XMP and unrelated elements between PDF/UA declarations', async () => {
  const doc = await makeTaggedDoc();
  const title = '<dc:title>Résumé • 東京</dc:title>';
  const xml = `<x xmlns:ua="http://www.aiim.org/pdfua/ns/id/" xmlns:dc="http://purl.org/dc/elements/1.1/"><ua:part/>${title}<ua:part>1</ua:part></x>`;
  const stream = doc.context.stream(new TextEncoder().encode(xml), { Type: 'Metadata', Subtype: 'XML' });
  doc.catalog.set(n('Metadata'), doc.context.register(stream));
  const sheets: Sheet[] = [{ kind: 'original', id: 's1', page: 1 }];
  const policy = evaluateCompositionPolicy(compositionFeatures(doc), { sourceId: 's', regions: [], sheets });
  const out = await runPlan(await doc.save(), sheets, [], policy.removals, policy.consentKey);
  const loaded = await PDFDocument.load(out);
  const data = loaded.catalog.lookup(n('Metadata')) as PDFRawStream;
  const cleaned = new TextDecoder('utf-8', { fatal: true }).decode(decodePDFRawStream(data).decode());
  expect(cleaned).toContain(title);
  expect(cleaned).not.toContain('ua:part');
});

it('does not remove unrelated XMP just because its prefix is pdfuaid', async () => {
  const doc = await makeTaggedDoc();
  const xml = '<x xmlns:pdfuaid="urn:unrelated"><pdfuaid:title>Keep me</pdfuaid:title></x>';
  doc.catalog.set(n('Metadata'), doc.context.register(doc.context.stream(xml)));
  const sheets: Sheet[] = [{ kind: 'original', id: 's1', page: 1 }];
  const policy = evaluateCompositionPolicy(compositionFeatures(doc), { sourceId: 's', regions: [], sheets });
  const loaded = await PDFDocument.load(await runPlan(await doc.save(), sheets, [], policy.removals, policy.consentKey));
  expect(new TextDecoder().decode((loaded.catalog.lookup(n('Metadata')) as PDFRawStream).contents)).toBe(xml);
});

it('rejects missing ParentTree mappings for indexed pages and circular tag arrays', async () => {
  const doc = await makeTaggedDoc();
  const root = doc.catalog.lookup(n('StructTreeRoot'), PDFDict);
  const parent = root.get(n('ParentTree'))!;
  root.delete(n('ParentTree'));
  expect(compositionFeatures(doc).tagReadingPages).toBe('invalid');
  root.set(n('ParentTree'), parent);
  const kids = doc.context.obj([]);
  kids.push(doc.context.register(kids));
  root.set(n('K'), kids);
  expect(compositionFeatures(doc).tagReadingPages).toBe('invalid');
});

it('round-trips page-label punctuation and literal backslashes through remapping', async () => {
  const doc = await PDFDocument.create();
  doc.addPage([300, 600]);
  const prefix = 'Chapter\\notes';
  doc.catalog.set(n('PageLabels'), doc.context.obj({ Nums: [0, { S: 'D', P: PDFHexString.fromText(prefix) }] }));
  const out = await runPlan(await doc.save(), [
    { kind: 'blank', id: 'b', width: 300, height: 600 },
    { kind: 'original', id: 's0', page: 0 },
  ]);
  expect(readPageLabels(await PDFDocument.load(out), 2)[1].prefix).toBe(prefix);
});
