import { Check, CircleAlert, Copy, LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import type { Diagnostic } from '../types';

export function PageTitle({ eyebrow, title, description, actions }: {
  eyebrow: string; title: string; description: string; actions?: React.ReactNode;
}) {
  return <header className="page-title">
    <div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>
    {actions && <div className="page-actions">{actions}</div>}
  </header>;
}

export function Panel({ children, className = '', title, subtitle, action, id }: {
  children: React.ReactNode; className?: string; title?: string; subtitle?: string;
  action?: React.ReactNode; id?: string;
}) {
  return <section className={`panel ${className}`} id={id}>
    {(title || action) && <div className="panel-head">
      <div>{title && <h2>{title}</h2>}{subtitle && <p>{subtitle}</p>}</div>{action}
    </div>}{children}
  </section>;
}

export function Badge({ tone = 'neutral', children }: { tone?: string; children: React.ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function StatusPill({ status }: { status?: string }) {
  const normalized = (status ?? 'unknown').toLowerCase().replaceAll(' ', '_');
  const label = status ?? 'Unknown';
  return <span className={`status-pill status-${normalized}`}><span className="status-dot" />{label}</span>;
}

export function Button({ children, variant = 'secondary', className = '', ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'quiet' | 'danger' }) {
  return <button className={`button button-${variant} ${className}`} {...props}>{children}</button>;
}

export function Loading({ label = 'Loading data' }: { label?: string }) {
  return <div className="inline-state"><LoaderCircle className="spin" size={16} aria-hidden="true" />{label}</div>;
}

export function InlineError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return <div className="inline-error" role="alert"><CircleAlert size={17} aria-hidden="true" />
    <span>{message}</span>{onRetry && <button className="text-button" onClick={onRetry}>Retry</button>}
  </div>;
}

export function DiagnosticList({ diagnostics }: { diagnostics: Diagnostic[] }) {
  if (!diagnostics.length) return <div className="success-note"><Check size={16} /> No architecture hazards detected in the current specification.</div>;
  return <div className="diagnostic-list" aria-label="Architecture diagnostics">
    {diagnostics.map((item, index) => <article className={`diagnostic diagnostic-${item.severity}`} key={`${item.code}-${item.location}-${index}`}>
      <CircleAlert size={16} aria-hidden="true" />
      <div><div className="diagnostic-title">{item.message}</div><code>{item.location}</code></div>
      <span>{item.severity}</span>
    </article>)}
  </div>;
}

export function CopyButton({ value, label = 'Copy' }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return <button className="icon-button copy-button" aria-label={`${label} to clipboard`} title={`${label} to clipboard`} onClick={async () => {
    try { await navigator.clipboard.writeText(value); setCopied(true); window.setTimeout(() => setCopied(false), 1500); }
    catch { setCopied(false); }
  }}>{copied ? <Check size={15} /> : <Copy size={15} />}<span>{copied ? 'Copied' : label}</span></button>;
}

export function EmptyState({ title, detail, action }: { title: string; detail: string; action?: React.ReactNode }) {
  return <div className="empty-state"><div className="empty-mark">∅</div><h3>{title}</h3><p>{detail}</p>{action}</div>;
}

export function Metric({ label, value, note, tone }: { label: string; value: React.ReactNode; note?: string; tone?: string }) {
  return <div className={`metric ${tone ? `metric-${tone}` : ''}`}><div className="metric-label">{label}</div><div className="metric-value">{value}</div>{note && <div className="metric-note">{note}</div>}</div>;
}

export function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer noopener">{children}</a>;
}
