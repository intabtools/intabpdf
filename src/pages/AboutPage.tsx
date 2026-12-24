// About page presenting privacy guarantees, FAQ, open-source repository link, and dynamic version.
import type { ReactNode } from 'react';
import { Code2, ShieldAlert } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useSaveRecovery } from '../hooks/useSaveRecovery';
import { useShell } from '../hooks/useShell';
import { getPlatformType } from '../platform';
import { APP_VERSION } from '../config';

const FAQ_ITEMS = [
  {
    question: 'Are my files uploaded?',
    answer:
      'No. Every tool runs completely on your device. The app never sends your PDFs anywhere over the internet.',
  },
  {
    question: 'Does it work offline?',
    answer:
      'The desktop and Android apps work offline. The website may need a connection to load a tool or its processing code.',
  },
  {
    question: 'Is there a size limit?',
    answer:
      'Limits depend on the tool and your device. Large files or high-resolution pages can exceed processing limits.',
  },
];

const PRIVACY_ITEMS = [
  { title: 'Uploads', detail: 'None. Files are processed on your device.' },
  { title: 'Account', detail: 'Not required.' },
  { title: 'Analytics', detail: 'None collected.' },
  { title: 'Ads', detail: 'None.' },
];

export default function AboutPage(): ReactNode {
  const { shell } = useShell();
  const saveRecovery = useSaveRecovery();
  const isAndroid = getPlatformType() === 'android';
  const recoveryCount = saveRecovery?.backups.length ?? 0;
  const openDefaultApps =
    typeof window !== 'undefined' &&
    window.intab?.platform === 'win32' &&
    typeof window.intab.openDefaultAppsSettings === 'function'
      ? () => void window.intab?.openDefaultAppsSettings?.()
      : null;

  const content = (
    <div className="ab">
      {isAndroid && saveRecovery && (
        <section className="card wide ab-recovery" aria-label="Android file recovery">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
            <div>
              <h2 style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <ShieldAlert size={18} color={recoveryCount > 0 ? 'var(--warning)' : 'var(--accent)'} />
                <span>Saved file recovery</span>
              </h2>
              <small style={{ color: 'var(--text-muted)' }}>
                {recoveryCount > 0
                  ? `${recoveryCount} preserved recovery backup${recoveryCount === 1 ? '' : 's'} waiting for export or review.`
                  : 'Check or export any backup preserved after an interrupted Android file replacement.'}
              </small>
            </div>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => saveRecovery.openRecoveryManager()}
            >
              {recoveryCount > 0 ? `Recover Backups (${recoveryCount})` : 'Manage Recovery Backups'}
            </button>
          </div>
        </section>
      )}

      <section className="card id">
        {shell === 'web' ? <h1>About InTab PDF</h1> : <h2>About InTab PDF</h2>}
        <p>
          {shell === 'web'
            ? (
                <>
                  InTabPDF is an all-in-one PDF toolkit built by students and published by{' '}
                  <a href="https://intabtools.in/" target="_blank" rel="noopener noreferrer">
                    InTab Tools
                  </a>
                  . It’s free, open source and processes files on your device.
                </>
              )
            : 'Privacy-first, open-source PDF toolkit built by students for everyone. Processes documents directly in your browser or native device shell.'}
        </p>
        <div className="btnrow">
          <a
            href="https://github.com/intabtools/intabpdf"
            target="_blank"
            rel="noopener noreferrer"
            className="cta"
          >
            <Code2 size={18} />
            <span>View source</span>
          </a>
          <small className="mu">Version {APP_VERSION}, MIT license</small>
        </div>
      </section>

      <section className="card pr" aria-label="Privacy guarantees">
        {PRIVACY_ITEMS.map((item) => (
          <div key={item.title}>
            <span>
              <b>{item.title}</b>
              <small>{item.detail}</small>
            </span>
          </div>
        ))}
      </section>

      <p className="plat wide">
        Android: APK from GitHub releases
        <br />
        Windows: NSIS installer & ZIP
        <br />
        Linux: AppImage, DEB, and RPM
        {openDefaultApps && (
          <>
            <br />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              style={{ marginTop: '10px' }}
              onClick={openDefaultApps}
            >
              Open Default Apps settings
            </button>
          </>
        )}
      </p>

      <section className="faq wide">
        <h2>Questions</h2>
        {FAQ_ITEMS.map((item) => (
          <details key={item.question}>
            <summary>{item.question}</summary>
            <p>{item.answer}</p>
          </details>
        ))}
        {shell === 'web' && (
          <>
            <details>
              <summary>How can I verify that files never leave my device?</summary>
              <p>
                Open your browser developer tools, switch to the Network tab, clear existing
                entries, choose a PDF in any tool, and run the operation. You may see local app
                assets load initially, but zero document-upload requests are sent externally.
              </p>
            </details>
            <details>
              <summary>Where can I download the offline apps or compare alternatives?</summary>
              <p>
                Visit the <Link to="/download">downloads page</Link> for Windows, Linux, and
                Android builds, read our{' '}
                <Link to="/guides/compress-pdf-for-indian-forms">Indian forms PDF guide</Link>, or
                review <Link to="/alternatives">how InTabPDF compares to popular PDF tools</Link>.
              </p>
            </details>
            <details>
              <summary>Do I need a PDF application on my PC or phone?</summary>
              <p>
                You can use the PDF tools in a desktop or mobile browser. For offline PDF software, download
                the Windows, Linux or Android app. Each includes a PDF viewer with thumbnails,
                zoom and text search. On the web, PDFs open in a browser tab.
              </p>
            </details>
            <details>
              <summary>Can I scan documents to PDF on Android?</summary>
              <p>
                The Android app includes a PDF scanner. Capture several pages with the camera,
                crop them and save one PDF. In a mobile browser, you can{' '}
                <Link to="/tool/images-to-pdf">create a PDF from existing photos</Link>.
              </p>
            </details>
            <details>
              <summary>Which files can I convert to and from PDF?</summary>
              <p>
                Use the <Link to="/tool/images-to-pdf">image to PDF converter</Link> for JPG,
                PNG or WebP, or <Link to="/tool/text-to-pdf">create a PDF from plain text</Link>.
                You can also <Link to="/tool/pdf-to-images">save PDF pages as JPG or PNG</Link>{' '}
                or <Link to="/tool/extract-text">extract selectable text as TXT</Link>.
              </p>
            </details>
            <details>
              <summary>How can I secure a PDF without uploading it?</summary>
              <p>
                <Link to="/tool/protect">Protect the PDF with a password</Link> to save an
                encrypted copy on your device. Keep the original somewhere safe and send the
                password separately from the file.
              </p>
            </details>
          </>
        )}
        <details>
          <summary>Open-source notices and licenses</summary>
          <p>
            InTab PDF is MIT licensed and uses open-source libraries including PDF.js (Apache-2.0),
            pdf-lib (MIT), React (MIT), and Lucide (ISC).
            {isAndroid
              ? ' On Android, the native scanner and runtime also include OpenCV 4.12.0 (Apache-2.0; bundling libjpeg-turbo, libpng, libtiff, OpenJPEG, libwebp, zlib, KleidiCV, and ITT), LLVM libc++ (Apache-2.0 with LLVM Exception), AndroidX CameraX & Jetpack Compose (Apache-2.0), and Capacitor (MIT). See THIRD_PARTY_NOTICES.txt in the APK assets.'
              : ''}
          </p>
        </details>
      </section>
    </div>
  );

  if (shell === 'web') {
    return (
      <div className="wp">
        <nav className="bc" aria-label="Breadcrumb">
          <Link to="/">All tools</Link>
          <span aria-hidden="true">/</span>
          <b aria-current="page">About</b>
        </nav>
        {content}
      </div>
    );
  }

  return <div className="cnt">{content}</div>;
}
