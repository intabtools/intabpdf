// Coordinates in a 24-unit square, with the same display-down axes as the scene.
// Only these named, fixed paths can enter the PDF content stream.
type Segment = ['M' | 'L', number, number] | ['C', number, number, number, number, number, number]
const ring: Segment[] = [
  ['M', 12, 2],
  ['C', 17.523, 2, 22, 6.477, 22, 12],
  ['C', 22, 17.523, 17.523, 22, 12, 22],
  ['C', 6.477, 22, 2, 17.523, 2, 12],
  ['C', 2, 6.477, 6.477, 2, 12, 2],
]
const paths = {
  check: [
    ['M', 2, 12],
    ['L', 9, 19],
    ['L', 22, 5],
  ],
  cross: [
    ['M', 4, 4],
    ['L', 20, 20],
    ['M', 20, 4],
    ['L', 4, 20],
  ],
  doubleCheck: [
    ['M', 1, 12],
    ['L', 7, 18],
    ['L', 17, 6],
    ['M', 12, 16],
    ['L', 14, 18],
    ['L', 23, 7],
  ],
  plus: [
    ['M', 3, 12],
    ['L', 21, 12],
    ['M', 12, 3],
    ['L', 12, 21],
  ],
  minus: [
    ['M', 3, 12],
    ['L', 21, 12],
  ],
  warning: [
    ['M', 12, 2],
    ['L', 23, 21],
    ['L', 1, 21],
    ['L', 12, 2],
    ['M', 12, 9],
    ['L', 12, 13],
    ['M', 12, 17],
    ['L', 12, 17.1],
  ],
  information: [...ring, ['M', 12, 7], ['L', 12, 7.1], ['M', 11, 11], ['L', 12, 11], ['L', 12, 17]],
  star: [
    ['M', 12, 1], ['L', 15.3, 8.3], ['L', 23, 9.3], ['L', 17.3, 14.7],
    ['L', 18.8, 22.5], ['L', 12, 18.6], ['L', 5.2, 22.5], ['L', 6.7, 14.7],
    ['L', 1, 9.3], ['L', 8.7, 8.3], ['L', 12, 1],
  ],
  question: [
    ...ring,
    ['M', 9, 9],
    ['C', 9, 5, 15, 5, 15, 9],
    ['C', 15, 11.5, 12, 11.5, 12, 13.5],
    ['M', 12, 17],
    ['L', 12, 17.1],
  ],
} satisfies Record<string, Segment[]>

export type SymbolKind = keyof typeof paths
export const symbolLabels: Record<SymbolKind, string> = {
  check: 'Check mark',
  cross: 'Cross',
  doubleCheck: 'Double check',
  plus: 'Plus',
  minus: 'Minus',
  warning: 'Warning',
  information: 'Information',
  star: 'Star',
  question: 'Question mark',
}

export function symbolPath(kind: SymbolKind, width: number, height: number) {
  return paths[kind].map(([command, ...points]) => ({
    command,
    values: points.map((n, i) => ((n - 12) * (i % 2 ? height : width)) / 24),
  }))
}

export function symbolSvg(kind: SymbolKind, width: number, height: number) {
  return symbolPath(kind, width, height)
    .map(({ command, values }) => command + values.join(' '))
    .join(' ')
}
