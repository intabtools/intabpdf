const fs = require('fs');
const path = require('path');

const DEFAULT_WINDOW_WIDTH = 1280;
const DEFAULT_WINDOW_HEIGHT = 800;
const MIN_WINDOW_WIDTH = 800;
const MIN_WINDOW_HEIGHT = 600;
const STATE_FILENAME = 'window-state.json';

function isFiniteRect(rect) {
  return (
    rect != null &&
    typeof rect === 'object' &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height) &&
    rect.width > 0 &&
    rect.height > 0
  );
}

function normalizeWorkArea(area) {
  if (!isFiniteRect(area)) {
    return { x: 0, y: 0, width: DEFAULT_WINDOW_WIDTH, height: DEFAULT_WINDOW_HEIGHT };
  }
  return {
    x: Number.isFinite(area.x) ? Math.round(area.x) : 0,
    y: Number.isFinite(area.y) ? Math.round(area.y) : 0,
    width: Math.max(320, Math.round(area.width)),
    height: Math.max(240, Math.round(area.height)),
  };
}

function intersectRect(a, b) {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0) return null;
  return { width, height, area: width * height };
}

function pickTargetWorkArea(savedRect, primaryWorkArea, displayWorkAreas) {
  if (!Number.isFinite(savedRect.x) || !Number.isFinite(savedRect.y)) {
    return { workArea: primaryWorkArea, hasVisiblePosition: false };
  }
  const minVisibleW = Math.min(120, Math.max(60, Math.round(savedRect.width * 0.25)));
  const minVisibleH = Math.min(80, Math.max(48, Math.round(savedRect.height * 0.25)));
  let best = null;
  let bestArea = 0;

  for (const wa of displayWorkAreas) {
    const hit = intersectRect(savedRect, wa);
    if (hit && hit.width >= minVisibleW && hit.height >= minVisibleH && hit.area > bestArea) {
      best = wa;
      bestArea = hit.area;
    }
  }

  if (!best) {
    return { workArea: primaryWorkArea, hasVisiblePosition: false };
  }
  return { workArea: best, hasVisiblePosition: true };
}

/**
 * Computes initial BrowserWindow dimensions, minimum bounds, optional restored
 * coordinates, and maximized flag constrained cleanly to active display work areas.
 */
function resolveWindowState({ saved, primaryWorkArea, displays = [] }) {
  const primaryWa = normalizeWorkArea(primaryWorkArea);
  const allWorkAreas = (Array.isArray(displays) ? displays : [])
    .map((d) => normalizeWorkArea(d && d.workArea))
    .filter(isFiniteRect);
  if (allWorkAreas.length === 0) allWorkAreas.push(primaryWa);

  const minWidth = Math.min(MIN_WINDOW_WIDTH, primaryWa.width);
  const minHeight = Math.min(MIN_WINDOW_HEIGHT, primaryWa.height);

  const defaultWidth = Math.max(minWidth, Math.min(DEFAULT_WINDOW_WIDTH, primaryWa.width));
  const defaultHeight = Math.max(minHeight, Math.min(DEFAULT_WINDOW_HEIGHT, primaryWa.height));

  if (!isFiniteRect(saved)) {
    return {
      width: defaultWidth,
      height: defaultHeight,
      minWidth,
      minHeight,
      maximized: false,
    };
  }

  const candidate = {
    width: Math.round(saved.width),
    height: Math.round(saved.height),
    x: Number.isFinite(saved.x) ? Math.round(saved.x) : undefined,
    y: Number.isFinite(saved.y) ? Math.round(saved.y) : undefined,
  };

  const { workArea: targetWa, hasVisiblePosition } = pickTargetWorkArea(
    candidate,
    primaryWa,
    allWorkAreas,
  );

  const effMinW = Math.min(MIN_WINDOW_WIDTH, targetWa.width);
  const effMinH = Math.min(MIN_WINDOW_HEIGHT, targetWa.height);
  const width = Math.max(effMinW, Math.min(candidate.width, targetWa.width));
  const height = Math.max(effMinH, Math.min(candidate.height, targetWa.height));

  const result = {
    width,
    height,
    minWidth,
    minHeight,
    maximized: saved.maximized === true,
  };

  if (hasVisiblePosition) {
    const maxX = targetWa.x + Math.max(0, targetWa.width - width);
    const maxY = targetWa.y + Math.max(0, targetWa.height - height);
    result.x = Math.min(Math.max(candidate.x, targetWa.x), maxX);
    result.y = Math.min(Math.max(candidate.y, targetWa.y), maxY);
  }

  return result;
}

function getWindowStatePath(app) {
  if (!app || typeof app.getPath !== 'function') return null;
  try {
    const dir = app.getPath('userData');
    return dir ? path.join(dir, STATE_FILENAME) : null;
  } catch {
    return null;
  }
}

function loadSavedWindowState(statePath) {
  if (!statePath) return null;
  try {
    const raw = fs.readFileSync(statePath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function writeWindowState(statePath, data) {
  if (!statePath || !isFiniteRect(data)) return;
  try {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    const tmpPath = `${statePath}.tmp`;
    fs.writeFileSync(
      tmpPath,
      JSON.stringify({
        width: Math.round(data.width),
        height: Math.round(data.height),
        ...(Number.isFinite(data.x) ? { x: Math.round(data.x) } : {}),
        ...(Number.isFinite(data.y) ? { y: Math.round(data.y) } : {}),
        maximized: Boolean(data.maximized),
      }),
      'utf8',
    );
    fs.renameSync(tmpPath, statePath);
  } catch {
    // Ignore local persistence write errors so window lifecycle is never disrupted.
  }
}

function attachWindowStatePersistence(win, statePath, initialBounds) {
  if (!win || !statePath) return;

  let normalBounds = isFiniteRect(initialBounds) ? { ...initialBounds } : null;
  let timer = null;

  const isNormalState = () =>
    !win.isDestroyed() &&
    !(typeof win.isMaximized === 'function' && win.isMaximized()) &&
    !(typeof win.isMinimized === 'function' && win.isMinimized()) &&
    !(typeof win.isFullScreen === 'function' && win.isFullScreen());

  const captureNormalBounds = () => {
    if (isNormalState() && typeof win.getBounds === 'function') {
      const b = win.getBounds();
      if (isFiniteRect(b)) normalBounds = { ...b };
    }
  };

  const flush = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (win.isDestroyed()) return;
    const maximized = typeof win.isMaximized === 'function' ? win.isMaximized() : false;
    const fromApi =
      typeof win.getNormalBounds === 'function' ? win.getNormalBounds() : null;
    const bounds =
      (isFiniteRect(fromApi) && fromApi) ||
      normalBounds ||
      (typeof win.getBounds === 'function' ? win.getBounds() : null);
    if (!isFiniteRect(bounds)) return;
    writeWindowState(statePath, { ...bounds, maximized });
  };

  const scheduleSave = () => {
    captureNormalBounds();
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 250);
  };

  win.on('resize', scheduleSave);
  win.on('move', scheduleSave);
  win.on('maximize', flush);
  win.on('unmaximize', flush);
  win.on('close', flush);
  win.on('closed', () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  });
}

module.exports = {
  DEFAULT_WINDOW_WIDTH,
  DEFAULT_WINDOW_HEIGHT,
  MIN_WINDOW_WIDTH,
  MIN_WINDOW_HEIGHT,
  resolveWindowState,
  getWindowStatePath,
  loadSavedWindowState,
  writeWindowState,
  attachWindowStatePersistence,
};
