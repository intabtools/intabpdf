import type { PageScene, Scene } from '../core/editor/scene'

export type History = { past: Scene[]; current: Scene; future: Scene[]; adjustment?: Scene | null }
type Action = Scene | 'undo' | 'redo' | 'finish' | { adjustment: Scene | null }

function samePageScene(a: PageScene | undefined, b: PageScene | undefined): boolean {
  if (!a && !b) return true
  if (!a || !b) return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
  return JSON.stringify(a) === JSON.stringify(b)
}

export function changedPageBetween(prev: Scene, next: Scene): number | null {
  const prevMap = new Map(prev.pages.map((p) => [p.page, p]))
  const nextMap = new Map(next.pages.map((p) => [p.page, p]))
  const allPages = new Set([...prevMap.keys(), ...nextMap.keys()])
  for (const p of [...allPages].sort((a, b) => a - b)) {
    const a = prevMap.get(p)
    const b = nextMap.get(p)
    if (!samePageScene(a, b)) return p
  }
  return null
}

export function history(state: History, action: Action): History {
  // A focused inspector field replaces a single provisional revision. Keep
  // both history stacks intact until the edit ends or another command runs.
  if (typeof action === 'object' && 'adjustment' in action) {
    return { ...state, adjustment: action.adjustment }
  }
  if (state.adjustment) {
    state = { past: [...state.past.slice(-99), state.current], current: state.adjustment, future: [] }
  }
  if (action === 'finish') return state
  const { past, current, future } = state
  if (action === 'undo') {
    return past.length
      ? { past: past.slice(0, -1), current: past.at(-1)!, future: [current, ...future] }
      : state
  }
  if (action === 'redo') {
    return future.length
      ? { past: [...past, current], current: future[0], future: future.slice(1) }
      : state
  }
  if (JSON.stringify(current) === JSON.stringify(action)) return state
  // Each immutable revision contains only lightweight scene JSON, never PDF bytes.
  return { past: [...past.slice(-99), current], current: action, future: [] }
}

export function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}
