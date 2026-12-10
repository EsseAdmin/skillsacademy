"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { askSalesAssistant } from "@/lib/actions/salesChat";

interface Msg {
  role: "user" | "assistant";
  text: string;
  links?: { label: string; href: string }[];
}

/** The assistant's real-life picture; a round company initial until one is added in Super Admin. */
function Face({ photo, photoAlt, company, size }: { photo: string | null; photoAlt: string; company: string; size: "sm" | "lg" }) {
  if (photo) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={photo} alt={photoAlt || `${company} assistant`} className={`sc-face ${size}`} data-testid="sales-photo" />;
  }
  return <span className={`sc-face ${size} fallback`} aria-hidden data-testid="sales-photo-fallback">{company.charAt(0).toUpperCase()}</span>;
}

/**
 * "Ask us anything" on the public pages: a chat for visitors thinking of signing up. It answers from the platform's own guide (live prices and
 * plans), points to pricing, sign-up or the contact section. It changes nothing.
 */
export default function SalesChat({ suggestions, brand, photo, photoAlt }: { suggestions: string[]; brand: { before: string; accent: string; after: string }; photo: string | null; photoAlt: string }) {
  const company = `${brand.before}${brand.accent}${brand.after}`.trim() || "SkillAcademies.ai";
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [msgs, pending, open]);

  if (pathname === "/login") return null; // people logging in already have an academy (its own Help assistant is inside it)

  function backToQuestions() {
    if (pending) return;
    setMsgs([]);
    setText("");
    setError("");
  }

  function send(q: string) {
    const question = q.trim();
    if (!question || pending) return;
    const next: Msg[] = [...msgs, { role: "user", text: question }];
    setMsgs(next);
    setText("");
    setError("");
    start(async () => {
      try {
        const res = await askSalesAssistant(next.map((m) => ({ role: m.role, text: m.text })));
        if (res.ok) setMsgs([...next, { role: "assistant", text: res.answer.text, links: res.answer.links }]);
        else setError(res.error);
      } catch {
        setError("Sorry, I couldn't answer just now. Please try again in a moment.");
      }
    });
  }

  return (
    <>
      {!open && (
        <button type="button" onClick={() => setOpen(true)} className="sc-open" data-testid="sales-open" aria-label="Ask us anything">
          <Face photo={photo} photoAlt={photoAlt} company={company} size="sm" /> Ask us anything
        </button>
      )}
      {open && (
        <div className="sc-panel" role="dialog" aria-label="Ask us anything about SkillsAcademy.ai" data-testid="sales-panel">
          <div className="sc-head">
            <div className="sc-who">
              <Face photo={photo} photoAlt={photoAlt} company={company} size="lg" />
              <div>
                <div className="sc-title" data-testid="sales-brand">
                  {brand.before}
                  {brand.accent && <span>{brand.accent}</span>}
                  {brand.after}
                </div>
                <div className="sc-sub">Assistant</div>
              </div>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close chat" className="sc-close" data-testid="sales-close">×</button>
          </div>
          <div className="sc-body" aria-live="polite">
            {msgs.length === 0 && (
              <div className="sc-intro">
                <p>Hi! I can answer questions about plans, prices, the free trial, AI and avatars, branding, data and what the platform does or doesn&apos;t do. Try one of these:</p>
                {suggestions.map((s) => (
                  <button key={s} type="button" onClick={() => send(s)} className="sc-suggest" data-testid="sales-suggestion">{s}</button>
                ))}
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={`sc-msg ${m.role}`} data-testid={`sales-${m.role}`}>
                <div className="sc-bubble">{m.text}</div>
                {m.links && m.links.length > 0 && (
                  <div className="sc-links">
                    {m.links.map((l) => (
                      <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="sc-link" data-testid="sales-link">{l.label} →</Link>
                    ))}
                  </div>
                )}
              </div>
            ))}
            {!pending && msgs.length > 0 && msgs[msgs.length - 1].role === "assistant" && (
              <button type="button" onClick={backToQuestions} className="sc-back" data-testid="sales-back">← Back to the original questions</button>
            )}
            {pending && <div className="sc-note" data-testid="sales-thinking">Thinking…</div>}
            {error && <div className="sc-error" role="alert" data-testid="sales-error">{error}</div>}
            <div ref={endRef} />
          </div>
          <form className="sc-form" onSubmit={(e) => { e.preventDefault(); send(text); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} maxLength={400} placeholder="Type your question…" aria-label="Your question" data-testid="sales-input" />
            <button type="submit" disabled={pending || !text.trim()} data-testid="sales-send">Ask</button>
          </form>
        </div>
      )}
    </>
  );
}
