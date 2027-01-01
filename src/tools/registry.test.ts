import { describe, expect, it } from 'vitest';
import {
  TOOL_CATEGORIES,
  TOOLS,
  getAvailableTools,
  getComingSoonTools,
  getToolById,
  getToolsByCategory,
  isToolImplemented,
  validateRegistry,
} from './registry';

describe('tools/registry', () => {
  it('contains all 4 tool categories from concept art', () => {
    expect(TOOL_CATEGORIES).toEqual([
      'Create',
      'Organize',
      'Shrink and secure',
      'Sign and convert',
    ]);
  });

  it('contains all 15 registered tools', () => {
    expect(TOOLS.length).toBe(15);
  });

  it('has unique IDs for every tool', () => {
    const ids = TOOLS.map((t) => t.id);
    const uniqueIds = new Set(ids);
    expect(uniqueIds.size).toBe(ids.length);
  });

  it('assigns every tool to a recognized category', () => {
    TOOLS.forEach((tool) => {
      expect(TOOL_CATEGORIES).toContain(tool.category);
      expect(tool.name).toBeTruthy();
      expect(tool.description).toBeTruthy();
      expect(tool.actionVerb).toBeTruthy();
      expect(tool.noun).toBeTruthy();
      expect(tool.outputName).toBeTruthy();
      expect(Array.isArray(tool.options)).toBe(true);
      expect(['available', 'coming-soon']).toContain(tool.availability);
      expect(typeof tool.multipleFiles).toBe('boolean');
    });
  });

  it('correctly designates single-file vs multi-file tools', () => {
    const singleFileIds = ['combine-pages', 'crop', 'protect', 'unlock', 'sign', 'reorder', 'remove-pages', 'split', 'text-to-pdf'];
    const multiFileIds = ['images-to-pdf', 'merge', 'rotate', 'compress', 'pdf-to-images', 'extract-text'];

    singleFileIds.forEach((id) => {
      const tool = getToolById(id);
      expect(tool).toBeDefined();
      expect(tool?.multipleFiles).toBe(false);
    });

    multiFileIds.forEach((id) => {
      const tool = getToolById(id);
      expect(tool).toBeDefined();
      expect(tool?.multipleFiles).toBe(true);
    });
  });

  it('retrieves tools by ID', () => {
    const mergeTool = getToolById('merge');
    expect(mergeTool).toBeDefined();
    expect(mergeTool?.name).toBe('Merge');
    expect(mergeTool?.category).toBe('Organize');
    expect(mergeTool?.outputName).toBe('merged.pdf');
    expect(mergeTool?.availability).toBe('available');

    const compressTool = getToolById('compress');
    expect(compressTool).toBeDefined();
    expect(compressTool?.name).toBe('Compress');
    expect(compressTool?.availability).toBe('available');

    const protectTool = getToolById('protect');
    expect(protectTool).toBeDefined();
    expect(protectTool?.name).toBe('Protect');
    expect(protectTool?.availability).toBe('available');

    const nonExistent = getToolById('unknown-tool');
    expect(nonExistent).toBeUndefined();
  });

  it('retrieves tools by category', () => {
    const createTools = getToolsByCategory('Create');
    expect(createTools.map((t) => t.id)).toEqual(['images-to-pdf', 'text-to-pdf']);

    const organizeTools = getToolsByCategory('Organize');
    expect(organizeTools.map((t) => t.id)).toEqual([
      'merge',
      'split',
      'reorder',
      'rotate',
      'remove-pages',
      'crop',
      'combine-pages',
    ]);

    const shrinkTools = getToolsByCategory('Shrink and secure');
    expect(shrinkTools.map((t) => t.id)).toEqual(['compress', 'protect', 'unlock']);

    const signTools = getToolsByCategory('Sign and convert');
    expect(signTools.map((t) => t.id)).toEqual(['sign', 'pdf-to-images', 'extract-text']);
  });

  it('distinguishes available vs coming soon tools', () => {
    const available = getAvailableTools();
    expect(available.map((t) => t.id).sort()).toEqual([
      'combine-pages',
      'compress',
      'crop',
      'extract-text',
      'images-to-pdf',
      'merge',
      'pdf-to-images',
      'protect',
      'remove-pages',
      'reorder',
      'rotate',
      'sign',
      'split',
      'text-to-pdf',
      'unlock',
    ]);

    const comingSoon = getComingSoonTools();
    expect(comingSoon.length).toBe(0);

    expect(isToolImplemented('sign')).toBe(true);
    expect(isToolImplemented('reorder')).toBe(true);
    expect(isToolImplemented('text-to-pdf')).toBe(true);
    expect(isToolImplemented('images-to-pdf')).toBe(true);
    expect(isToolImplemented('pdf-to-images')).toBe(true);
    expect(isToolImplemented('merge')).toBe(true);
    expect(isToolImplemented('rotate')).toBe(true);
    expect(isToolImplemented('remove-pages')).toBe(true);
    expect(isToolImplemented('split')).toBe(true);
    expect(isToolImplemented('compress')).toBe(true);
    expect(isToolImplemented('extract-text')).toBe(true);
    expect(isToolImplemented('protect')).toBe(true);
    expect(isToolImplemented('unlock')).toBe(true);
  });

  it('passes comprehensive registry validation', () => {
    const { valid, errors } = validateRegistry();
    expect(valid).toBe(true);
    expect(errors).toHaveLength(0);
  });

  it('lazy component loaders resolve properly for available tools', async () => {
    const available = getAvailableTools();
    for (const tool of available) {
      expect(tool.component).toBeDefined();
      const mod = await tool.component!();
      expect(mod.default).toBeDefined();
      expect(typeof mod.default).toBe('function');
    }
  });

  it('has options for rotate tool supporting direction and page selection', () => {
    const rotate = getToolById('rotate');
    expect(rotate).toBeDefined();
    expect(rotate?.options.some((opt) => opt.id === 'all-pages')).toBe(true);
    expect(rotate?.options.some((opt) => opt.description.includes('Off lets you pick pages'))).toBe(true);
    const cwOption = rotate?.options.find((opt) => opt.id === 'cw');
    expect(cwOption).toBeDefined();
    expect(cwOption?.defaultValue).toBe(true);
  });
});
