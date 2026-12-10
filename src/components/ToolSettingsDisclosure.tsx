import type { ReactNode } from 'react';
import { ChevronDown, Settings } from 'lucide-react';

export default function ToolSettingsDisclosure({
  title,
  description,
  icon,
  defaultOpen = false,
  children,
}: {
  title: string;
  description: string;
  icon?: ReactNode;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  return (
    <details className="tool-advanced" {...(defaultOpen ? { open: true } : {})}>
      <summary>
        <span className="tool-advanced-icon" aria-hidden="true">
          {icon ?? <Settings size={18} strokeWidth={1.85} />}
        </span>
        <span className="tool-advanced-copy">
          <strong>{title}</strong>
          <small>{description}</small>
        </span>
        <span className="tool-advanced-chevron" aria-hidden="true"><ChevronDown size={18} /></span>
      </summary>
      <div className="tool-advanced-body">{children}</div>
    </details>
  );
}
