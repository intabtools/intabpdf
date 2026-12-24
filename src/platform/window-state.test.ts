import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const localRequire = createRequire(import.meta.url);
const windowStateModule = localRequire(resolve(__dirname, '../../electron/window-state.cjs')) as {
  DEFAULT_WINDOW_WIDTH: number;
  DEFAULT_WINDOW_HEIGHT: number;
  MIN_WINDOW_WIDTH: number;
  MIN_WINDOW_HEIGHT: number;
  resolveWindowState: (args: {
    saved: unknown;
    primaryWorkArea?: { x: number; y: number; width: number; height: number };
    displays?: Array<{ workArea: { x: number; y: number; width: number; height: number } }>;
  }) => {
    width: number;
    height: number;
    x?: number;
    y?: number;
    minWidth: number;
    minHeight: number;
    maximized: boolean;
  };
  loadSavedWindowState: (statePath: string) => unknown;
  writeWindowState: (statePath: string, data: Record<string, unknown>) => void;
  attachWindowStatePersistence: (
    win: {
      on: (event: string, cb: () => void) => void;
      isDestroyed: () => boolean;
      isMaximized: () => boolean;
      isMinimized: () => boolean;
      isFullScreen: () => boolean;
      getBounds: () => { x: number; y: number; width: number; height: number };
      getNormalBounds?: () => { x: number; y: number; width: number; height: number };
    },
    statePath: string,
    initialBounds?: { x?: number; y?: number; width: number; height: number },
  ) => void;
};

describe('Electron window sizing and local state persistence', () => {
  const dirs: string[] = [];

  afterEach(() => {
    while (dirs.length > 0) {
      const dir = dirs.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('defaults to 1280x800 with 800x600 minimum and never forces maximization', () => {
    const resolved = windowStateModule.resolveWindowState({
      saved: null,
      primaryWorkArea: { x: 0, y: 0, width: 1920, height: 1040 },
    });

    expect(resolved).toEqual({
      width: 1280,
      height: 800,
      minWidth: 800,
      minHeight: 600,
      maximized: false,
    });
  });

  it('clamps default dimensions cleanly to smaller or scaled laptop work areas', () => {
    const resolved = windowStateModule.resolveWindowState({
      saved: null,
      primaryWorkArea: { x: 0, y: 28, width: 1280, height: 700 },
    });

    expect(resolved).toEqual({
      width: 1280,
      height: 700,
      minWidth: 800,
      minHeight: 600,
      maximized: false,
    });
  });

  it('clamps partially off-screen saved bounds back inside the active display work area', () => {
    const resolved = windowStateModule.resolveWindowState({
      saved: { x: 1500, y: 800, width: 1100, height: 760, maximized: false },
      primaryWorkArea: { x: 0, y: 0, width: 1920, height: 1040 },
      displays: [{ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }],
    });

    expect(resolved).toEqual({
      width: 1100,
      height: 760,
      x: 820,
      y: 280,
      minWidth: 800,
      minHeight: 600,
      maximized: false,
    });
  });

  it('discards stale coordinates when a secondary monitor disconnects', () => {
    const resolved = windowStateModule.resolveWindowState({
      saved: { x: 2200, y: 120, width: 1200, height: 820, maximized: true },
      primaryWorkArea: { x: 0, y: 0, width: 1440, height: 860 },
      displays: [{ workArea: { x: 0, y: 0, width: 1440, height: 860 } }],
    });

    expect(resolved).toEqual({
      width: 1200,
      height: 820,
      minWidth: 800,
      minHeight: 600,
      maximized: true,
    });
    expect(resolved.x).toBeUndefined();
    expect(resolved.y).toBeUndefined();
  });

  it('persists normal bounds and maximized flag locally on close', () => {
    const dir = mkdtempSync(join(tmpdir(), 'intabpdf-ws-'));
    dirs.push(dir);
    const statePath = join(dir, 'window-state.json');

    const handlers = new Map<string, () => void>();
    let maximized = false;
    let currentBounds = { x: 100, y: 80, width: 1120, height: 740 };
    const normalBounds = { x: 100, y: 80, width: 1120, height: 740 };

    const win = {
      on: (event: string, cb: () => void) => handlers.set(event, cb),
      isDestroyed: () => false,
      isMaximized: () => maximized,
      isMinimized: () => false,
      isFullScreen: () => false,
      getBounds: () => currentBounds,
      getNormalBounds: () => normalBounds,
    };

    windowStateModule.attachWindowStatePersistence(win, statePath, currentBounds);
    maximized = true;
    currentBounds = { x: 0, y: 0, width: 1920, height: 1040 };
    handlers.get('maximize')!();
    handlers.get('close')!();

    expect(JSON.parse(readFileSync(statePath, 'utf8'))).toEqual({
      x: 100,
      y: 80,
      width: 1120,
      height: 740,
      maximized: true,
    });

    writeFileSync(statePath, '{corrupt', 'utf8');
    expect(windowStateModule.loadSavedWindowState(statePath)).toBeNull();
    vi.restoreAllMocks();
  });
});
