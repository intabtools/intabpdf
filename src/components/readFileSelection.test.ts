import { describe, expect, it, vi } from 'vitest';
import { readFileSelection } from './readFileSelection';

describe('partial-retaining file selection', () => {
  it('retains readable files on partial failure and returns failed files with reasons for targeted retry', async () => {
    const files = ['first.pdf', 'second.pdf', 'third.pdf'].map(name => new File([name], name));
    vi.spyOn(files[1], 'arrayBuffer').mockRejectedValueOnce(new DOMException('Unreadable', 'NotReadableError'));

    const first = await readFileSelection(files);
    expect(first.opened.map(file => file.name)).toEqual(['first.pdf', 'third.pdf']);
    expect(first.failed).toEqual(['second.pdf']);
    expect(first.details).toEqual([{ name: 'second.pdf', reason: 'File could not be read.' }]);
    expect(first.failedFiles).toEqual([files[1]]);

    const retry = await readFileSelection(first.failedFiles);
    expect(retry.failed).toEqual([]);
    expect(retry.details).toEqual([]);
    expect(retry.failedFiles).toEqual([]);
    expect(retry.opened.map(file => new TextDecoder().decode(file.bytes))).toEqual(['second.pdf']);
  });

  it('returns no opened files and lists all failures on complete failure', async () => {
    const files = ['first.pdf', 'second.pdf'].map(name => new File([name], name));
    for (const file of files) {
      vi.spyOn(file, 'arrayBuffer').mockRejectedValueOnce(new DOMException('Unreadable', 'NotReadableError'));
    }

    const result = await readFileSelection(files);
    expect(result.opened).toEqual([]);
    expect(result.failed).toEqual(['first.pdf', 'second.pdf']);
    expect(result.details).toEqual([
      { name: 'first.pdf', reason: 'File could not be read.' },
      { name: 'second.pdf', reason: 'File could not be read.' },
    ]);
    expect(result.failedFiles).toEqual(files);
  });

  it('also rejects short reads and empty files with clear reasons while keeping valid files', async () => {
    const valid = new File(['valid'], 'valid.pdf');
    const short = new File(['example'], 'short.pdf');
    const empty = new File([], 'empty.pdf');
    vi.spyOn(short, 'arrayBuffer').mockResolvedValueOnce(new ArrayBuffer(2));

    const result = await readFileSelection([valid, short, empty]);
    expect(result.opened.map(file => file.name)).toEqual(['valid.pdf']);
    expect(result.failed).toEqual(['short.pdf', 'empty.pdf']);
    expect(result.details).toEqual([
      { name: 'short.pdf', reason: 'Incomplete file read.' },
      { name: 'empty.pdf', reason: 'File is empty.' },
    ]);
    expect(result.failedFiles).toEqual([short, empty]);
  });
});
