import { useEffect, useState } from 'react';
import NoticeBanner from '../../components/NoticeBanner';
import EditPassword from './EditPassword';
import { inspectEditSource } from '../../core/editablePdf';
import { safeUserMessage } from './editPdfMessage';
import type { StagedFile } from '../types';

type Inspection = { encrypted: boolean; pages: number; workingCopy?: Uint8Array } | { error: string };

// Keep plaintext scoped to this tool instance. Reordering preserves file identity,
// while removal, replacement and leaving the tool release the working copies.
export function useEditablePdfs(staged: StagedFile[]) {
  const [checks, setChecks] = useState(new Map<StagedFile, Inspection>());
  const [previous, setPrevious] = useState(staged);
  if (previous !== staged) {
    setPrevious(staged);
    const current = new Set(staged);
    setChecks(new Map([...checks].filter(([file]) => current.has(file))));
  }

  // Inspect one file at a time. Never publish a result from an obsolete selection.
  const next = staged.find(file => !checks.has(file));
  useEffect(() => {
    if (!next) return;
    let active = true;
    function record(file: StagedFile, check: Inspection) {
      if (active) setChecks(prev => new Map(prev).set(file, check));
    }
    void inspectEditSource(next.bytes).then(
      info => record(next, info),
      (err: unknown) =>
        record(next, {
          error: safeUserMessage(err, 'Cannot inspect this PDF. Its structure may be damaged or unsupported.'),
        }),
    );
    return () => { active = false; };
  }, [next]);

  const files = staged.map(file => {
    const check = checks.get(file);
    return check && 'workingCopy' in check && check.workingCopy ? { ...file, bytes: check.workingCopy } : file;
  });
  const ready = staged.length > 0 && staged.every(file => {
    const check = checks.get(file);
    return check && 'pages' in check && (!check.encrypted || check.workingCopy);
  });
  const pageCounts = staged.map(file => {
    const check = checks.get(file);
    return check && 'pages' in check ? check.pages : 0;
  });
  const pageCount = pageCounts[0] || null;
  const protectedFiles = [...checks.values()].some(check => 'encrypted' in check && check.encrypted);
  const controls = ready && !protectedFiles ? null : (
    <div style={{ display: 'grid', gap: '12px', gridTemplateColumns: 'minmax(0, 1fr)', marginBottom: '12px' }}>
      {next && <span role="status">Checking PDF access…</span>}
      {protectedFiles && (
        <NoticeBanner variant="warning" role="status" title="Output will be unencrypted">
          Unlocking creates a temporary local copy. Anyone can open the result without a password.
          Your original files stay unchanged.
        </NoticeBanner>
      )}
      {staged.map((file, i) => {
        const check = checks.get(file);
        const label = `${i + 1}. ${file.name}`;
        if (!check) return null;
        if ('error' in check) return (
          <NoticeBanner key={file.id} variant="danger" role="alert" style={{ overflowWrap: 'anywhere' }}>
            <bdi>{label}</bdi> — {check.error}
          </NoticeBanner>
        );
        if (!check.encrypted) return null;
        if (check.workingCopy) return (
          <NoticeBanner key={file.id} variant="success" role="status" style={{ overflowWrap: 'anywhere' }}>
            <bdi>{label}</bdi> unlocked for editing.
          </NoticeBanner>
        );
        return <EditPassword key={file.id} file={file} label={label} onUnlock={workingCopy => {
          setChecks(prev => new Map(prev).set(file, { ...check, workingCopy }));
        }} />;
      })}
    </div>
  );
  return { files, ready, checking: !!next, pageCount, pageCounts, controls, protectedFiles };
}
