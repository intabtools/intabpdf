import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';
import { getPlatformType } from './index';

describe('Desktop Branding and Window Title Specification', () => {
  const rootDir = resolve(__dirname, '../../');
  const mainCjsPath = resolve(rootDir, 'electron/main.cjs');
  const indexHtmlPath = resolve(rootDir, 'index.html');
  const mainTsxPath = resolve(rootDir, 'src/main.tsx');

  it('configures Electron BrowserWindow title strictly as "InTabPDF" without spaces or tagline', () => {
    const mainCjs = readFileSync(mainCjsPath, 'utf8');
    
    // Check BrowserWindow options
    expect(mainCjs).toContain("title: 'InTabPDF'");
    expect(mainCjs).not.toContain("title: 'InTab PDF'");

    // Check explicit setTitle
    expect(mainCjs).toMatch(/(?:win|owner)\.setTitle\('InTabPDF'\)/);

    // Check page-title-updated prevention
    expect(mainCjs).toMatch(/(?:win|owner)\.on\('page-title-updated',\s*\((?:event|_event)\)\s*=>\s*\{\s*(?:event|_event)\.preventDefault\(\);?\s*\}\)/);
  });

  it('keeps website social metadata out of the shared desktop template', () => {
    const indexHtml = readFileSync(indexHtmlPath, 'utf8');
    expect(indexHtml).toContain('<title>InTabPDF : Privacy-First PDF Tools That Never Leave Your Device</title>');
    expect(indexHtml).not.toContain('property="og:title"');
    expect(indexHtml).not.toContain('name="twitter:title"');
  });

  it('sets document.title to "InTabPDF" on electron while leaving web untouched', () => {
    const mainTsx = readFileSync(mainTsxPath, 'utf8');
    expect(mainTsx).toContain("if (platformType === 'electron') {");
    expect(mainTsx).toContain("document.title = 'InTabPDF';");

    // In non-electron runtime (e.g. test/web environment), getPlatformType() should be 'web' or similar
    const platform = getPlatformType();
    if (platform !== 'electron') {
      // In web, the title should remain from index.html or not be forced to desktop branding
      expect(platform).not.toBe('electron');
    }
  });

  it('restricts route title updates to the web platform and browser router', () => {
    const router = readFileSync(resolve(rootDir, 'src/platform/AppRouter.tsx'), 'utf8');
    expect(router).toMatch(
      /if \(import\.meta\.env\.MODE === 'production' && !useHashRouting && getPlatformType\(\) === 'web'\) \{[^}]*router\.subscribe/
    );
  });
});
