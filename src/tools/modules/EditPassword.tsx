import { useEffect, useRef, useState } from 'react';
import { safeUserMessage } from './editPdfMessage';
import PasswordInput from '../../components/PasswordInput';
import { pdfProcessingService } from '../../core/worker/service';
import type { StagedFile } from '../types';

export default function EditPassword({ file, label, onUnlock }: {
  file: StagedFile;
  label: string;
  onUnlock: (bytes: Uint8Array) => void;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function unlock() {
    if (!password || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    setPassword('');
    try {
      const bytes = await pdfProcessingService.execute('unlock', {
        buffer: file.bytes, options: { password, forEditing: true },
      }, { signal: controller.signal });
      if (!controller.signal.aborted) onUnlock(bytes);
    } catch (err) {
      if (!controller.signal.aborted) setError(safeUserMessage(err, 'Cannot unlock this PDF. Check the file or try an unencrypted copy.'));
    } finally {
      request.current = null;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={event => { event.preventDefault(); void unlock(); }}>
      <PasswordInput
        label={<>Password for <bdi>{label}</bdi></>}
        value={password}
        onValueChange={setPassword}
        autoComplete="off"
        required
        disabled={busy}
        labelStyle={{ overflowWrap: 'anywhere' }}
        error={error || undefined}
      />
      {busy ? (
        <button type="button" className="btn btn-secondary" onClick={() => request.current?.abort()}>
          Cancel unlocking
        </button>
      ) : (
        <button type="submit" className="btn btn-secondary" disabled={!password} style={{ marginTop: '8px' }}>
          Unlock for editing
        </button>
      )}
    </form>
  );
}
