// Lightweight static guide, comparison, download, and multilingual page renderer.
// Matches existing .wp/.bc/.wh1/.card/.faq styling with full JS-disabled readability.
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ContentPageSpec } from '../web/contentPages';

interface GuidePageProps {
  spec: ContentPageSpec;
}

export default function GuidePage({ spec }: GuidePageProps): ReactNode {
  const isExternalCta = spec.cta?.to.startsWith('https://') ?? false;

  return (
    <div className="wp" lang={spec.lang}>
      <nav className="bc" aria-label="Breadcrumb">
        <Link to="/">All tools</Link>
        <span aria-hidden="true">/</span>
        <b aria-current="page">{spec.breadcrumbLabel}</b>
      </nav>

      <article className="guide-page">
        <header className="guide-head">
          <h1 className="wh1">{spec.heading}</h1>
          <p className="sub2">{spec.intro}</p>
          {spec.cta && (
            <div className="guide-cta-row">
              {isExternalCta ? (
                <a
                  href={spec.cta.to}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="cta"
                >
                  {spec.cta.label}
                </a>
              ) : (
                <Link to={spec.cta.to} className="cta">
                  {spec.cta.label}
                </Link>
              )}
            </div>
          )}
          {spec.note && (
            <p className="guide-note" role="note">
              {spec.note}
            </p>
          )}
        </header>

        {spec.sections.map((section) => (
          <section key={section.heading} className="guide-section">
            <h2>{section.heading}</h2>
            {section.paragraphs?.map((p) => (
              <p key={p}>{p}</p>
            ))}
            {section.ordered && (
              <ol>
                {section.ordered.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ol>
            )}
            {section.bullets && (
              <ul>
                {section.bullets.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
            {section.links && (
              <ul className="guide-links">
                {section.links.map((item) => (
                  <li key={item.to}>
                    <a href={item.to} target="_blank" rel="noopener noreferrer">
                      {item.label}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {section.table && (
              <div className="guide-table-wrap">
                <table className="guide-table">
                  <caption>{section.table.caption}</caption>
                  <thead>
                    <tr>
                      {section.table.headers.map((h) => (
                        <th key={h} scope="col">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {section.table.rows.map((row, idx) => (
                      <tr key={idx}>
                        {row.map((cell, ci) => (
                          <td key={ci}>{cell}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ))}

        {spec.questions && spec.questions.length > 0 && (
          <section className="faq guide-faq" aria-label="Questions">
            <h2>Questions</h2>
            {spec.questions.map(([q, a]) => (
              <details key={q}>
                <summary>{q}</summary>
                <p>{a}</p>
              </details>
            ))}
          </section>
        )}

        <section className="guide-related" aria-label="Related tools and guides">
          <h2 className="wgl">Related tools &amp; guides</h2>
          <nav className="chips" aria-label="Related links">
            {spec.related.map((link) => (
              <Link key={link.to} to={link.to} className="chip">
                <span>{link.label}</span>
              </Link>
            ))}
          </nav>
        </section>
      </article>
    </div>
  );
}
