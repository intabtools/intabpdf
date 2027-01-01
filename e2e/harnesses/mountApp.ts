// Match production effect ordering. StrictMode's development-only second
// mount can reclaim a workspace that a late cleanup incorrectly released.
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import '../../src/styles/base.css';
import '../../src/styles/tokens.css';
import '../../src/styles/web.css';
import '../../src/styles/materials.css';
import AppRouter from '../../src/platform/AppRouter';
import { getPlatformType } from '../../src/platform';

document.documentElement.dataset.platform = getPlatformType();
createRoot(document.getElementById('root')!).render(createElement(AppRouter));
