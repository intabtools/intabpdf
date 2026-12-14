import { StrictMode } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import './styles/base.css';
import './styles/tokens.css';
import './styles/web.css';
import './styles/materials.css';
import AppRouter from './platform/AppRouter';
import { getPlatformType } from './platform';

// Set initial platform attribute on html element and title for desktop
if (typeof document !== 'undefined') {
  const platformType = getPlatformType();
  document.documentElement.dataset.platform = platformType;
  if (platformType === 'electron') {
    document.title = 'InTabPDF';
  } else if (import.meta.env.MODE === 'production' && platformType === 'android') {
    // A website build can also run under the Android platform override.
    document.title = 'InTab PDF';
  }
}

const rootElement = document.getElementById('root');

if (!rootElement) {
  throw new Error('Root element #root was not found.');
}

const app = (
  <StrictMode>
    <AppRouter />
  </StrictMode>
);

// Alternate shells are client-only. Hydrate only the public website layout.
function usesWebShell() {
  const shell = new URLSearchParams(location.search).get('shell');
  if (shell === 'web' || shell === 'app') return shell === 'web';
  try {
    return localStorage.getItem('intab.shell') !== 'app';
  } catch {
    return true;
  }
}

if (
  import.meta.env.MODE === 'production' &&
  rootElement.hasChildNodes() &&
  getPlatformType() === 'web' &&
  usesWebShell()
) {
  hydrateRoot(rootElement, app);
} else {
  createRoot(rootElement).render(app);
}
