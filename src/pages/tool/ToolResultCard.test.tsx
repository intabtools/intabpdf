import { describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import ToolResultCard from './ToolResultCard';
import { getToolById } from '../../tools/registry';
import type { StagedFile, ToolDefinition } from '../../tools/types';

const BASE_TOOL: ToolDefinition = {
  id: 'compress',
  name: 'Compress PDF',
  description: 'Reduce file size',
  category: 'Shrink and secure',
  icon: 'compress',
  fileType: 'pdf',
  actionVerb: 'Compress',
  noun: 'PDF',
  multipleFiles: true,
  outputName: 'compressed.pdf',
  availability: 'available',
  options: [],
};

const SAMPLE_BYTES = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 52]);
const STAGED_FILES = [
  { id: 'f1', name: 'sample.pdf', size: 1024, bytes: SAMPLE_BYTES },
];

describe('ToolResultCard Platform Share PDF Regression Tests', () => {
  it('renders Share PDF on Android when output is a PDF and handler is provided', () => {
    const html = renderToString(
      <ToolResultCard
        tool={BASE_TOOL}
        stagedFiles={STAGED_FILES}
        outputBytes={SAMPLE_BYTES}
        extraState={{}}
        customFileName="report-compressed"
        onCustomFileNameChange={vi.fn()}
        defaultBaseName="sample-compressed"
        outputExtension=".pdf"
        isSaved={false}
        isZipOutput={false}
        platformType="android"
        onDownload={vi.fn()}
        onViewPdf={vi.fn()}
        onSharePdf={vi.fn()}
        onStartOver={vi.fn()}
      />,
    );

    expect(html).toContain('aria-label="Share PDF"');
    expect(html).toContain('Share PDF');
    expect(html).toContain('Open in Viewer');
    expect(html).toContain('Save PDF');
  });

  it('omits Share PDF on Website and Electron Desktop for PDF outputs', () => {
    for (const platformType of ['web', 'electron'] as const) {
      const html = renderToString(
        <ToolResultCard
          tool={BASE_TOOL}
          stagedFiles={STAGED_FILES}
          outputBytes={SAMPLE_BYTES}
          extraState={{}}
          customFileName=""
          onCustomFileNameChange={vi.fn()}
          defaultBaseName="sample-compressed"
          outputExtension=".pdf"
          isSaved={false}
          isZipOutput={false}
          platformType={platformType}
          onDownload={vi.fn()}
          onViewPdf={vi.fn()}
          onSharePdf={vi.fn()}
          onStartOver={vi.fn()}
        />,
      );

      expect(html).not.toContain('Share PDF');
      expect(html).not.toContain('aria-label="Share PDF"');
    }
  });

  it('omits Share PDF on Android for non-PDF outputs (.zip, .txt, .png)', () => {
    const nonPdfCases = [
      { extension: '.zip', isZip: true, toolId: 'split' },
      { extension: '.txt', isZip: false, toolId: 'extract-text' },
      { extension: '.png', isZip: false, toolId: 'pdf-to-images' },
    ];

    for (const { extension, isZip, toolId } of nonPdfCases) {
      const html = renderToString(
        <ToolResultCard
          tool={{ ...BASE_TOOL, id: toolId }}
          stagedFiles={STAGED_FILES}
          outputBytes={SAMPLE_BYTES}
          extraState={{}}
          customFileName=""
          onCustomFileNameChange={vi.fn()}
          defaultBaseName="sample-output"
          outputExtension={extension}
          isSaved={false}
          isZipOutput={isZip}
          platformType="android"
          onDownload={vi.fn()}
          onViewPdf={vi.fn()}
          onSharePdf={vi.fn()}
          onStartOver={vi.fn()}
        />,
      );

      expect(html).not.toContain('Share PDF');
    }
  });

  it('shows disabled Sharing… state while native share handoff is in flight', () => {
    const html = renderToString(
      <ToolResultCard
        tool={BASE_TOOL}
        stagedFiles={STAGED_FILES}
        outputBytes={SAMPLE_BYTES}
        extraState={{}}
        customFileName=""
        onCustomFileNameChange={vi.fn()}
        defaultBaseName="sample-compressed"
        outputExtension=".pdf"
        isSaved={false}
        isZipOutput={false}
        platformType="android"
        onDownload={vi.fn()}
        onViewPdf={vi.fn()}
        onSharePdf={vi.fn()}
        isSharing={true}
        onStartOver={vi.fn()}
      />,
    );

    expect(html).toContain('Sharing…');
    expect(html).toContain('disabled=""');
  });
});

describe('ToolResultCard Phase 4 accessibility', () => {
  it('avoids nested role="status" inside the outer aria-live="polite" results region', () => {
    const extractTool = getToolById('extract-text')!;
    const stagedFile: StagedFile = {
      id: 'scan-1',
      name: 'scan.pdf',
      size: 1024,
      bytes: new Uint8Array(10),
    };

    const html = renderToString(
      <ToolResultCard
        tool={extractTool}
        stagedFiles={[stagedFile]}
        outputBytes={new Uint8Array(0)}
        extraState={{ hasImages: true, wordCount: 0 }}
        customFileName=""
        onCustomFileNameChange={() => {}}
        defaultBaseName="extracted-scan"
        outputExtension=".txt"
        isSaved={false}
        isZipOutput={false}
        platformType="web"
        onDownload={() => {}}
        onViewPdf={() => {}}
        onStartOver={() => {}}
      />
    );

    expect(html).toContain('aria-live="polite"');
    expect(html).toContain('notice-banner-warning');
    expect(html).toContain('Image-based PDF (OCR required)');
    expect(html).not.toContain('role="status"');
  });
});
