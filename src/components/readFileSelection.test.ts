import { describe, expect, it, vi } from 'vitest';
import { readFileSelection } from './readFileSelection';

describe('atomic file selection', () => {
  it.each([[0], [1], [2], [0, 1, 2]].map(indices => ({ indices })))(
    'rejects the entire selection on failure at $indices and retries in order',
    async ({ indices }) => {
      const files = ['first.pdf', 'second.pdf', 'third.pdf'].map(name => new File([name], name));
      for (const index of indices) {
        vi.spyOn(files[index], 'arrayBuffer').mockRejectedValueOnce(new DOMException('Unreadable', 'NotReadableError'));
      }
      expect(await readFileSelection(files)).toEqual({
        opened: [],
        failed: indices.map(index => files[index].name),
      });
      const retry = await readFileSelection(files);
      expect(retry.failed).toEqual([]);
      expect(retry.opened.map(file => new TextDecoder().decode(file.bytes))).toEqual(files.map(file => file.name));
    },
  );

  it('also rejects short reads and empty files', async () => {
    const short = new File(['example'], 'short.pdf');
    vi.spyOn(short, 'arrayBuffer').mockResolvedValueOnce(new ArrayBuffer(2));
    expect(await readFileSelection([short, new File([], 'empty.pdf')])).toEqual({
      opened: [], failed: ['short.pdf', 'empty.pdf'],
    });
  });
});
