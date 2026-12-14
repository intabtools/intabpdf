import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';
import ToolSettingsDisclosure from './ToolSettingsDisclosure';

describe('ToolSettingsDisclosure', () => {
  it('starts collapsed by default while keeping child controls rendered in the DOM', () => {
    const html = renderToString(
      <ToolSettingsDisclosure
        title="Advanced text formatting"
        description="Adjust margins, font, spacing and page numbering."
      >
        <div>Margins control</div>
      </ToolSettingsDisclosure>
    );

    expect(html).toContain('<details class="tool-advanced">');
    expect(html).not.toContain('open=""');
    expect(html).toContain('Advanced text formatting');
    expect(html).toContain('Adjust margins, font, spacing and page numbering.');
    expect(html).toContain('Margins control');
  });

  it('supports opt-in defaultOpen when explicitly requested', () => {
    const html = renderToString(
      <ToolSettingsDisclosure
        title="Encryption and permissions"
        description="Choose how the PDF is encrypted."
        defaultOpen
      >
        <div>Algorithm selector</div>
      </ToolSettingsDisclosure>
    );

    expect(html).toContain('<details class="tool-advanced" open="">');
  });
});
