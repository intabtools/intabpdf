import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import NoticeBanner from '../../components/NoticeBanner';
import { compositionFeatures, type CompositionFeatures } from '../../core/composition/fidelity';
import { loadEditablePdf } from '../../core/editablePdf';
import { pageGeometry, type PageGeometry } from '../../core/pageGeometry';
import { loadPdf, destroyPdf, type PdfDocument } from '../../viewer/renderPage';
import { safeUserMessage } from './editPdfMessage';
import type { ToolComponentProps } from '../types';
import { useEditablePdfs } from './useEditablePdfs';
type DocumentState = { pdf: PdfDocument; pages: PageGeometry[]; features?: CompositionFeatures };
export type WorkspaceProps = ToolComponentProps &
  DocumentState & { bytes: Uint8Array; fileId: string; controls: ReactNode };
type Props = ToolComponentProps & { workspace: ComponentType<WorkspaceProps> };
export function CompositionSource(props: Props) {
  const { ready, controls, files, protectedFiles } = useEditablePdfs(props.stagedFiles);
  const file = files[0];
  if (!ready) return <div className="card opts">{controls}</div>;
  const notice =
    protectedFiles && props.tool.id === 'combine-pages' ? (
      <NoticeBanner variant="warning" role="status">
        <strong>Output will be unencrypted</strong> — Anyone can open the copy without a password.
      </NoticeBanner>
    ) : (
      controls
    );
  return <OpenDocument key={file.id} fileId={file.id} bytes={file.bytes} controls={notice} {...props} />;
}

function OpenDocument({
  workspace: Workspace,
  fileId,
  bytes,
  controls,
  ...props
}: Props & { fileId: string; bytes: Uint8Array; controls: ReactNode }) {
  const [source, setSource] = useState<DocumentState>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    let pdf: PdfDocument | undefined;
    let stop: (() => void) | undefined;
    async function open() {
      const document = await loadEditablePdf(bytes);
      const pages = document.getPages().map(pageGeometry);
      const features = props.tool.id === 'combine-pages' ? compositionFeatures(document) : undefined;
      if (!active) return;
      pdf = await loadPdf(bytes, {
        stopAtErrors: true,
        onLoadingTask: (task) => {
          stop = () => void task.destroy().catch(() => undefined);
        },
      });
      if (!active) {
        await destroyPdf(pdf);
        return;
      }
      if (pdf.numPages !== pages.length) {
        await destroyPdf(pdf);
        pdf = undefined;
        stop = undefined;
        throw new Error('The page counts disagree. Choose a repaired PDF.');
      }
      setSource({ pages, pdf, features });
    }
    void open().catch((err: unknown) => {
      if (active)
        setError(safeUserMessage(err, 'Cannot open this PDF. Its structure may be damaged or unsupported.'));
    });
    return () => {
      active = false;
      if (pdf) void destroyPdf(pdf).catch(() => undefined);
      else stop?.();
    };
  }, [bytes, attempt, props.tool.id]);
  if (error)
    return (
      <div className="card opts">
        <NoticeBanner variant="danger" role="alert">
          {error}
        </NoticeBanner>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => {
            setSource(undefined);
            setError('');
            setAttempt((n) => n + 1);
          }}
        >
          Retry preview
        </button>
      </div>
    );
  if (!source)
    return (
      <div className="card opts" role="status">
        Preparing page preview…
      </div>
    );
  return <Workspace {...props} {...source} controls={controls} fileId={fileId} bytes={bytes} />;
}
