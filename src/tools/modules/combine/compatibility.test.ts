import { expect, it } from 'vitest';
import { exportIssue } from './compatibility';
import { safeUserMessage } from '../editPdfMessage';

const fallback = 'Try another PDF.';
it.each([
  'Expected instance of PDFNumber, but got instance of PDFDict',
  'Cannot read properties of undefined (reading "lookup")',
  'Invalid PDF structure. {"object":42}',
  'Unexpected token /Root in xref',
  'TypeError: Cannot read property of null',
  'Invalid PDF UserUnit.',
])('keeps internal PDF diagnostics out of user feedback: %s', (message) => {
  expect(safeUserMessage(new Error(message), fallback)).toBe(fallback);
});

it('gives safe encryption advice and retains actionable access errors', () => {
  const diagnostic = new Error(
    'Unsupported PDF encryption (V=4, R=4, 128 bits). Supply an unencrypted copy.',
  );
  expect(safeUserMessage(diagnostic, fallback)).toBe(
    'Unsupported PDF encryption. Supply an unencrypted copy.',
  );
  for (const message of [
    'Incorrect password. Try again.',
    'This PDF has restricted permissions. Ask its owner for an unrestricted copy.',
  ])
    expect(safeUserMessage(new Error(message), fallback)).toBe(message);
  expect(exportIssue(new Error('consent failure in PDFDict.get'))).toBe(
    'Confirm the required document changes before exporting.',
  );
});
