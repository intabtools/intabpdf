import { createRequire } from 'node:module';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { findPdf, findPdfs } = require('../../electron/args.cjs') as {
  findPdf: (argv: string[]) => string | null;
  findPdfs: (argv: string[]) => string[];
};
const { isEditorUrl } = require('../../electron/security.cjs') as {
  isEditorUrl: (url: string) => boolean;
};

describe('Electron multi-window helpers', () => {
  it('extracts multiple unique PDF paths including spaces, Unicode, and file:// URLs', () => {
    const argv = [
      '/app/intabpdf',
      '--some-flag',
      '/tmp/My First Doc.pdf',
      'file:///tmp/%C3%9Cber%20Report.pdf',
      '/tmp/My First Doc.pdf', // duplicate skipped
      '/tmp/notes.txt',
      '/tmp/third.PDF',
    ];
    expect(findPdfs(argv)).toEqual([
      path.resolve('/tmp/My First Doc.pdf'),
      path.resolve('/tmp/Über Report.pdf'),
      path.resolve('/tmp/third.PDF'),
    ]);
    expect(findPdf(argv)).toBe(path.resolve('/tmp/My First Doc.pdf'));
  });

  it('recognizes Editor URLs across BrowserRouter and HashRouter', () => {
    expect(isEditorUrl('http://localhost:5173/editor')).toBe(true);
    expect(isEditorUrl('http://localhost:5173/editor/foo')).toBe(true);
    expect(isEditorUrl('file:///app/dist/index.html#/editor')).toBe(true);
    expect(isEditorUrl('file:///app/dist/index.html#/editor?from=viewer')).toBe(true);
    expect(isEditorUrl('file:///app/dist/index.html#/viewer')).toBe(false);
    expect(isEditorUrl('https://evil.example/viewer')).toBe(false);
  });
});
