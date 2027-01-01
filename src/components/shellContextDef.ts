import { createContext } from 'react';

export type ShellMode = 'web' | 'app';
export type ActiveWorkspaceMode = 'none' | 'viewer' | 'editor' | 'combine-pages';

export interface ShellContextType {
  shell: ShellMode;
  setShell: (mode: ShellMode) => void;
  showAppLayout: boolean;
  setShowAppLayout: (show: boolean | ((prev: boolean) => boolean)) => void;
  activeWorkspace?: ActiveWorkspaceMode;
  setActiveWorkspace?: (mode: ActiveWorkspaceMode) => void;
  isDark?: boolean;
  toggleTheme?: () => void;
}

export const ShellContext = createContext<ShellContextType | null>(null);
