import { degrees, PDFDocument, PDFName, PDFNumber, PDFString, rgb } from 'pdf-lib';

export async function imageOnlyFixture() {
  const doc = await PDFDocument.create();
  for (const [i, rotation] of [0, 90, 180, 270].entries()) {
    const page = doc.addPage();
    const x = i % 2 ? -125 : 35;
    const y = i % 2 ? 22 : -100;
    const w = 220.25 + i * 60;
    const h = 300.75 - i * 20;
    page.setMediaBox(x - 30, y - 30, w + 60, h + 60);
    page.setCropBox(x, y, w, h);
    page.setRotation(degrees(rotation));
    page.node.set(PDFName.of('UserUnit'), PDFNumber.of(i === 1 ? 2 : 1));
    page.drawRectangle({ x: x - 29, y, width: 26, height: h, color: rgb(1, 0, 1) });
    page.drawText('HIDDEN', { x, y: y - 20, size: 10 });
    page.drawText('Fine 123.45', { x: x + 35, y: y + 44, size: 7 });
    for (const [j, color] of [rgb(1, 0, 0), rgb(0, 1, 0), rgb(0, 0, 1), rgb(0, 0, 0)].entries()) {
      page.drawRectangle({
        x: x + (j % 2 ? w - 20 : 0),
        y: y + (j >= 2 ? h - 20 : 0),
        width: 20,
        height: 20,
        color,
      });
    }
    page.drawLine({ start: { x, y }, end: { x: x + w, y: y + h }, thickness: 0.75 });
  }
  const page = doc.addPage([400, 250]);
  const form = doc.getForm();
  const field = form.createTextField('example');
  field.setText('VISIBLE 9876');
  field.addToPage(page, { x: 40, y: 110, width: 240, height: 40 });
  const check = form.createCheckBox('checked');
  check.addToPage(page, { x: 300, y: 120, width: 20, height: 20 });
  check.check();
  page.node.addAnnot(
    doc.context.register(
      doc.context.obj({
        Type: 'Annot',
        Subtype: 'Link',
        Rect: [10, 10, 60, 30],
        Border: [0, 0, 0],
        A: { S: 'URI', URI: PDFString.of('https://example.invalid/') },
      })
    )
  );
  const appearance = doc.context.flateStream('0 0 1 rg 0 0 40 20 re f', {
    Type: 'XObject',
    Subtype: 'Form',
    BBox: [0, 0, 40, 20],
  });
  page.node.addAnnot(
    doc.context.register(
      doc.context.obj({
        Type: 'Annot',
        Subtype: 'Square',
        Rect: [100, 15, 140, 35],
        F: 4,
        AP: { N: doc.context.register(appearance) },
      })
    )
  );
  doc.addPage([200, 100]);
  return doc.save();
}
