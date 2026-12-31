import type { CheckStatus, VerdictKind } from '@tokenshield/client';
import {
  Check,
  ChevronsUpDown,
  CircleAlert,
  CircleCheck,
  CircleDollarSign,
  Copy,
  Info,
  LoaderCircle,
  Minus,
  TriangleAlert,
  X,
} from 'lucide-react';
import { Fragment, useState } from 'react';
import type { ComponentProps, ReactNode } from 'react';

import { ApiError, NOT_AVAILABLE_FOR_GATEWAY, WIF_TOKEN_UNAVAILABLE } from '@/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';

/**
 * The lab's own components - the ones that encode something about THIS domain
 * rather than about buttons.
 *
 * This file is what `components/ui.tsx` used to be. It kept its exports and
 * lost its styling: every colour and radius that used to be spelled out here as
 * literal utility classes now comes from a token or a primitive variant. The
 * public API is unchanged on purpose, so the thirteen files that import from
 * `components/ui` did not have to be touched to gain the new look.
 *
 * What stayed here and what moved out was decided by one question: would a
 * different app want this? `Button` and `Select` would go in any app, so they
 * are primitives. `VerdictLegend` explains the classifier's vocabulary and
 * `Json` exists because this tool's output gets pasted into tickets - neither
 * means anything elsewhere.
 *
 * The 2026-12 polish added the small pieces the pages had each been spelling
 * out by hand: `Stat` (three copies, named Stat, Meta and Metric), `Chip` (the
 * little coloured mono tags, a dozen literal copies), `IconButton`, `Spinner`,
 * `ErrorNotice` and `SectionTitle`.
 */

/** Re-exported so pages can type their own outcome→tone maps. */
export type CheckStatusLike = CheckStatus;

export function Card({
  title,
  subtitle,
  right,
  children,
  flush = false,
  className,
}: {
  title: string;
  subtitle?: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  /** No body padding - for content that brings its own edges, like a table. */
  flush?: boolean;
  className?: string;
}) {
  return (
    <section
      className={cn(
        'min-w-0 rounded-lg border border-border bg-card shadow-sm shadow-black/20',
        className,
      )}
    >
      <header className="flex items-start justify-between gap-4 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="text-sm font-medium text-card-foreground">{title}</h2>
          {subtitle !== undefined && subtitle !== '' && (
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{subtitle}</p>
          )}
        </div>
        {right !== undefined && <div className="flex shrink-0 items-center gap-2">{right}</div>}
      </header>
      <div className={flush ? undefined : 'p-4'}>{children}</div>
    </section>
  );
}

const CHECK_ICON: Record<CheckStatus, typeof Check> = {
  pass: Check,
  warn: TriangleAlert,
  fail: X,
  skip: Minus,
};

/**
 * A check outcome.
 *
 * `CheckStatus` and `Badge`'s variants are deliberately the same four names, so
 * this is a lookup rather than a mapping table. The icon is kept because these
 * pills are read in dense rows where colour alone is not enough - and colour
 * alone is not an accessible distinction in any case.
 */
export function StatusPill({
  status,
  label,
  className,
}: {
  status: CheckStatus;
  label?: string;
  /** For a dense grid that needs a smaller pill. */
  className?: string;
}) {
  const Icon = CHECK_ICON[status];
  return (
    <Badge variant={status} className={cn('font-normal', className)}>
      <Icon aria-hidden />
      {label ?? status}
    </Badge>
  );
}

/** Verdicts that mean "the gateway did its job", not "something broke". */
const EXPECTED_REJECTIONS: ReadonlySet<string> = new Set([
  'budget',
  'ratelimit',
  'guardrail',
  'model-denied',
  'org-policy',
  'ip-blocked',
  'tool-policy',
]);

/**
 * The tone for a verdict. Takes a plain string on purpose: the engine adds
 * categories over time, and a kind this build has never heard of should still
 * render - as a failure, which is the safe reading - rather than crash.
 */
export function verdictTone(kind: VerdictKind | string): CheckStatus {
  if (kind === 'ok') return 'pass';
  if (EXPECTED_REJECTIONS.has(kind)) return 'warn';
  return 'fail';
}

export function VerdictPill({ kind }: { kind: VerdictKind | string }) {
  return <StatusPill status={verdictTone(kind)} label={kind} />;
}

/**
 * A labelled control.
 *
 * No longer a `<label>` wrapping its child. It could be while every control was
 * a native `<select>`; a composed Radix control is several elements and nesting
 * one inside a label makes the label's implicit association ambiguous. `Label`
 * handles the association instead, and `htmlFor` can be passed when a control
 * needs it explicitly.
 */
export function Field({
  label,
  hint,
  htmlFor,
  children,
  className,
}: {
  label: string;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('block min-w-0', className)}>
      <Label htmlFor={htmlFor} className="mb-1.5">
        {label}
      </Label>
      {children}
      {hint !== undefined && (
        <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">{hint}</span>
      )}
    </div>
  );
}

/** The small caption that opens a block inside a card. */
export function SectionTitle({
  children,
  right,
  className,
}: {
  children: ReactNode;
  right?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('mb-2 flex min-h-6 items-center justify-between gap-3', className)}>
      <h3 className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
        {children}
      </h3>
      {right}
    </div>
  );
}

/**
 * One labelled value.
 *
 * Regular weight on purpose: these sit in rows of four to eight, and a row of
 * bold numbers reads as a dashboard shouting rather than an instrument reading.
 */
export function Stat({
  label,
  value,
  mono = true,
  className,
}: {
  label: string;
  value: ReactNode;
  mono?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'min-w-0 rounded-md border border-border bg-background/40 px-3 py-2',
        className,
      )}
    >
      <div className="text-2xs text-muted-foreground">{label}</div>
      <div
        className={cn('mt-0.5 truncate text-sm text-foreground', mono && 'mono')}
        title={typeof value === 'string' ? value : undefined}
      >
        {value}
      </div>
    </div>
  );
}

export type ChipTone = 'neutral' | 'info' | 'warn' | 'fail' | 'ok' | 'alt';

const CHIP_TONE: Record<ChipTone, string> = {
  neutral: 'bg-secondary text-muted-foreground',
  info: 'bg-info text-info-foreground',
  warn: 'bg-warn text-warn-foreground',
  fail: 'bg-fail text-fail-foreground',
  ok: 'bg-ok text-ok-foreground',
  alt: 'bg-alt text-alt-foreground',
};

/** A small square-cornered tag: a policy, a source, a kind, a field name. */
export function Chip({
  tone = 'neutral',
  mono = true,
  className,
  ...props
}: ComponentProps<'span'> & { tone?: ChipTone; mono?: boolean }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-px text-2xs leading-4',
        mono && 'mono',
        CHIP_TONE[tone],
        className,
      )}
      {...props}
    />
  );
}

/**
 * A square icon-only button with a tooltip.
 *
 * Row actions use this rather than text links: a column of "remove" links
 * reads as content, and a link carries no hint that it acts rather than
 * navigates. `label` is both the accessible name and the tooltip text, so the
 * two cannot drift.
 */
export function IconButton({
  label,
  side = 'top',
  size = 'icon-sm',
  variant = 'outline',
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, 'size' | 'aria-label'> & {
  label: string;
  side?: 'top' | 'left';
  size?: 'icon-sm' | 'icon-xs';
}) {
  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      aria-label={label}
      data-tooltip={label}
      data-tooltip-side={side === 'left' ? 'left' : undefined}
      className={cn('text-muted-foreground hover:text-foreground', className)}
      {...props}
    />
  );
}

export function Spinner({ className }: { className?: string }) {
  return (
    <LoaderCircle
      aria-hidden
      className={cn('size-3.5 animate-spin motion-reduce:animate-none', className)}
    />
  );
}

// ── JSON ─────────────────────────────────────────────────────────────────────

// Strings (with an optional trailing colon, which makes them keys), literals
// and numbers - the four things worth colouring in pretty-printed JSON.
const JSON_TOKEN =
  /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g;

/** Above this the text is shown plain: thousands of spans buy nothing on a 1 MB body. */
const HIGHLIGHT_LIMIT = 60_000;

function highlightJson(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const match of text.matchAll(JSON_TOKEN)) {
    const token = match[0];
    const at = match.index;
    if (at > last) out.push(text.slice(last, at));
    let tone = 'text-syntax-number';
    if (token.startsWith('"'))
      tone = /:\s*$/.test(token) ? 'text-syntax-key' : 'text-syntax-string';
    else if (token === 'true' || token === 'false' || token === 'null')
      tone = 'text-syntax-literal';
    out.push(
      <span key={n++} className={tone}>
        {token}
      </span>,
    );
    last = at + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/**
 * A JSON block you can actually get data out of.
 *
 * The copy button is the point: most of what this tool produces ends up pasted
 * into a ticket or a message, and selecting text out of a scrolling `<pre>` is
 * miserable. Large payloads collapse by default so a 1024-dimension embedding
 * does not bury the page. Keys, strings, numbers and literals are coloured
 * quietly so the structure of a gateway error can be read at a glance.
 */
export function Json({
  value,
  maxHeight = 320,
  collapsedByDefault,
}: {
  value: unknown;
  maxHeight?: number;
  collapsedByDefault?: boolean;
}) {
  const text = JSON.stringify(value, null, 2) ?? 'undefined';
  const big = text.length > 4000;
  const [open, setOpen] = useState(!(collapsedByDefault ?? big));
  const [copied, setCopied] = useState(false);
  const collapsible = big || collapsedByDefault === true;

  return (
    <div className="group/json relative">
      <div className="absolute right-1.5 top-1.5 z-10 flex gap-1">
        {collapsible && (
          <IconButton
            size="icon-xs"
            side="left"
            label={open ? 'Collapse' : `Expand (${text.length.toLocaleString()} characters)`}
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className="bg-card"
          >
            <ChevronsUpDown />
          </IconButton>
        )}
        <IconButton
          size="icon-xs"
          side="left"
          label={copied ? 'Copied' : 'Copy JSON'}
          className="bg-card"
          onClick={() => {
            void navigator.clipboard
              .writeText(text)
              .then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              })
              .catch(() => setCopied(false));
          }}
        >
          {copied ? <Check className="text-ok-foreground" /> : <Copy />}
        </IconButton>
      </div>
      {open ? (
        <pre
          className="mono overflow-auto rounded-md border border-border bg-background p-3 pr-16 text-xs leading-relaxed text-foreground"
          style={{ maxHeight }}
        >
          {text.length <= HIGHLIGHT_LIMIT ? highlightJson(text) : text}
        </pre>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mono block w-full truncate rounded-md border border-border bg-background p-3 pr-16 text-left text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          {text.slice(0, 160).replace(/\s+/g, ' ')}…
        </button>
      )}
    </div>
  );
}

/** Label / value pairs, for data whose fields are not known in advance. */
export function KeyValueList({
  entries,
  className,
}: {
  entries: ReadonlyArray<readonly [string, ReactNode]>;
  className?: string;
}) {
  return (
    <dl
      className={cn(
        'grid grid-cols-[minmax(7rem,max-content)_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-xs',
        className,
      )}
    >
      {entries.map(([label, value]) => (
        <Fragment key={label}>
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="mono min-w-0 break-all text-foreground">{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}

/**
 * What the verdict names mean, on tap.
 *
 * The whole point of the classifier is that "it failed" is useless and
 * `budget` versus `ratelimit` is not — but only if the reader knows the
 * vocabulary. Rather than a doc nobody opens, the legend sits next to where the
 * words appear.
 */
export function VerdictLegend() {
  const [open, setOpen] = useState(false);
  const rows: Array<[string, string]> = [
    ['ok', 'The gateway accepted it'],
    ['auth', 'Missing or invalid credential'],
    ['budget', 'A spend cap was reached — 429 with insufficient_quota'],
    ['ratelimit', 'The per-minute limiter refused it — a different 429 entirely'],
    ['model-denied', "The key's allowedModels does not include that model"],
    ['org-policy', "The organization's gateway settings refused it, not the key's"],
    ['no-credential', 'The key has no credential mapped for that provider'],
    ['ip-blocked', 'The source IP is not in the key allowlist'],
    ['guardrail', 'Blocked by a content rule — arrives as a 400, not a 403'],
    ['tool-policy', 'A tool policy refused the request'],
    ['bad-request', 'Malformed request, with no more specific cause'],
    ['not-found', 'No such route, model or resource'],
    ['server-error', 'The gateway answered 5xx'],
    ['transport-error', 'No response at all — refused, timed out, unresolvable'],
  ];
  return (
    <div className="text-xs">
      <Button
        variant="link"
        size="xs"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="h-auto px-0 text-xs font-normal text-muted-foreground underline decoration-dotted underline-offset-4 hover:text-foreground"
      >
        What do these verdicts mean?
      </Button>
      {open && (
        <dl className="mt-2 grid gap-x-6 gap-y-1.5 rounded-md border border-border bg-background/60 p-3 animate-in fade-in-0 sm:grid-cols-2">
          {rows.map(([name, meaning]) => (
            <div key={name} className="flex gap-3">
              <dt className="mono w-28 shrink-0 text-foreground">{name}</dt>
              <dd className="text-muted-foreground">{meaning}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  );
}

export type NoticeTone = 'warn' | 'info' | 'fail' | 'ok';

const NOTICE_TONE: Record<NoticeTone, { box: string; title: string; icon: typeof Info }> = {
  warn: {
    box: 'border-warn-foreground/25 bg-warn',
    title: 'text-warn-foreground',
    icon: TriangleAlert,
  },
  info: { box: 'border-info-foreground/25 bg-info', title: 'text-info-foreground', icon: Info },
  fail: {
    box: 'border-fail-foreground/30 bg-fail',
    title: 'text-fail-foreground',
    icon: CircleAlert,
  },
  ok: { box: 'border-ok-foreground/25 bg-ok', title: 'text-ok-foreground', icon: CircleCheck },
};

/**
 * A message the reader should not miss: a state to fix, a failure, a result.
 *
 * The icon and title carry the tone; the body stays in the normal text colour,
 * because a whole paragraph in amber is harder to read than one amber line.
 * `compact` is for notes inside a card rather than across the top of a page.
 */
export function Notice({
  tone,
  title,
  children,
  compact = false,
  className,
}: {
  tone: NoticeTone;
  title?: string;
  children?: ReactNode;
  compact?: boolean;
  className?: string;
}) {
  const t = NOTICE_TONE[tone];
  const Icon = t.icon;
  return (
    <div
      role={tone === 'fail' ? 'alert' : 'status'}
      className={cn(
        'flex gap-3 rounded-lg border animate-in fade-in-0',
        compact ? 'px-3 py-2 text-xs' : 'px-4 py-3 text-sm',
        t.box,
        className,
      )}
    >
      <Icon
        aria-hidden
        className={cn('mt-0.5 shrink-0', compact ? 'size-3.5' : 'size-4', t.title)}
      />
      <div className="min-w-0 flex-1">
        {title !== undefined && <p className={cn('font-medium', t.title)}>{title}</p>}
        {children !== undefined && (
          <div
            className={cn(
              'space-y-1 leading-relaxed text-foreground',
              title !== undefined && 'mt-0.5',
              compact ? 'text-xs' : 'text-sm',
            )}
          >
            {children}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A failed request, as a notice.
 *
 * One special case: the engine answers `wif_token_unavailable` when it could
 * not build a workload identity token. That is a setup problem on the machine
 * running the engine, not a gateway result, and nothing was sent - so it gets
 * its own title and says so, instead of reading like a gateway failure.
 *
 * The other: `not_available_for_gateway`, when the selected gateway does not
 * have what was asked (an API, workload identity, MCP). That is not a failure
 * either: nothing was sent, and the engine's sentence names the gateway.
 */
export function ErrorNotice({
  error,
  title = 'Request failed',
  compact,
  className,
}: {
  error: Error | string | null | undefined;
  title?: string;
  compact?: boolean;
  className?: string;
}) {
  if (error === null || error === undefined) return null;
  if (error instanceof ApiError && error.code === WIF_TOKEN_UNAVAILABLE) {
    return (
      <Notice
        tone="warn"
        title="Workload identity token unavailable"
        compact={compact}
        className={className}
      >
        <p>{error.message}</p>
        <p className="text-muted-foreground">
          The engine builds this token from the cloud credentials on the machine it runs on. Nothing
          was sent to the gateway, so no exchange was recorded.
        </p>
      </Notice>
    );
  }
  if (error instanceof ApiError && error.code === NOT_AVAILABLE_FOR_GATEWAY) {
    return (
      <Notice
        tone="info"
        title="Not available for this gateway"
        compact={compact}
        className={className}
      >
        <p>{error.message}</p>
        <p className="text-muted-foreground">
          Nothing was sent to the gateway. Pick another API or another gateway.
        </p>
      </Notice>
    );
  }
  const message = typeof error === 'string' ? error : error.message;
  return (
    <Notice tone="fail" title={title} compact={compact} className={className}>
      <p className="break-words">{message}</p>
    </Notice>
  );
}

/**
 * "This costs money", said once, beside the button that does it. It used to be
 * on the page header, the sidebar and the cards too, and nobody reads a warning
 * that is everywhere.
 */
export function SpendNote({ children }: { children?: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
      <CircleDollarSign aria-hidden className="size-4 text-warn-foreground" />
      {children ?? 'Uses real tokens'}
    </span>
  );
}

export function Empty({
  children,
  icon: Icon,
  className,
}: {
  children: ReactNode;
  icon?: typeof Info;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border px-6 py-8 text-center',
        className,
      )}
    >
      {Icon !== undefined && <Icon aria-hidden className="size-5 text-muted-foreground" />}
      <p className="max-w-md text-sm leading-relaxed text-muted-foreground">{children}</p>
    </div>
  );
}

/** A visible "loading" line, for a panel that is waiting on the engine. */
export function Loading({ children = 'Loading…' }: { children?: ReactNode }) {
  return (
    <div className="flex items-center gap-2 px-4 py-6 text-xs text-muted-foreground">
      <Spinner />
      {children}
    </div>
  );
}
