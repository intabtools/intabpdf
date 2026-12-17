// Web shell layout wrapper for ToolPage including breadcrumb navigation and catalog footer links.
import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { Link } from 'react-router-dom';
import ToolIcon from '../../components/ToolIcon';
import { isToolImplemented } from '../../tools/registry';
import type { ToolGuide } from '../../web/toolGuides';
import type { ToolDefinition } from '../../tools/types';

export interface ToolWebLayoutProps {
  toolName: string;
  guide?: ToolGuide;
  children: ReactNode;
  otherTools: ToolDefinition[];
  onComingSoonClick: (e: ReactMouseEvent) => void;
}

export default function ToolWebLayout({
  toolName,
  guide,
  children,
  otherTools,
  onComingSoonClick,
}: ToolWebLayoutProps): ReactNode {
  return (
    <div className="wp">
      <nav className="bc" aria-label="Breadcrumb">
        <Link to="/">All tools</Link>
        <span aria-hidden="true">/</span>
        <b aria-current="page">{toolName}</b>
      </nav>
      <h1 className="wh1">{toolName}</h1>
      {children}
      <h2 className="wgl" style={{ marginTop: '44px' }}>More tools</h2>
      <nav className="chips" aria-label="More tools">
        {otherTools.map((t) => (
          <Link
            key={t.id}
            to={`/tool/${t.id}`}
            onClick={(e) => {
              if (!isToolImplemented(t.id)) {
                onComingSoonClick(e);
              }
            }}
            className="chip"
          >
            <ToolIcon name={t.icon} size={16} />
            <span>{t.name}</span>
          </Link>
        ))}
      </nav>
      {guide && (
        <section className="faq tool-guide" aria-labelledby="tool-guide-title">
          <h2 id="tool-guide-title">{toolName} step by step</h2>
          <ol>
            {guide.steps.map(step => <li key={step}>{step}</li>)}
          </ol>
          {guide.questions.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
          <p>
            Files are processed in your browser without an account or document uploads. The website
            may need a connection to load. <Link to="/about">Privacy and offline apps</Link>
          </p>
        </section>
      )}
    </div>
  );
}
