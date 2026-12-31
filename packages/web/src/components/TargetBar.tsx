import { ChevronDownIcon, KeyRound, Server } from 'lucide-react';

import { canUse, keyHeaderLabel, notAvailableFor } from '@tokenshield/client';
import type { AuthScheme, GatewayInfo } from '@tokenshield/client';

import { wifProviderLabel } from '../api';
import type { LabKey, LabTargetProfile } from '../api';
import { cn } from '../lib/utils';
import { GatewayKindBadge } from './GatewayKindBadge';

import {
  Button,
  Chip,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
  Separator,
  Toggle,
} from './ui';

/** "no key selected" — Radix reserves '' to mean "nothing selected". */
const NO_KEY = '__none__';

/**
 * The target bar: which gateway, which credential, presented how.
 *
 * It is interactive on every page, not just Connect. Every page's behaviour
 * depends on the target, and having to navigate back to a settings page to
 * change it — then navigate forward again — was the single most annoying thing
 * about using this tool.
 *
 * It stays pinned and always readable because the most expensive recurring bug
 * in this workspace has been "which gateway did that run actually hit?".
 *
 * Credentials come in two groups. API keys sign with a `cg-ak-` key; workload
 * identities sign with a token the engine builds (AWS, GCP, Azure) or one that
 * was pasted. Both are picked the same way and sent the same way, so they share
 * one control, grouped so the difference is visible.
 *
 * A gateway other than TokenShield shows its kind beside its name, and the key
 * header it takes in place of the Bearer / x-api-key switch: that kind's key
 * header is fixed (x-portkey-api-key, x-bf-vk, ...). Workload identities stay
 * listed but cannot be picked for it.
 */
export function TargetBar({
  profiles,
  keys,
  profileId,
  keyAlias,
  scheme,
  gateway,
  onProfile,
  onKey,
  onScheme,
  logCount,
  logOpen,
  onToggleLog,
}: {
  profiles: LabTargetProfile[];
  keys: LabKey[];
  profileId: string;
  keyAlias: string | null;
  scheme: AuthScheme;
  /** The selected gateway's kind. */
  gateway: GatewayInfo;
  onProfile: (id: string) => void;
  onKey: (alias: string | null) => void;
  onScheme: (scheme: AuthScheme) => void;
  logCount: number;
  logOpen: boolean;
  onToggleLog: () => void;
}) {
  const profile = profiles.find((p) => p.id === profileId);
  const apiKeys = keys.filter((k) => k.kind === 'api');
  const wifKeys = keys.filter((k) => k.kind === 'wif');
  const key = [...apiKeys, ...wifKeys].find((k) => k.alias === keyAlias);
  const isSession = profile?.source === 'session' || key?.source === 'session';
  const wifAllowed = canUse(gateway, 'wif');
  const messagesKey = gateway.kind?.messagesKeyHeader ?? null;
  const keyTitle =
    `How ${gateway.label} takes the key.` +
    (messagesKey !== null ? ` Anthropic Messages calls use ${keyHeaderLabel(messagesKey)}.` : '');

  return (
    <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-background/95 px-4 py-2 backdrop-blur">
      <div className="flex min-w-0 items-center gap-2">
        <Server aria-hidden className="size-3.5 text-muted-foreground" />
        <span className="sr-only">Gateway</span>
        <Select value={profileId} onValueChange={onProfile}>
          <SelectTrigger size="sm" className="w-auto gap-1.5 text-xs" aria-label="Gateway">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {profiles.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.label}
                {p.source === 'session' ? ' (session)' : ''}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <span
          className="mono hidden max-w-72 truncate text-2xs text-muted-foreground lg:inline"
          title={profile?.baseUrl}
        >
          {profile?.baseUrl ?? '—'}
        </span>
        <GatewayKindBadge kindId={gateway.kindId} label={gateway.kind?.label} />
      </div>

      <Separator orientation="vertical" className="h-5" />

      <div className="flex min-w-0 items-center gap-2">
        <KeyRound aria-hidden className="size-3.5 text-muted-foreground" />
        <Select value={keyAlias ?? NO_KEY} onValueChange={(v) => onKey(v === NO_KEY ? null : v)}>
          <SelectTrigger size="sm" className="w-auto gap-1.5 text-xs" aria-label="Credential">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_KEY}>No credential</SelectItem>
            {apiKeys.length > 0 && (
              <>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>API keys</SelectLabel>
                  {apiKeys.map((k) => (
                    <SelectItem key={k.alias} value={k.alias}>
                      {k.alias}
                      {k.source === 'session' ? ' (session)' : ''}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </>
            )}
            {wifKeys.length > 0 && (
              <>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>Workload identity</SelectLabel>
                  {wifKeys.map((k) => (
                    <SelectItem key={k.alias} value={k.alias} disabled={!wifAllowed}>
                      {k.alias} · {wifProviderLabel(k.wif?.provider)}
                      {k.source === 'session' ? ' (session)' : ''}
                      {!wifAllowed && ` — ${notAvailableFor(gateway)}`}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </>
            )}
          </SelectContent>
        </Select>
        {key !== undefined && key.kind === 'wif' ? (
          <span className="flex min-w-0 items-center gap-1.5">
            <Chip tone="info">{wifProviderLabel(key.wif?.provider)}</Chip>
            {key.wif?.audience !== null && key.wif?.audience !== undefined && (
              <span
                className="mono hidden max-w-64 truncate text-2xs text-muted-foreground md:inline"
                title={`Audience: ${key.wif.audience}`}
              >
                aud {key.wif.audience}
              </span>
            )}
          </span>
        ) : (
          key !== undefined && (
            <span className="mono text-2xs text-muted-foreground">{key.masked}</span>
          )
        )}
      </div>

      <Separator orientation="vertical" className="h-5" />

      {/* Two options, so a toggle rather than a select — one click, not two.
          Another kind of gateway has one fixed key header, shown, not switched. */}
      {!gateway.isTokenShield ? (
        <span
          className="mono inline-flex h-8 items-center rounded-md border border-border px-2.5 text-2xs text-muted-foreground"
          title={keyTitle}
        >
          {keyHeaderLabel(gateway.kind?.keyHeader)}
        </span>
      ) : (
        <Button
          variant="outline"
          size="sm"
          onClick={() => onScheme(scheme === 'bearer' ? 'x-api-key' : 'bearer')}
          title="How the credential is sent. Click to switch — the gateway accepts both, for keys and identity tokens alike."
          aria-label={`Credential header: ${scheme === 'bearer' ? 'Authorization Bearer' : 'x-api-key'}. Click to switch.`}
          className="mono h-8 px-2.5 text-2xs font-normal"
        >
          {scheme === 'bearer' ? 'Authorization: Bearer' : 'x-api-key'}
        </Button>
      )}

      {isSession && (
        <Chip
          tone="warn"
          title="This target was entered in the console and lives in memory only — it disappears when the lab server restarts."
        >
          session
        </Chip>
      )}

      {/* A Toggle, not a Button: the log panel is open or shut and this control
          reflects which. It previously said so in colour and a glyph only, so a
          screen reader announced "Exchange log, button" either way. Radix
          supplies `aria-pressed`; the chevron stays as the sighted
          affordance. */}
      <Toggle
        pressed={logOpen}
        onPressedChange={onToggleLog}
        aria-label="Exchange log"
        className="ml-auto font-sans"
      >
        Exchange log
        <span className="mono rounded bg-secondary px-1.5 text-2xs text-foreground">
          {logCount}
        </span>
        <ChevronDownIcon
          className={cn('size-3.5 transition-transform', logOpen && 'rotate-180')}
          aria-hidden
        />
      </Toggle>
    </header>
  );
}
