import { useEffect, useRef, type ReactNode } from 'react';
import { ArrowDown, ArrowUpRight, Inbox, MessageSquare, X, Zap } from 'lucide-react';
import type { Priority, Status } from './types';

export const statusLabel: Record<Status, string> = {
  open: 'Open',
  in_progress: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
};
export const titleCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'Please try again.';
export const ticketReference = (id: string) => id.slice(0, 8).toUpperCase();
export const shortTime = (time: number | string) => {
  const minutes = Math.max(
    0,
    Math.floor((Date.now() - (typeof time === 'string' ? Date.parse(time) : time)) / 60000),
  );
  return minutes < 1
    ? 'Just now'
    : minutes < 60
      ? `${minutes}m ago`
      : minutes < 1440
        ? `${Math.floor(minutes / 60)}h ago`
        : `${Math.floor(minutes / 1440)}d ago`;
};
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
export function Logo() {
  return (
    <div className="logo">
      <span className="logo-icon">
        <MessageSquare size={22} strokeWidth={2.5} />
      </span>
      SliqDesk<span className="logo-dot">.</span>
    </div>
  );
}
export function Avatar({ name, small = false }: { name: string; small?: boolean }) {
  return (
    <span className={`avatar ${small ? 'small' : ''}`} aria-label={name}>
      {initials(name)}
    </span>
  );
}
export function Badge({ status }: { status: Status }) {
  return (
    <span className={`badge status-${status}`}>
      <span className="status-dot" />
      {statusLabel[status]}
    </span>
  );
}
export function PriorityTag({ value }: { value: Priority }) {
  return (
    <span className={`priority priority-${value}`}>
      {value === 'urgent' ? (
        <Zap size={13} />
      ) : value === 'high' ? (
        <ArrowUpRight size={14} />
      ) : value === 'low' ? (
        <ArrowDown size={14} />
      ) : (
        <span className="medium-lines">=</span>
      )}
      {titleCase(value)}
    </span>
  );
}
export function Empty({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Inbox size={30} />
      </span>
      <h3>{title}</h3>
      <p>{children}</p>
    </div>
  );
}
export function Modal({
  title,
  subtitle,
  close,
  children,
}: {
  title: string;
  subtitle?: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    ref.current?.querySelector<HTMLElement>('input,textarea,select,button')?.focus();
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      if (e.key === 'Tab') {
        const elements = Array.from(
          ref.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input,textarea,select,a[href]',
          ) || [],
        );
        if (e.shiftKey && document.activeElement === elements[0]) {
          e.preventDefault();
          elements.at(-1)?.focus();
        } else if (!e.shiftKey && document.activeElement === elements.at(-1)) {
          e.preventDefault();
          elements[0]?.focus();
        }
      }
    };
    document.addEventListener('keydown', handler);
    return () => {
      document.removeEventListener('keydown', handler);
      previous?.focus();
    };
  }, [close]);
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header>
          <div>
            <h2>{title}</h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <button className="icon-button" onClick={close} aria-label="Close dialog">
            <X size={20} />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
