import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import SelectField from './SelectField';
import {
  computeSelectMenuLayout,
  findFirstEnabledIndex,
  findLastEnabledIndex,
  findNextEnabledIndex,
  findTypeaheadIndex,
} from './selectFieldUtils';

describe('SelectField component & accessibility utilities', () => {
  const sizeOptions = [
    { value: 9, label: '9 pt' },
    { value: 11, label: '11 pt' },
    { value: 14, label: '14 pt', disabled: true },
    { value: 16, label: '16 pt' },
  ] as const;

  it('renders accessible closed combobox markup with id and selected label', () => {
    const html = renderToString(
      <SelectField
        id="text-font-size"
        ariaLabel="Size (pt)"
        options={sizeOptions}
        value={11}
        onChange={() => {}}
      />,
    );

    expect(html).toContain('id="text-font-size"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('aria-haspopup="listbox"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-label="Size (pt)"');
    expect(html).toContain('data-value="11"');
    expect(html).toContain('11 pt');
  });

  it('supports compact variant and disabled state', () => {
    const html = renderToString(
      <SelectField
        ariaLabel="Target size unit"
        variant="compact"
        disabled
        options={[
          { value: 'KB', label: 'KB' },
          { value: 'MB', label: 'MB' },
        ]}
        value="KB"
        onChange={() => {}}
      />,
    );

    expect(html).toContain('select-field-trigger compact');
    expect(html).toContain('disabled=""');
    expect(html).toContain('KB');
  });

  it('skips disabled options during keyboard index traversal and Home/End lookup', () => {
    expect(findFirstEnabledIndex(sizeOptions)).toBe(0);
    expect(findLastEnabledIndex(sizeOptions)).toBe(3);
    // Moving forward from index 1 skips disabled index 2 -> lands on 3
    expect(findNextEnabledIndex(sizeOptions, 1, 1)).toBe(3);
    // Moving backward from index 3 skips disabled index 2 -> lands on 1
    expect(findNextEnabledIndex(sizeOptions, 3, -1)).toBe(1);
    // Clamps cleanly at start/end
    expect(findNextEnabledIndex(sizeOptions, 0, -1)).toBe(0);
    expect(findNextEnabledIndex(sizeOptions, 3, 1)).toBe(3);
  });

  it('matches typeahead queries skipping disabled items and cycling single chars', () => {
    const pageOptions = [
      { value: 'last', label: 'Last page (Page 10)' },
      { value: 'first', label: 'First page (Page 1)' },
      { value: '2', label: 'Page 2' },
      { value: '3', label: 'Page 3' },
      { value: '4', label: 'Page 4' },
    ];

    expect(findTypeaheadIndex(pageOptions, 'f', 0)).toBe(1);
    expect(findTypeaheadIndex(pageOptions, 'p', 1)).toBe(2);
    expect(findTypeaheadIndex(pageOptions, 'p', 2)).toBe(3);
    expect(findTypeaheadIndex(pageOptions, 'page 4', 0)).toBe(4);
    expect(findTypeaheadIndex(sizeOptions, '14', 0)).toBe(-1); // disabled
  });

  it('flips menu upward when bottom viewport space is constrained and clamps horizontal edges', () => {
    const downLayout = computeSelectMenuLayout({
      triggerRect: { left: 100, right: 300, top: 120, bottom: 160, width: 200 },
      viewportW: 1280,
      viewportH: 800,
      optionCount: 6,
    });
    expect(downLayout.placement).toBe('bottom');
    expect(downLayout.top).toBe(166);
    expect(downLayout.left).toBe(100);
    expect(downLayout.width).toBe(200);

    const flipLayout = computeSelectMenuLayout({
      triggerRect: { left: 310, right: 380, top: 610, bottom: 652, width: 70 },
      viewportW: 390,
      viewportH: 700,
      optionCount: 12,
      compact: true,
    });
    expect(flipLayout.placement).toBe('top');
    expect(flipLayout.bottom).toBe(96);
    expect(flipLayout.width).toBe(96);
    // Compact mode right-aligns to trigger right edge (380 - 96 = 284), inside viewport
    expect(flipLayout.left).toBe(284);

    // Respects persistent bottom nav chrome (e.g. Android 61px BottomNav bar)
    const navSafeFlip = computeSelectMenuLayout({
      triggerRect: { left: 42, right: 182, top: 520, bottom: 560, width: 140 },
      viewportW: 375,
      viewportH: 812,
      safeTop: 60,
      safeBottom: 751,
      optionCount: 7,
    });
    expect(navSafeFlip.placement).toBe('top');
    expect(navSafeFlip.maxHeight).toBe(260);
    expect(navSafeFlip.width).toBe(168);
  });
});
