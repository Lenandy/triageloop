import {
  useEffect,
  useId,
  useRef,
  useState,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from 'react';
import { Icon, type IconName } from './Icons';

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

// Corporate Clean 基础类（集中维护 required classes 与无障碍焦点环）
export const BUTTON_BASE = `inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98] active:translate-y-0 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none disabled:hover:translate-y-0 disabled:active:scale-100`;

export const INPUT_CLASS = `w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 transition-all duration-200 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:cursor-not-allowed disabled:bg-gray-50 disabled:text-gray-500`;

export const SELECT_CLASS = INPUT_CLASS;

export const TEXTAREA_CLASS = `${INPUT_CLASS} leading-relaxed`;

export const LABEL_CLASS = 'block text-sm font-medium text-gray-700';

// ---------- Spinner ----------

export function Spinner({ size = 16, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={cx('tl-spin shrink-0', className)}
      aria-hidden="true"
      fill="none"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

// ---------- Button ----------

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'dangerOutline';
type ButtonSize = 'sm' | 'md';

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-blue-600 text-white shadow-sm hover:bg-blue-700 hover:shadow hover:-translate-y-0.5',
  secondary:
    'border border-gray-300 bg-white text-gray-700 shadow-sm hover:bg-gray-50 hover:shadow hover:-translate-y-0.5',
  ghost: 'bg-transparent text-gray-600 shadow-none hover:bg-slate-100 hover:text-gray-900',
  danger: 'bg-red-600 text-white shadow-sm hover:bg-red-700 hover:shadow hover:-translate-y-0.5',
  dangerOutline:
    'border border-red-200 bg-white text-red-700 shadow-sm hover:bg-red-50 hover:-translate-y-0.5',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'px-2.5 py-1.5 text-xs',
  md: 'px-3.5 py-2 text-sm',
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  icon?: IconName;
}

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  icon,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cx(BUTTON_BASE, BUTTON_VARIANTS[variant], BUTTON_SIZES[size], className)}
      {...rest}
    >
      {loading ? <Spinner size={size === 'sm' ? 14 : 16} /> : icon ? <Icon name={icon} size={size === 'sm' ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

interface LinkButtonProps extends AnchorHTMLAttributes<HTMLAnchorElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: IconName;
}

export function LinkButton({
  variant = 'secondary',
  size = 'md',
  icon,
  className,
  children,
  ...rest
}: LinkButtonProps) {
  return (
    <a
      className={cx(
        'inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98] active:translate-y-0',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        className,
      )}
      {...rest}
    >
      {icon ? <Icon name={icon} size={size === 'sm' ? 14 : 16} /> : null}
      {children}
    </a>
  );
}

// ---------- Card ----------

interface CardProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  headerClassName?: string;
  padding?: 'none' | 'sm' | 'md';
  id?: string;
  accent?: 'none' | 'warning';
}

export function Card({
  title,
  subtitle,
  actions,
  children,
  className,
  bodyClassName,
  headerClassName,
  padding = 'md',
  id,
  accent = 'none',
}: CardProps) {
  const hasHeader = title !== undefined || subtitle !== undefined || actions !== undefined;
  const paddingClass =
    padding === 'none' ? '' : padding === 'sm' ? 'p-4' : 'p-4 sm:p-5';
  return (
    <section
      id={id}
      className={cx('bg-white rounded-xl shadow-sm border border-gray-200', accent === 'warning' && 'border-amber-200', className)}
    >
      {hasHeader ? (
        <div
          className={cx(
            'flex flex-wrap items-start justify-between gap-3 border-b border-gray-100 px-4 py-4 sm:px-5',
            headerClassName,
          )}
        >
          <div className="min-w-0">
            {title !== undefined ? (
              <h2 className="text-base font-semibold tracking-tight text-gray-900">{title}</h2>
            ) : null}
            {subtitle !== undefined ? (
              <p className="mt-1 text-xs leading-relaxed text-slate-500">{subtitle}</p>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      <div className={cx(paddingClass, bodyClassName)}>{children}</div>
    </section>
  );
}

// ---------- Badge ----------

export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'violet';

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-slate-50 text-slate-700 border-slate-200',
  info: 'bg-blue-50 text-blue-700 border-blue-200',
  success: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  warning: 'bg-amber-50 text-amber-800 border-amber-200',
  danger: 'bg-rose-50 text-rose-700 border-rose-200',
  violet: 'bg-violet-50 text-violet-700 border-violet-200',
};

const BADGE_DOT_COLORS: Record<BadgeTone, string> = {
  neutral: '#64748b',
  info: '#2563eb',
  success: '#059669',
  warning: '#d97706',
  danger: '#e11d48',
  violet: '#7c3aed',
};

interface BadgeProps {
  tone?: BadgeTone;
  dot?: boolean;
  className?: string;
  title?: string;
  children: ReactNode;
}

export function Badge({ tone = 'neutral', dot = false, className, title, children }: BadgeProps) {
  return (
    <span
      title={title}
      className={cx(
        'inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium leading-5',
        BADGE_TONES[tone],
        className,
      )}
    >
      {dot ? (
        <svg viewBox="0 0 8 8" className="h-1.5 w-1.5 shrink-0" aria-hidden="true">
          <circle cx="4" cy="4" r="4" fill={BADGE_DOT_COLORS[tone]} />
        </svg>
      ) : null}
      <span className="truncate">{children}</span>
    </span>
  );
}

// ---------- Alert ----------

const ALERT_TONES: Record<'info' | 'success' | 'warning' | 'error', string> = {
  info: 'border-blue-200 bg-blue-50/70 text-blue-900',
  success: 'border-emerald-200 bg-emerald-50/80 text-emerald-900',
  warning: 'border-amber-200 bg-amber-50/80 text-amber-900',
  error: 'border-rose-200 bg-rose-50/90 text-rose-900',
};

const ALERT_ICONS: Record<'info' | 'success' | 'warning' | 'error', IconName> = {
  info: 'info',
  success: 'check',
  warning: 'warning',
  error: 'warning',
};

interface AlertProps {
  tone: 'info' | 'success' | 'warning' | 'error';
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  live?: boolean;
}

export function Alert({ tone, title, children, action, className, live }: AlertProps) {
  return (
    <div
      role={tone === 'error' ? 'alert' : live ? 'status' : undefined}
      aria-live={live && tone !== 'error' ? 'polite' : undefined}
      className={cx(
        'flex items-start gap-2.5 rounded-lg border px-3.5 py-3 text-sm leading-relaxed',
        ALERT_TONES[tone],
        className,
      )}
    >
      <span className="mt-0.5 shrink-0">
        <Icon name={ALERT_ICONS[tone]} size={18} />
      </span>
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cx(title ? 'mt-1 text-xs sm:text-sm' : undefined, 'break-words')}>{children}</div> : null}
        {action ? <div className="mt-2.5 flex flex-wrap items-center gap-2">{action}</div> : null}
      </div>
    </div>
  );
}

// ---------- EmptyState ----------

interface EmptyStateProps {
  title: string;
  description?: ReactNode;
  action?: ReactNode;
  icon?: IconName;
  compact?: boolean;
  className?: string;
}

export function EmptyState({
  title,
  description,
  action,
  icon = 'layers',
  compact = false,
  className,
}: EmptyStateProps) {
  return (
    <div
      className={cx(
        'flex flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-slate-50/60 px-4 text-center',
        compact ? 'py-6' : 'py-10',
        className,
      )}
    >
      <div
        className={cx(
          'group flex items-center justify-center rounded-xl bg-blue-50 text-blue-600',
          compact ? 'h-10 w-10' : 'h-12 w-12',
        )}
      >
        <Icon name={icon} size={compact ? 20 : 24} />
      </div>
      <p className={cx('font-semibold text-gray-900', compact ? 'mt-2.5 text-sm' : 'mt-3 text-base')}>{title}</p>
      {description ? (
        <div className="mt-1.5 max-w-lg text-xs leading-relaxed text-slate-500 sm:text-sm">{description}</div>
      ) : null}
      {action ? <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div> : null}
    </div>
  );
}

// ---------- Skeleton / Loading ----------

export function Skeleton({ className = '' }: { className?: string }) {
  return <div className={cx('animate-pulse rounded-md bg-slate-200/80', className)} aria-hidden="true" />;
}

export function LoadingBlock({ label = '正在加载数据…', rows = 3 }: { label?: string; rows?: number }) {
  return (
    <div className="space-y-3 py-2" aria-busy="true" role="status" aria-live="polite">
      <div className="flex items-center gap-2 text-xs text-slate-500">
        <Spinner size={14} className="text-blue-600" />
        <span>{label}</span>
      </div>
      {Array.from({ length: rows }, (_, index) => (
        <Skeleton key={index} className="h-14 w-full" />
      ))}
    </div>
  );
}

export function SkeletonCards({ count = 4, heightClass = 'h-28' }: { count?: number; heightClass?: string }) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-busy="true" aria-label="正在加载指标">
      {Array.from({ length: count }, (_, index) => (
        <div key={index} className="bg-white rounded-xl shadow-sm border border-gray-200 p-5">
          <Skeleton className="h-4 w-1/3" />
          <Skeleton className={`mt-4 ${heightClass}`} />
        </div>
      ))}
    </div>
  );
}

// ---------- Accessible Tabs ----------

export interface TabItem<T extends string> {
  key: T;
  label: ReactNode;
  count?: number;
}

interface TabsProps<T extends string> {
  items: ReadonlyArray<TabItem<T>>;
  value: T;
  onChange: (key: T) => void;
  ariaLabel: string;
  className?: string;
  variant?: 'underline' | 'pill';
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  ariaLabel,
  className,
  variant = 'underline',
}: TabsProps<T>) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const baseId = useId();

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const keys = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];
    if (!keys.includes(event.key)) {
      return;
    }
    event.preventDefault();
    const currentIndex = items.findIndex((item) => item.key === value);
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') {
      nextIndex = currentIndex < items.length - 1 ? currentIndex + 1 : 0;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = currentIndex > 0 ? currentIndex - 1 : items.length - 1;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = items.length - 1;
    }
    const next = items[nextIndex];
    if (next) {
      onChange(next.key);
      const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
      buttons?.[nextIndex]?.focus();
    }
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={handleKeyDown}
      className={cx(
        'flex flex-wrap items-center gap-1',
        variant === 'underline' ? 'border-b border-gray-200' : 'rounded-lg bg-slate-100 p-1',
        className,
      )}
    >
      {items.map((item) => {
        const selected = item.key === value;
        return (
          <button
            key={item.key}
            id={`${baseId}-tab-${item.key}`}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(item.key)}
            className={cx(
              'inline-flex items-center gap-1.5 rounded-lg font-medium transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 active:scale-[0.98]',
              variant === 'underline'
                ? selected
                  ? '-mb-px border-b-2 border-blue-600 bg-transparent px-3 py-2 text-sm text-blue-700'
                  : '-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-slate-600 hover:text-gray-900'
                : selected
                  ? 'bg-white px-3 py-1.5 text-xs text-blue-700 shadow-sm'
                  : 'px-3 py-1.5 text-xs text-slate-600 hover:text-gray-900',
            )}
          >
            <span>{item.label}</span>
            {item.count !== undefined ? (
              <span
                className={cx(
                  'rounded-md px-1.5 py-0.5 text-[11px] leading-none',
                  selected ? 'bg-blue-50 text-blue-700' : 'bg-slate-100 text-slate-500',
                )}
              >
                {item.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

// ---------- CopyButton ----------

export function CopyButton({
  text,
  label = '复制',
  className,
}: {
  text: string;
  label?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    },
    [],
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      try {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
        setCopied(true);
      } catch {
        setCopied(false);
        return;
      }
    }
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      aria-label={copied ? '已复制' : label}
      title={copied ? '已复制' : label}
      className={cx(
        'inline-flex items-center gap-1 rounded-lg font-medium transition-all duration-200 hover:bg-slate-100 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2',
        copied ? 'px-1.5 py-0.5 text-[11px] text-emerald-700' : 'px-1 py-0.5 text-slate-400 hover:text-slate-700',
        className,
      )}
    >
      <Icon name={copied ? 'check' : 'copy'} size={14} />
      {copied ? <span>已复制</span> : null}
    </button>
  );
}
