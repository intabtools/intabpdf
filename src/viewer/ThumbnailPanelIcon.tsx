interface ThumbnailPanelIconProps {
  size: number;
  right: boolean;
}

export default function ThumbnailPanelIcon({ size, right }: ThumbnailPanelIconProps) {
  const thumbnailX = right ? 16 : 5;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <rect x="2" y="3" width="20" height="18" rx="2" />
      <path d={right ? 'M13 3v18M5.5 8h4M5.5 12h3' : 'M11 3v18M14.5 8h4M14.5 12h3'} />
      <rect x={thumbnailX} y="6.5" width="3" height="4" rx=".5" />
      <rect x={thumbnailX} y="13.5" width="3" height="4" rx=".5" />
    </svg>
  );
}
