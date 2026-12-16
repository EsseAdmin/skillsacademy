import type { ReactNode } from "react";
import { parseArticleBody, parseInline } from "@/lib/siteArticles";

function Inline({ text }: { text: string }): ReactNode {
  return (
    <>
      {parseInline(text).map((p, i) =>
        p.kind === "bold" ? <strong key={i}>{p.text}</strong>
        : p.kind === "link" ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer">{p.text}</a>
        : <span key={i}>{p.text}</span>)}
    </>
  );
}

/** Renders an article's text as real elements (never as raw HTML). */
export default function ArticleBody({ body }: { body: string }) {
  return (
    <div className="article-body" data-testid="article-body">
      {parseArticleBody(body).map((b, i) =>
        b.type === "h2" ? <h2 key={i}>{b.text}</h2>
        : b.type === "p" ? <p key={i}><Inline text={b.text} /></p>
        : b.type === "ul" ? <ul key={i}>{b.items.map((t, j) => <li key={j}><Inline text={t} /></li>)}</ul>
        : <ol key={i}>{b.items.map((t, j) => <li key={j}><Inline text={t} /></li>)}</ol>)}
    </div>
  );
}
