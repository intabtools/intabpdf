// Safe validation and Form XObject forwarding for PDF page-level transparency groups (ISO 32000-1 §11.4.7).
import {
  PDFArray,
  PDFBool,
  PDFDict,
  PDFName,
  PDFNumber,
  PDFRawStream,
  type PDFDocument,
  type PDFObject,
  type PDFPage,
  type PDFStream,
} from 'pdf-lib';

const key = PDFName.of;

const ALLOWED_GROUP_KEYS = new Set(['Type', 'S', 'CS', 'I', 'K']);
const DEVICE_BLENDING_SPACES = new Set(['DeviceGray', 'DeviceRGB', 'DeviceCMYK']);
const ARRAY_BLENDING_SPACES = new Set(['ICCBased', 'CalRGB', 'CalGray']);

export type TransparencyClassification =
  | { status: 'none' }
  | { status: 'supported'; reason?: undefined }
  | { status: 'unsupported'; reason: string };

function isSupportedBlendingSpace(
  doc: PDFDocument,
  csRefOrObj: PDFObject,
  resources: PDFDict | undefined,
): boolean {
  const cs = doc.context.lookup(csRefOrObj);
  if (cs instanceof PDFName) {
    const name = cs.decodeText();
    if (DEVICE_BLENDING_SPACES.has(name)) return true;
    // Named color space must resolve through page resources to a supported blending space.
    const named = resources?.lookupMaybe(key('ColorSpace'), PDFDict)?.get(cs);
    if (!named) return false;
    return isSupportedBlendingSpace(doc, named, undefined);
  }
  if (cs instanceof PDFArray && cs.size() === 2) {
    const family = cs.lookup(0);
    if (!(family instanceof PDFName)) return false;
    const familyName = family.decodeText();
    if (!ARRAY_BLENDING_SPACES.has(familyName)) return false;
    const param = cs.lookup(1);
    if (familyName === 'ICCBased') {
      if (!(param instanceof PDFRawStream)) return false;
      const n = param.dict.lookup(key('N'));
      const channels = n instanceof PDFNumber ? n.asNumber() : undefined;
      return channels === 1 || channels === 3 || channels === 4;
    }
    return param instanceof PDFDict;
  }
  return false;
}

// Validate whether a source page's /Group dictionary can be forwarded accurately
// onto a Form XObject when embedding into a composed sheet.
export function classifyTransparencyGroup(page: PDFPage): TransparencyClassification {
  const { node } = page;
  if (!node.has(key('Group'))) return { status: 'none' };
  const raw = node.lookup(key('Group'));
  if (!(raw instanceof PDFDict)) {
    return { status: 'unsupported', reason: 'Page transparency group is malformed.' };
  }
  for (const k of raw.keys()) {
    const name = k.decodeText();
    if (!ALLOWED_GROUP_KEYS.has(name)) {
      return {
        status: 'unsupported',
        reason: `Unsupported transparency group attribute (${name}).`,
      };
    }
  }
  if (raw.has(key('Type')) && raw.lookup(key('Type')) !== key('Group')) {
    return { status: 'unsupported', reason: 'Invalid transparency group type.' };
  }
  if (raw.lookup(key('S')) !== key('Transparency')) {
    return { status: 'unsupported', reason: 'Only /Transparency page groups can be embedded.' };
  }
  if (raw.has(key('I')) && !(raw.lookup(key('I')) instanceof PDFBool)) {
    return { status: 'unsupported', reason: 'Invalid transparency group isolation flag (/I).' };
  }
  if (raw.has(key('K')) && !(raw.lookup(key('K')) instanceof PDFBool)) {
    return { status: 'unsupported', reason: 'Invalid transparency group knockout flag (/K).' };
  }
  if (raw.has(key('CS'))) {
    const csEntry = raw.get(key('CS'))!;
    const resources = node.Resources();
    if (!isSupportedBlendingSpace(page.doc, csEntry, resources)) {
      return {
        status: 'unsupported',
        reason: 'Unsupported transparency blending color space.',
      };
    }
  }
  return { status: 'supported' };
}

// Attach an isolated transparency group dict to the embedded Form XObject mirroring
// the source page's semantics. In PDF (ISO 32000-1 §11.4.7), a page always acts as
// an isolated root group relative to its backdrop; a Form XObject defaults /I to false,
// so we explicitly set /I true to prevent blending into neighboring composed content.
export function applyPageTransparencyGroup(form: PDFStream, sourcePage: PDFPage): void {
  const { node } = sourcePage;
  if (!node.has(key('Group'))) return;
  const check = classifyTransparencyGroup(sourcePage);
  if (check.status !== 'supported') {
    throw new Error(check.status === 'unsupported' ? check.reason : 'Unsupported transparency group.');
  }
  const sourceGroup = node.lookup(key('Group'), PDFDict);
  const groupCopy = sourcePage.doc.context.obj({});
  groupCopy.set(key('Type'), key('Group'));
  groupCopy.set(key('S'), key('Transparency'));
  if (sourceGroup.has(key('CS'))) {
    // Keep the original indirect ref or array/name untouched so ICC/Cal streams are shared, not duplicated.
    const csEntry = sourceGroup.get(key('CS'))!;
    // If /CS is a named color space resolved from Resources.ColorSpace, copy the resolved value onto
    // the group so it remains valid inside the Form XObject's scope.
    const cs = sourcePage.doc.context.lookup(csEntry);
    if (cs instanceof PDFName && !DEVICE_BLENDING_SPACES.has(cs.decodeText())) {
      const resolved = node.Resources()?.lookupMaybe(key('ColorSpace'), PDFDict)?.get(cs);
      if (!resolved) throw new Error('Unsupported transparency blending color space.');
      groupCopy.set(key('CS'), resolved);
    } else {
      groupCopy.set(key('CS'), csEntry);
    }
  }
  // Always isolate the embedded page group to match page-level compositing semantics.
  groupCopy.set(key('I'), PDFBool.True);
  if (sourceGroup.has(key('K'))) {
    groupCopy.set(key('K'), sourceGroup.lookup(key('K'), PDFBool));
  }
  form.dict.set(key('Group'), groupCopy);
}
