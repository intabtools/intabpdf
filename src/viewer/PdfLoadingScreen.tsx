// Dedicated full-view loading screen for InTabPDF document opening lifecycle.
import type { ReactNode } from 'react';
import PaperOrbit from '../components/PaperOrbit';
import './viewer.css';

interface PdfLoadingScreenProps {
  message?: string;
  className?: string;
}

export default function PdfLoadingScreen({
  message = 'Opening PDF…',
  className = '',
}: PdfLoadingScreenProps): ReactNode {
  return (
    <div
      className={`pdf-full-loading-screen ${className}`}
      role="status"
      aria-live="polite"
    >
      <div className="pdf-loading-view">
        <PaperOrbit size={48} />
        <span className="pdf-loading-text">{message}</span>
      </div>
    </div>
  );
}
