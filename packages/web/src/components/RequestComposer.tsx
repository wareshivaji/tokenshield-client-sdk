import { RotateCcw } from 'lucide-react';
import { useEffect } from 'react';
import type { ReactNode } from 'react';

import {
  canUseSurface,
  gapsMovingTo,
  notAvailableFor,
  probesFor,
  unknownFieldsIn,
} from '@tokenshield/client';
import type { SurfaceSpec } from '@tokenshield/client';

import { useActiveGateway, useModelHint } from '../labContext';
import { cn } from '../lib/utils';
import { ModelListNote } from './ModelListNote';
import type { Composer } from '../hooks/useComposer';
import {
  Button,
  Card,
  Chip,
  Field,
  Notice,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
} from './ui';

/**
 * The active tab's colour, by surface family.
 *
 * Kept through the move to Tabs rather than flattened to the primary colour.
 * In a COMPATIBILITY lab the family is information: an OpenAI-shaped surface,
 * an Anthropic-shaped one and a utility endpoint answer differently, and which
 * kind you are pointed at is the first thing you need to know when reading a
 * result. Losing it would have been a real regression dressed as consistency.
 */
const FAMILY_ACTIVE: Record<string, string> = {
  openai:
    'data-[state=active]:bg-primary/15 data-[state=active]:text-info-foreground data-[state=active]:ring-primary/40',
  anthropic:
    'data-[state=active]:bg-alt data-[state=active]:text-alt-foreground data-[state=active]:ring-alt-foreground/40',
  utility:
    'data-[state=active]:bg-secondary data-[state=active]:text-foreground data-[state=active]:ring-border',
};

/**
 * A surface's tab label. Anthropic-shaped surfaces say so, because "Messages"
 * alone does not tell a reader the request and the error envelope are a
 * different vendor's.
 */
export function surfaceLabel(surface: SurfaceSpec): string {
  if (surface.family === 'anthropic' && !/anthropic/i.test(surface.label)) {
    return `${surface.label} (Anthropic)`;
  }
  return surface.label;
}

export function RequestComposer({
  composer,
  surfaces,
  showProbes = false,
  extraControls,
  actions,
  sendHint,
  onSubmit,
}: {
  composer: Composer;
  surfaces: readonly SurfaceSpec[];
  showProbes?: boolean;
  /** Surface-specific toggles, rendered beside the model and prompt. */
  extraControls?: ReactNode;
  /** The send / stop row. */
  actions: ReactNode;
  sendHint?: ReactNode;
  /** Ctrl/Cmd+Enter in the body editor. Sending is the only thing you do here. */
  onSubmit?: () => void;
}) {
  const probes = showProbes ? probesFor(composer.surface.id) : [];

  // Another kind of gateway may not have every API: those tabs are switched
  // off, and if the one in use is among them the composer moves to the first
  // it has. TokenShield has them all, so nothing moves for it.
  const gateway = useActiveGateway();
  const modelHint = useModelHint();
  const { setSurfaceId } = composer;
  const surfaceOk = canUseSurface(gateway, composer.surface.id);
  const firstUsable = surfaces.find((s) => canUseSurface(gateway, s.id))?.id;
  useEffect(() => {
    if (!surfaceOk && firstUsable !== undefined) setSurfaceId(firstUsable);
    // setSurfaceId is rebuilt every render; the two values say when to move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [surfaceOk, firstUsable]);

  // Fields in the body that this surface's contract does not list, per LiteLLM
  // v1.100.0 (see fields.ts). Deliberately a NOTE and not an error: sending an
  // out-of-contract field is often the whole point of the test — whether the
  // gateway rejects it or silently ignores it is the finding. Blocking send
  // here would remove the only way to ask.
  const strayFields = composer.parsed.ok
    ? unknownFieldsIn(composer.surface.id, composer.parsed.value)
    : [];

  // What a request loses arriving at THIS surface from the other one. Only the
  // gaps with no replacement are shown: those are the ones that fail silently.
  // Defined between chat completions and responses only, so other surfaces
  // (Anthropic messages) show nothing rather than the wrong pair's gaps.
  const showLosses =
    composer.surface.id === 'responses' || composer.surface.id === 'chat.completions';
  const silentLosses = showLosses
    ? gapsMovingTo(composer.surface.id === 'responses' ? 'responses' : 'chat.completions').filter(
        (g) => g.equivalent === null,
      )
    : [];

  return (
    <div className="min-w-0 space-y-5">
      <Card
        title="API to call"
        subtitle={composer.surface.docs}
        right={
          <Chip tone={composer.surface.family === 'anthropic' ? 'alt' : 'neutral'}>
            {composer.surface.method} {composer.surface.path}
          </Chip>
        }
      >
        {/* Radix Tabs for the keyboard behaviour: arrow keys move between
            surfaces and the group carries one tab stop, where the old button
            row needed a Tab press per surface and announced no relationship
            between them. There is no TabsContent - selecting a surface changes
            what the composer BUILDS rather than revealing a panel. */}
        <Tabs value={composer.surface.id} onValueChange={composer.setSurfaceId}>
          <TabsList aria-label="Surface">
            {surfaces.map((s) => {
              const usable = canUseSurface(gateway, s.id);
              const trigger = (
                <TabsTrigger
                  key={s.id}
                  value={s.id}
                  data-family={s.family}
                  disabled={!usable}
                  title={usable ? `${s.method} ${s.path} — ${s.docs}` : undefined}
                  className={cn('text-xs', FAMILY_ACTIVE[s.family])}
                >
                  {surfaceLabel(s)}
                </TabsTrigger>
              );
              // A disabled tab takes no pointer events, so the reason sits on
              // a wrapper that does: it shows on hover where the tab is.
              return usable ? (
                trigger
              ) : (
                <span key={s.id} title={notAvailableFor(gateway)} className="inline-flex">
                  {trigger}
                </span>
              );
            })}
          </TabsList>
        </Tabs>
        {surfaces.some((s) => !canUseSurface(gateway, s.id)) && (
          <p className="mt-2 text-xs text-muted-foreground">
            The greyed-out APIs are not available for {gateway.label}.
          </p>
        )}

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Field label="Model" hint={modelHint}>
            {/* An empty `value` is not a legal Radix item value — it is how the
                component spells "nothing selected" internally — so the
                no-models case becomes a placeholder on a disabled trigger
                rather than a selectable option nobody should pick. */}
            <Select
              value={composer.model === '' ? undefined : composer.model}
              onValueChange={composer.setModel}
              disabled={composer.models.length === 0}
            >
              <SelectTrigger aria-label="Model">
                <SelectValue placeholder="No models for this credential" />
              </SelectTrigger>
              <SelectContent>
                {composer.models.map((m) => (
                  <SelectItem key={m.id} value={m.id}>
                    {m.id}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <ModelListNote
              empty={composer.models.length === 0}
              error={composer.modelsError}
              loading={composer.modelsLoading}
              onRetry={composer.reloadModels}
            />
          </Field>

          <Field label="Prompt" htmlFor="composer-prompt">
            <Textarea
              id="composer-prompt"
              rows={2}
              value={composer.prompt}
              onChange={(e) => composer.setPrompt(e.target.value)}
              className="font-sans text-sm"
            />
          </Field>
        </div>

        {extraControls !== undefined && (
          <div className="mt-4 border-t border-border pt-4">{extraControls}</div>
        )}
      </Card>

      {showProbes && (
        <Card
          title="Probes (optional)"
          subtitle="Click one to change the request body below into a known tricky case. Amber ones are known gateway issues."
        >
          {probes.length === 0 ? (
            <p className="text-xs text-muted-foreground">No probes for this API yet.</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {/* Buttons, not a toggle group: each one PATCHES the body below
                  and nothing stays pressed. The amber variant marks a probe that
                  exercises behaviour we believe is wrong today - the same amber
                  the ledger uses for a landmine. */}
              {probes.map((probe) => (
                <Button
                  key={probe.id}
                  type="button"
                  variant={probe.landmine ? 'warn' : 'outline'}
                  size="sm"
                  title={`${probe.why} (expected: ${probe.expectation})`}
                  onClick={() => composer.applyProbe(probe)}
                  disabled={!composer.parsed.ok}
                  aria-pressed={composer.lastProbe?.id === probe.id}
                  className="h-7 px-2.5 text-2xs font-normal"
                >
                  {probe.label}
                </Button>
              ))}
            </div>
          )}
          {composer.lastProbe !== null && (
            <div className="mt-3 rounded-md border border-border bg-background/40 px-3 py-2 text-xs animate-in fade-in-0">
              <p className="text-foreground">
                <span className="font-medium">{composer.lastProbe.label}</span> —{' '}
                <span className="text-muted-foreground">{composer.lastProbe.why}</span>
              </p>
              <p className="mt-1 text-muted-foreground">
                Expected: {composer.lastProbe.expectation}
              </p>
            </div>
          )}
        </Card>
      )}

      <Card
        title="Request body"
        subtitle="Exactly what gets sent. You can edit it, and nothing is corrected for you."
        right={
          <Button
            type="button"
            onClick={composer.reset}
            variant="ghost"
            size="sm"
            disabled={!composer.dirty}
            title="Rebuild the body from the API, model and prompt"
            className="text-muted-foreground"
          >
            <RotateCcw />
            Reset
          </Button>
        }
      >
        <textarea
          aria-label="Request body"
          aria-invalid={!composer.parsed.ok}
          className={cn(
            'mono h-64 w-full resize-y rounded-md border bg-background p-3 text-xs leading-relaxed text-foreground outline-none transition-colors',
            composer.parsed.ok ? 'border-input hover:border-ring/50' : 'border-destructive/70',
          )}
          spellCheck={false}
          value={composer.bodyText}
          onChange={(e) => composer.setBodyText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              onSubmit?.();
            }
          }}
        />
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {actions}
          {!composer.parsed.ok ? (
            <span className="mono text-xs text-fail-foreground">
              Not valid JSON: {composer.parsed.error}
            </span>
          ) : composer.missingModel ? (
            <span className="text-xs text-warn-foreground">
              No model picked. Pick one above, or type one into the request body.
            </span>
          ) : (
            sendHint
          )}
          {onSubmit !== undefined && (
            <span className="ml-auto text-2xs text-muted-foreground">
              <Kbd>Ctrl</Kbd> / <Kbd>⌘</Kbd> + <Kbd>Enter</Kbd> to send
            </span>
          )}
        </div>

        {strayFields.length > 0 && (
          <Notice tone="warn" compact title="This API does not list these fields" className="mt-3">
            <p className="flex flex-wrap gap-1">
              {strayFields.map((f) => (
                <Chip key={f} tone="warn">
                  {f}
                </Chip>
              ))}
            </p>
            <p className="text-muted-foreground">
              Checked against LiteLLM v1.100.0. You can still send them to see whether the gateway
              refuses them or quietly ignores them. An ignored{' '}
              <code className="mono">max_tokens</code> on Responses caps nothing, so the whole
              answer is billed.
            </p>
          </Notice>
        )}

        {silentLosses.length > 0 && (
          <details className="mt-3 rounded-md border border-border bg-background/40 px-3 py-2">
            <summary className="cursor-pointer select-none text-xs text-muted-foreground hover:text-foreground">
              {silentLosses.length} fields have no equivalent on{' '}
              <code className="mono">{composer.surface.id}</code>
            </summary>
            <ul className="mt-2 space-y-1">
              {silentLosses.map((g) => (
                <li key={g.field} className="text-xs leading-relaxed text-muted-foreground">
                  <code className="mono text-foreground">{g.field}</code> — {g.consequence}
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              A request that carries one of these still succeeds on this API, but behaves
              differently and shows no error.
            </p>
          </details>
        )}
      </Card>
    </div>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="mono rounded border border-border bg-secondary px-1 py-px text-2xs text-foreground">
      {children}
    </kbd>
  );
}
