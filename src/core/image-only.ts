// Keep only numeric geometry across the boundary between source and output.
import {
  degrees,
  PDFArray,
  PDFBool,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFNumber,
  PDFStream,
  type PDFPage,
} from 'pdf-lib';
import { loadEditablePdf } from './editablePdf';
import { drawFittedImage } from './images-to-pdf';

const name = PDFName.of;
const appearanceError = 'This PDF has unsupported or unreliable form appearances.';

function box(array: PDFArray) {
  if (array.size() !== 4) throw new Error('Invalid PDF page box.');
  const values = array.asArray().map((_, i) => array.lookup(i, PDFNumber).asNumber());
  if (!values.every(Number.isFinite) || values[0] >= values[2] || values[1] >= values[3]) {
    throw new Error('Invalid PDF page box.');
  }
  return values;
}

function checkWidgets(page: PDFPage) {
  const annotations = page.node.Annots();
  let widgets = 0;
  for (let i = 0; annotations && i < annotations.size(); i++) {
    const widget = annotations.lookup(i, PDFDict);
    if (widget.lookup(name('Subtype')) !== name('Widget')) continue;
    widgets++;
    const normal = widget.lookupMaybe(name('AP'), PDFDict)?.lookup(name('N'));
    const state = widget.lookupMaybe(name('AS'), PDFName);
    const appearance = normal instanceof PDFDict && state ? normal.lookup(state) : normal;
    if (!(appearance instanceof PDFStream) || !appearance.getContentsSize()) {
      throw new Error(appearanceError);
    }
    box(appearance.dict.lookup(name('BBox'), PDFArray));
    box(widget.lookup(name('Rect'), PDFArray));
    if (normal instanceof PDFDict) {
      const parent = widget.lookupMaybe(name('Parent'), PDFDict);
      const value = widget.lookup(name('V')) ?? parent?.lookup(name('V'));
      if (state !== name('Off') && value !== state) throw new Error(appearanceError);
      if (
        state === name('Off') &&
        value instanceof PDFName &&
        normal.has(value) &&
        value !== state
      ) {
        throw new Error(appearanceError);
      }
    }
  }
  return widgets;
}

export function inspectPage(page: PDFPage) {
  const media = box(page.node.MediaBox());
  const crop = box(page.node.CropBox() ?? page.node.MediaBox());
  const rotation = page.getRotation().angle;
  const unit = page.node.lookupMaybe(name('UserUnit'), PDFNumber)?.asNumber() ?? 1;
  if (
    !Number.isFinite(unit) ||
    unit <= 0 ||
    unit > 75000 ||
    !Number.isInteger(rotation / 90) ||
    crop[0] < media[0] ||
    crop[1] < media[1] ||
    crop[2] > media[2] ||
    crop[3] > media[3]
  ) {
    throw new Error('Unsupported PDF page geometry, rotation or UserUnit.');
  }
  return {
    media,
    crop,
    rotation: ((rotation % 360) + 360) % 360,
    unit,
    widgets: checkWidgets(page),
  };
}

export async function inspectImageOnlySource(bytes: Uint8Array) {
  if (!bytes.length) throw new Error('The provided PDF file is empty.');
  if (bytes.length > 64 * 1024 * 1024) throw new Error('Image-only input exceeds 64 MiB.');
  const doc = await loadEditablePdf(bytes);
  const form = doc.catalog.lookupMaybe(name('AcroForm'), PDFDict);
  if (form?.has(name('XFA'))) throw new Error('XFA forms cannot be safely rendered.');
  if (form?.lookupMaybe(name('NeedAppearances'), PDFBool)?.asBoolean())
    throw new Error(appearanceError);
  if (doc.getPageCount() > 250) {
    throw new Error('Image-only compression requires 1 to 250 pages.');
  }
  // A small destination canvas does not constrain a large source image decode.
  for (const [, object] of doc.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFStream) || object.dict.lookup(name('Subtype')) !== name('Image'))
      continue;
    const width = object.dict.lookup(name('Width'), PDFNumber).asNumber();
    const height = object.dict.lookup(name('Height'), PDFNumber).asNumber();
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0 ||
      width * height > 25000000
    ) {
      throw new Error('Source image exceeds the supported decode limit.');
    }
  }
  return doc.getPages().map(inspectPage);
}

export type EncodedPage = {
  bytes: Uint8Array;
  width: number;
  height: number;
  monochrome: boolean;
};

export async function appendImageOnlyPage(
  output: PDFDocument,
  { media, crop, unit, rotation }: ReturnType<typeof inspectPage>,
  { bytes, width, height, monochrome }: EncodedPage
) {
  const image = monochrome
    ? output.context.register(
        output.context.stream(bytes, {
          Type: 'XObject',
          Subtype: 'Image',
          Width: width,
          Height: height,
          ColorSpace: 'DeviceGray',
          BitsPerComponent: 1,
          Filter: 'FlateDecode',
        })
      )
    : await output.embedJpg(bytes);
  const page = output.addPage();
  page.node.set(name('MediaBox'), output.context.obj(media));
  page.node.set(name('CropBox'), output.context.obj(crop));
  page.node.set(name('UserUnit'), PDFNumber.of(unit));
  page.setRotation(degrees(rotation));
  // PDF.js already displayed the rotation. Undo it inside the crop before /Rotate applies.
  drawFittedImage(
    page,
    image,
    (360 - rotation) % 360,
    crop[0],
    crop[1],
    crop[2] - crop[0],
    crop[3] - crop[1]
  );
}
