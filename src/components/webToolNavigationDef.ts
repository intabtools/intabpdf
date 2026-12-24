import { createContext, useContext } from 'react';
import { getToolById } from '../tools/registry';
import { EDITOR_ENABLED } from '../config/features';

export type WebNavStage = 'idle' | 'activating' | 'spinner' | 'workspace';

export interface WebNavPending {
  path: string;
  label: string;
  stage: Exclude<WebNavStage, 'idle'>;
}

export interface WebNavError {
  path: string;
  label: string;
  message: string;
}

export interface WebToolNavigationValue {
  enabled: boolean;
  pending: WebNavPending | null;
  error: WebNavError | null;
  navigateToTool: (path: string, label?: string) => boolean;
  cancelNavigation: () => void;
  retryNavigation: () => void;
  clearError: () => void;
}

// Single authoritative lazy module loaders shared by App.tsx and web preloading.
export const loadEditorPage = () => import('../editor/EditorPage');
export const loadViewerPage = () => import('../viewer/ViewerPage');
export const loadToolPage = () => import('../pages/ToolPage');

const PDF_SUFFIX_IDS = new Set(['compress', 'merge', 'split', 'protect', 'unlock', 'sign']);

export function getDestinationLabel(path: string, explicitLabel?: string): string {
  if (explicitLabel) return explicitLabel;
  if (path === '/editor') return 'PDF Editor';
  if (path === '/viewer') return 'PDF Viewer';
  if (path.startsWith('/tool/')) {
    const id = path.slice('/tool/'.length);
    const tool = getToolById(id);
    if (tool) {
      return PDF_SUFFIX_IDS.has(id) ? `${tool.name} PDF` : tool.name;
    }
  }
  return 'tool';
}

export function isWebPreloadablePath(path: string): boolean {
  if (path === '/editor') return EDITOR_ENABLED;
  if (path.startsWith('/tool/')) {
    const tool = getToolById(path.slice('/tool/'.length));
    return Boolean(tool?.availability === 'available' && tool.component);
  }
  return false;
}

export function preloadRouteModule(path: string): Promise<unknown> {
  if (path === '/editor' && EDITOR_ENABLED) {
    return loadEditorPage();
  }
  if (path.startsWith('/tool/')) {
    const tool = getToolById(path.slice('/tool/'.length));
    if (tool?.availability === 'available' && tool.component) {
      return Promise.all([loadToolPage(), tool.component()]);
    }
  }
  return Promise.resolve();
}

const NOOP_CONTEXT: WebToolNavigationValue = {
  enabled: false,
  pending: null,
  error: null,
  navigateToTool: () => false,
  cancelNavigation: () => {},
  retryNavigation: () => {},
  clearError: () => {},
};

export const WebToolNavigationContext = createContext<WebToolNavigationValue>(NOOP_CONTEXT);

export function useWebToolNavigation(): WebToolNavigationValue {
  return useContext(WebToolNavigationContext);
}
