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

it('keeps one inspector edit provisional until finish and preserves redo on cancellation', () => {
  const id = newId()
  const object = createRect(newId(), 16, 16)
  const at = (x: number): Scene => ({ id, pages: [{ page: 0, objects: [{ ...object, x }], groups: [] }] })
  const initial: History = { past: [], current: at(16), future: [at(32)] }
  const last = at(123)
  const editing = history(history(initial, { adjustment: at(12) }), { adjustment: last })
  expect(editing.current).toBe(initial.current)
  expect(editing.past).toBe(initial.past)
  expect(editing.future).toBe(initial.future)
  expect(history(history(editing, { adjustment: null }), 'redo').current).toBe(initial.future[0])
  const finished = history(editing, 'finish')
  expect(finished.past).toEqual([initial.current])
  expect(finished.current).toBe(last)
  expect(finished.future).toEqual([])
  expect(history(editing, 'undo')).toEqual(history(finished, 'undo'))
  expect(history(history(finished, 'undo'), 'redo').current).toBe(last)
})
