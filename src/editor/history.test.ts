import { expect, it } from 'vitest'
import { createRect, type Scene } from '../core/editor/scene'
import { changedPageBetween, history, newId, type History } from './history'

it('caps history, redoes once, detects changed page, and discards a divergent future', () => {
  const initial: Scene = { id: newId(), pages: [] }
  let s: History = { current: initial, past: [], future: [] }
  for (let x = 1; x <= 110; x++) {
    s = history(s, {
      id: initial.id,
      pages: [{ page: 0, objects: [createRect(newId(), x, 0)], groups: [] }],
    })
  }
  expect(s.past).toHaveLength(100)
  const prev = history(s, 'undo')
  expect(prev.current.pages[0].objects[0].x).toBe(109)
  expect(history(prev, 'redo').current).toBe(s.current)
  expect(changedPageBetween(prev.current, s.current)).toBe(0)
  expect(history(prev, initial).future).toHaveLength(0)
})
