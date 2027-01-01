import { Camera, Code2, Eye, FileText, Info, ScanLine } from 'lucide-react';
import type { ReactNode } from 'react';

interface ToolIconProps {
  name: string;
  size?: number;
  strokeWidth?: number;
  className?: string;
}

const toolMarks: Record<string, ReactNode> = {
  image: <>
    <path d="M3 8h12v11H3z" fill="currentColor" fillOpacity=".2" stroke="none" />
    <rect x="3" y="8" width="12" height="11" rx="2" />
    <path d="m4 17 3-4 3 3 2-2 2 3M11 5V4h6l4 4v12a1 1 0 0 1-1 1h-7m4-17v4h4" />
    <circle cx="11" cy="11" r=".7" fill="currentColor" stroke="none" />
  </>,
  'image-export': <>
    <path d="M4 3h9l4 4v13H4z" fill="currentColor" fillOpacity=".2" stroke="none" />
    <path d="M17 9V7l-4-4H4v17h5M13 3v4h4M7 10h4m-4 4h2" />
    <rect x="12" y="12" width="9" height="8" rx="1.4" />
    <path d="m13 18 2-2 2 1 2-2 1 2" />
  </>,
  type: <>
    <path d="M11 4h6l4 4v12H11z" fill="currentColor" fillOpacity=".2" stroke="none" />
    <path d="M11 9V4h6l4 4v12H11v-4m6-12v4h4M3 8h6m-3 0v8M2 16h8m4-3h4m-4 3h4" />
  </>,
  text: <>
    <path d="M4 3h10l4 4v13H4z" fill="currentColor" fillOpacity=".2" stroke="none" />
    <path d="M18 11V7l-4-4H4v17h9m1-17v4h4M7 9h4m-4 4h4m-4 4h4m2-2h8m-3-3 3 3-3 3" />
  </>,
  layers: <>
    <path d="M3 4h6v8H3zm12 0h6v8h-6z" fill="currentColor" fillOpacity=".2" stroke="none" />
    <rect x="3" y="4" width="6" height="8" rx="1" />
    <rect x="15" y="4" width="6" height="8" rx="1" />
    <path d="M6 15v1l6 3 6-3v-1m-6 1v5m-2-2 2 2 2-2" />
  </>,
  scissors: <>
    <path d="M5 3h14v7H5z" fill="currentColor" fillOpacity=".2" stroke="none" />
    <path d="M5 10V3h14v7M3 12h18m-2 2v7H5v-7m4-7h6m-6 10h6" />
  </>,
  grid: <>
    <rect x="3" y="4" width="7" height="6" rx="1" fill="currentColor" fillOpacity=".2" />
    <rect x="14" y="14" width="7" height="6" rx="1" fill="currentColor" fillOpacity=".2" />
    <path d="M14 4h7v6h-7M3 14h7v6H3zM11 8l3 3-3 3" />
  </>,
  rotate: <>
    <path d="m11 7 7 3-3 8-7-3z" fill="currentColor" fillOpacity=".2" />
    <path d="M18 5a8 8 0 1 0 2 12m-2-16v4h-4" />
  </>,
  x: <>
    <path d="M5 3h10l4 4v14H5z" fill="currentColor" fillOpacity=".2" stroke="none" />
    <path d="M5 3h10l4 4v14H5zM15 3v4h4M9 14h6" />
  </>,
  'combine-pages': <>
    <rect x="4" y="2.5" width="16" height="19" rx="2" />
    <path d="M4 12h16M8 7.3h8m-8 9.4h8" />
    <path d="M5 4h14v7H5z" fill="currentColor" fillOpacity=".2" stroke="none" />
  </>,
  crop: <>
    <path d="M6 6h12v12H6z" fill="currentColor" fillOpacity=".2" stroke="none" />
    <path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h2m5 0h7a2 2 0 0 1 2 2v7m0 5v2" />
  </>,
  shrink: <>
    <path d="M7 4h10v16H7z" fill="currentColor" fillOpacity=".2" stroke="none" />
    <path d="M7 4h10v5M7 15v5h10v-5M3 12h6m-2-2 2 2-2 2m14-2h-6m2-2-2 2 2 2" />
  </>,
  lock: <>
    <path d="M12 3l8 3v5c0 5-4 8-8 10-4-2-8-5-8-10V6z" fill="currentColor" fillOpacity=".2" />
    <rect x="9" y="10" width="6" height="5" rx="1" />
    <path d="M10 10V8a2 2 0 0 1 4 0v2" />
  </>,
  unlock: <>
    <rect x="5" y="10" width="14" height="10" rx="2" fill="currentColor" fillOpacity=".2" />
    <path d="M9 10V7a4 4 0 0 1 7-2m-4 9v2" />
  </>,
  pen: <>
    <path d="m17 3 4 4-9 9-5 1 1-5z" fill="currentColor" fillOpacity=".2" />
    <path d="m15 5 4 4M3 20c2-4 4 3 7 0 2-2 4 0 7 0h4" />
  </>,
};

const toolTones: Record<string, string> = {
  image: 'create',
  type: 'create',
  layers: 'organize',
  scissors: 'organize',
  grid: 'organize',
  rotate: 'organize',
  crop: 'organize',
  'combine-pages': 'organize',
  x: 'organize',
  shrink: 'compress',
  lock: 'secure',
  unlock: 'secure',
  pen: 'secure',
  'image-export': 'convert',
  text: 'convert',
};

export default function ToolIcon({
  name,
  size = 20,
  strokeWidth,
  className,
}: ToolIconProps): ReactNode {
  if (Object.hasOwn(toolMarks, name)) {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={strokeWidth ?? 1.65}
        strokeLinecap="round"
        strokeLinejoin="round"
        data-tool-tone={toolTones[name]}
        className={className}
        aria-hidden="true"
        focusable="false"
      >
        {toolMarks[name]}
      </svg>
    );
  }

  const Icon = name === 'eye' ? Eye : name === 'info' ? Info : name === 'code' ? Code2 :
    name === 'scan' ? ScanLine : name === 'camera' ? Camera : FileText;
  return <Icon size={size} strokeWidth={strokeWidth ?? 1.8} className={className} />;
}
