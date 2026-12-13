import { memo } from 'react';
import './paper-orbit.css';

// The two views exchange depth at the outer tangents, clear of the document.
function OrbitingSheet({ behind = false }: { behind?: boolean }) {
  return (
    <g transform="translate(48 48)">
      <g className={behind ? 'paper-orbit-sheet paper-orbit-back' : 'paper-orbit-sheet'}>
        <g className="paper-orbit-bank">
          <path
            d="M-7-7Q-7-9.5-4.5-9.5H.7L7-3.2V6Q7 9.5 3.5 9.5H-4Q-7 9.5-7 6.5Z"
            fill="var(--orbit-mid)"
            stroke="var(--bg)"
            strokeWidth="3.8"
            paintOrder="stroke"
            strokeLinejoin="round"
          />
          <path d="M.7-9.5L7-3.2H2.8Q.7-3.2.7-5.3Z" fill="var(--orbit-ink)" />
        </g>
      </g>
    </g>
  );
}

export default memo(function PaperOrbit({ size }: { size: number }) {
  return (
    <svg
      className="paper-orbit"
      width={size}
      height={size}
      viewBox="0 0 96 96"
      aria-hidden="true"
      focusable="false"
    >
      <OrbitingSheet behind />
      <g transform="translate(48 48) scale(1.14) translate(-50 -50)">
        <path d="M32 20H58L75 37V70Q75 80 65 80H35Q25 80 25 70V27Q25 20 32 20Z" fill="var(--accent)" />
        <path d="M58 20L75 37H64Q58 37 58 31Z" fill="var(--orbit-fold)" />
        <rect x="38" y="44" width="8.5" height="8.5" rx="2.8" fill="var(--orbit-fold)" />
        <rect x="38" y="56" width="8.5" height="13" rx="2.8" fill="var(--orbit-ink)" />
        <path
          d="M53 58h10M53 65h7"
          fill="none"
          stroke="var(--orbit-ink)"
          opacity=".82"
          strokeWidth="3.8"
          strokeLinecap="round"
        />
      </g>
      <OrbitingSheet />
    </svg>
  );
});
