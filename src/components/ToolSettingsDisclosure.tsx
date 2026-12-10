import type { ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';

export default function ToolSettingsDisclosure({
  title,
  description,
  icon,
  children,
}: {
  title: string;
  description: string;
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <details className="tool-advanced" open>
      <summary>
        <span className="tool-advanced-icon" aria-hidden="true">{icon}</span>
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
