import { Check, CircleCheck, Copy, KeyRound, Play, Plus, Trash, X } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';

import type { KeyKind } from '@tokenshield/client';

import { api, asError, isCallKey, wifProviderLabel } from '../api';
import type { LabKey, LabTargetProfile, WifCloud } from '../api';
import { cn } from '../lib/utils';
import {
  Button,
  Card,
  Chip,
  ErrorNotice,
  Field,
  IconButton,
  Input,
  Notice,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from './ui';

/** `wif-make`: the engine makes the token itself, from the cloud login on its machine. */
type NewKeyKind = KeyKind | 'wif' | 'wif-make';

const SECRET_PLACEHOLDER: Record<Exclude<NewKeyKind, 'wif-make'>, string> = {
  api: 'cg-ak-…',
  wif: 'Paste the raw token — ts-aws-v1.…, ts-azure-v1.… or a JWT',
  management: 'cg-mk-…',
  admin: 'Admin key',
};

/** What each cloud signs in as, for the "make the token here" form. */
const SIGN_IN_AS: Record<WifCloud, { label: string; placeholder: string; hint: string }> = {
  aws: {
    label: 'AWS profile',
    placeholder: 'default',
    hint: 'Blank uses your default AWS login. If it has expired, run aws sso login first.',
  },
  gcp: {
    label: 'Service account',
    placeholder: 'bot@my-project.iam.gserviceaccount.com',
    hint: 'gcloud must be signed in, with permission to make tokens for this account.',
  },
  azure: {
    label: 'App id',
    placeholder: '00000000-0000-0000-0000-000000000000',
    hint: 'The TokenShield app registration. az must be signed in as a service principal.',
  },
};

const CLOUD_NAME: Record<WifCloud, string> = { aws: 'AWS', gcp: 'Google Cloud', azure: 'Azure' };

/**
 * Target *management* — adding and removing gateways and keys.
 *
 * Deliberately not a selector. Selection moved to the bar at the top of every
 * page, and leaving a second copy of the same three controls here meant one
 * screen with two ways to change the same thing and no hint which one mattered.
 * This is the inventory; the bar is the switch. Clicking a row still selects
 * it, because that is what a reader expects a row to do.
 */
export function TargetPicker({
  profiles,
  keys,
  activeProfileId,
  activeKeyAlias,
  onTargetsChanged,
  onProfile,
  onKey,
  onRun,
  running,
  runError,
}: {
  profiles: LabTargetProfile[];
  keys: LabKey[];
  activeProfileId: string;
  activeKeyAlias: string | null;
  onTargetsChanged: () => void;
  onProfile: (id: string) => void;
  onKey: (alias: string) => void;
  onRun: () => void;
  running: boolean;
  runError: Error | null;
}) {
  const [addingProfile, setAddingProfile] = useState(false);
  const [profileLabel, setProfileLabel] = useState('');
  const [profileUrl, setProfileUrl] = useState('');
  const [profileError, setProfileError] = useState<Error | null>(null);

  const [addingKey, setAddingKey] = useState(false);
  const [keyAliasInput, setKeyAliasInput] = useState('');
  const [keySecret, setKeySecret] = useState('');
  const [keyKind, setKeyKind] = useState<NewKeyKind>('api');
  const [keyError, setKeyError] = useState<Error | null>(null);
  const [keyNotice, setKeyNotice] = useState<string | null>(null);

  // The "make the token here" form. None of these is a secret.
  const [wifCloud, setWifCloud] = useState<WifCloud>('aws');
  const [wifAudience, setWifAudience] = useState('');
  const [wifSubject, setWifSubject] = useState('');
  const [wifRegion, setWifRegion] = useState('');
  // The token just made, held only until dismissed, for "Copy token".
  const [made, setMade] = useState<{ alias: string; token: string; masked: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const [busy, setBusy] = useState(false);

  async function submitProfile(): Promise<void> {
    setBusy(true);
    setProfileError(null);
    try {
      const created = await api.addProfile({ label: profileLabel, baseUrl: profileUrl });
      setProfileLabel('');
      setProfileUrl('');
      setAddingProfile(false);
      onTargetsChanged();
      onProfile(created.id);
    } catch (err) {
      setProfileError(asError(err));
    } finally {
      setBusy(false);
    }
  }

  async function submitKey(): Promise<void> {
    if (keyKind === 'wif-make') return; // that form has its own button: makeToken
    setBusy(true);
    setKeyError(null);
    setKeyNotice(null);
    try {
      const created = await api.addKey({ alias: keyAliasInput, secret: keySecret, kind: keyKind });
      // Clear the pasted value immediately — the backend holds it now, and the
      // tab has no reason to keep it in a form field.
      setKeySecret('');
      setKeyAliasInput('');
      setAddingKey(false);
      onTargetsChanged();
      if (isCallKey(created)) onKey(created.alias);
      if (created.warning !== undefined) setKeyNotice(created.warning);
    } catch (err) {
      setKeyError(asError(err));
    } finally {
      setBusy(false);
    }
  }

  async function makeToken(): Promise<void> {
    setBusy(true);
    setKeyError(null);
    setKeyNotice(null);
    setMade(null);
    try {
      const created = await api.makeWifToken({
        alias: keyAliasInput,
        provider: wifCloud,
        audience: wifAudience,
        subject: wifSubject,
        region: wifCloud === 'aws' ? wifRegion : undefined,
      });
      setKeyAliasInput('');
      setAddingKey(false);
      onTargetsChanged();
      onKey(created.alias);
      setMade({ alias: created.alias, token: created.token, masked: created.tokenMasked });
      setCopied(false);
    } catch (err) {
      setKeyError(asError(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(kind: 'profile' | 'key', id: string): Promise<void> {
    const setErr = kind === 'profile' ? setProfileError : setKeyError;
    setErr(null);
    try {
      if (kind === 'profile') await api.removeProfile(id);
      else await api.removeKey(id);
      onTargetsChanged();
    } catch (err) {
      setErr(asError(err));
    }
  }

  const apiKeys = keys.filter((k) => k.kind === 'api');
  const wifKeys = keys.filter((k) => k.kind === 'wif');
  const otherKeys = keys.filter((k) => !isCallKey(k));

  return (
    <Card
      title="Gateways and credentials"
      subtitle="Click one to use it. Every page sends to the pair selected here, which the bar at the top always shows."
      right={
        <Button type="button" onClick={onRun} disabled={running} size="sm">
          {running ? <Spinner /> : <Play />}
          {running ? 'Running preflight…' : 'Run preflight'}
        </Button>
      }
    >
      <div className="grid gap-6 lg:grid-cols-2">
        {/* ── Gateways ── */}
        <section className="min-w-0">
          <ListHeader
            title="Gateways"
            open={addingProfile}
            addLabel="Add gateway"
            onToggle={() => {
              setAddingProfile(!addingProfile);
              setProfileError(null);
            }}
          />

          {addingProfile && (
            <div className="mb-3 space-y-3 rounded-md border border-border bg-background/40 p-3 animate-in fade-in-0">
              <Field label="Label" htmlFor="new-profile-label">
                <Input
                  id="new-profile-label"
                  placeholder="Staging"
                  value={profileLabel}
                  onChange={(e) => setProfileLabel(e.target.value)}
                />
              </Field>
              <Field label="Base URL" htmlFor="new-profile-url">
                <Input
                  id="new-profile-url"
                  className="mono"
                  placeholder="https://gateway.example.com"
                  value={profileUrl}
                  onChange={(e) => setProfileUrl(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void submitProfile();
                  }}
                />
              </Field>
              <Button
                type="button"
                size="sm"
                disabled={busy || profileUrl.trim().length === 0}
                onClick={() => void submitProfile()}
              >
                Add gateway
              </Button>
            </div>
          )}

          <ul className="space-y-1.5">
            {profiles.map((p) => (
              <TargetRow
                key={p.id}
                active={p.id === activeProfileId}
                onSelect={() => onProfile(p.id)}
                name={p.label}
                detail={p.baseUrl}
                chips={
                  p.usageLookup === true ? (
                    <Chip tone="info" title="The engine can read this gateway's usage records">
                      usage lookup
                    </Chip>
                  ) : undefined
                }
                source={p.source}
                onRemove={() => void remove('profile', p.id)}
              />
            ))}
          </ul>
          <ErrorNotice error={profileError} compact className="mt-2" />
        </section>

        {/* ── Credentials ── */}
        <section className="min-w-0">
          <ListHeader
            title="Credentials"
            open={addingKey}
            addLabel="Add credential"
            onToggle={() => {
              setAddingKey(!addingKey);
              setKeyError(null);
              setKeySecret('');
            }}
          />

          {addingKey && (
            <div className="mb-3 space-y-3 rounded-md border border-border bg-background/40 p-3 animate-in fade-in-0">
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="Alias" htmlFor="new-key-alias">
                  <Input
                    id="new-key-alias"
                    className="mono"
                    placeholder="STAGING_BEDROCK"
                    value={keyAliasInput}
                    onChange={(e) => setKeyAliasInput(e.target.value)}
                  />
                </Field>
                <Field label="Kind">
                  <Select value={keyKind} onValueChange={(v) => setKeyKind(v as NewKeyKind)}>
                    <SelectTrigger aria-label="Credential kind">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="api">API key (cg-ak-)</SelectItem>
                      <SelectItem value="wif-make">
                        Workload identity: make the token here
                      </SelectItem>
                      <SelectItem value="wif">Workload identity: paste a token</SelectItem>
                      <SelectItem value="management">Management key (cg-mk-)</SelectItem>
                      <SelectItem value="admin">Admin key</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              </div>
              {keyKind === 'wif-make' ? (
                <>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field label="Cloud">
                      <Select
                        value={wifCloud}
                        onValueChange={(v) => {
                          setWifCloud(v as WifCloud);
                          setWifSubject('');
                        }}
                      >
                        <SelectTrigger aria-label="Cloud">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="aws">AWS</SelectItem>
                          <SelectItem value="gcp">Google Cloud</SelectItem>
                          <SelectItem value="azure">Azure</SelectItem>
                        </SelectContent>
                      </Select>
                    </Field>
                    <Field
                      label={SIGN_IN_AS[wifCloud].label}
                      htmlFor="new-wif-subject"
                      hint={SIGN_IN_AS[wifCloud].hint}
                    >
                      <Input
                        id="new-wif-subject"
                        className="mono"
                        spellCheck={false}
                        placeholder={SIGN_IN_AS[wifCloud].placeholder}
                        value={wifSubject}
                        onChange={(e) => setWifSubject(e.target.value)}
                      />
                    </Field>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Field
                      label="Audience"
                      htmlFor="new-wif-audience"
                      hint="From TokenShield › Settings › Workload Identity. Not a secret."
                    >
                      <Input
                        id="new-wif-audience"
                        className="mono"
                        spellCheck={false}
                        placeholder="tokenshield:org:ts_…"
                        value={wifAudience}
                        onChange={(e) => setWifAudience(e.target.value)}
                      />
                    </Field>
                    {wifCloud === 'aws' && (
                      <Field
                        label="Region"
                        htmlFor="new-wif-region"
                        hint="The region the token is signed for. Your issuer must allow it."
                      >
                        <Input
                          id="new-wif-region"
                          className="mono"
                          spellCheck={false}
                          placeholder="us-east-1"
                          value={wifRegion}
                          onChange={(e) => setWifRegion(e.target.value)}
                        />
                      </Field>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      size="sm"
                      disabled={
                        busy ||
                        keyAliasInput.trim().length === 0 ||
                        wifAudience.trim().length === 0 ||
                        (wifCloud !== 'aws' && wifSubject.trim().length === 0)
                      }
                      onClick={() => void makeToken()}
                    >
                      {busy ? <Spinner /> : <KeyRound />}
                      {busy ? 'Signing in…' : 'Make token'}
                    </Button>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      The engine signs in with the {CLOUD_NAME[wifCloud]} login on this machine, and
                      makes a new token whenever the last one is about to expire. Gone when it
                      restarts.
                    </p>
                  </div>
                </>
              ) : (
                <>
                  <Field
                    label={keyKind === 'wif' ? 'Token' : 'Secret'}
                    htmlFor="new-key-secret"
                    hint={
                      keyKind === 'wif'
                        ? 'Sent as it is until it expires — then calls answer 401. For a token that ' +
                          'renews itself, pick "make the token here" instead.'
                        : undefined
                    }
                  >
                    <Input
                      id="new-key-secret"
                      className="mono"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={SECRET_PLACEHOLDER[keyKind]}
                      value={keySecret}
                      onChange={(e) => setKeySecret(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void submitKey();
                      }}
                    />
                  </Field>
                  <div className="flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      size="sm"
                      disabled={
                        busy || keySecret.trim().length === 0 || keyAliasInput.trim().length === 0
                      }
                      onClick={() => void submitKey()}
                    >
                      {keyKind === 'wif' ? 'Add token' : 'Add key'}
                    </Button>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Held in the engine&rsquo;s memory only — never written to .env.local, never
                      sent back to this page, gone when it restarts.
                    </p>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="space-y-4">
            <KeyGroup title="API keys" empty="No API keys yet.">
              {apiKeys.map((k) => (
                <TargetRow
                  key={k.alias}
                  active={k.alias === activeKeyAlias}
                  onSelect={() => onKey(k.alias)}
                  name={k.alias}
                  detail={k.masked}
                  source={k.source}
                  onRemove={() => void remove('key', k.alias)}
                />
              ))}
            </KeyGroup>

            {wifKeys.length > 0 && (
              <KeyGroup title="Workload identity">
                {wifKeys.map((k) => (
                  <TargetRow
                    key={k.alias}
                    active={k.alias === activeKeyAlias}
                    onSelect={() => onKey(k.alias)}
                    name={k.alias}
                    detail={
                      [
                        k.wif?.audience !== null && k.wif?.audience !== undefined
                          ? `aud ${k.wif.audience}`
                          : null,
                        k.wif?.subject !== null && k.wif?.subject !== undefined
                          ? `sub ${k.wif.subject}`
                          : null,
                      ]
                        .filter((x) => x !== null)
                        .join(' · ') || k.masked
                    }
                    chips={<Chip tone="info">{wifProviderLabel(k.wif?.provider)}</Chip>}
                    source={k.source}
                    onRemove={() => void remove('key', k.alias)}
                  />
                ))}
              </KeyGroup>
            )}

            {otherKeys.length > 0 && (
              <KeyGroup title="Management and admin keys">
                {otherKeys.map((k) => (
                  <TargetRow
                    key={k.alias}
                    name={k.alias}
                    detail={k.masked}
                    chips={<Chip tone="alt">{k.kind}</Chip>}
                    source={k.source}
                    onRemove={() => void remove('key', k.alias)}
                  />
                ))}
              </KeyGroup>
            )}
          </div>

          {made !== null && (
            <Notice
              tone="ok"
              compact
              className="mt-2"
              title={`Token made and selected: ${made.alias}`}
            >
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="mono block truncate">{made.masked}</span>
                  Copy it for TokenShield&rsquo;s &ldquo;Test a token&rdquo;. This copy works for
                  about 15 minutes on AWS, an hour on Google Cloud and Azure; the lab makes its own
                  new ones.
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    void navigator.clipboard
                      .writeText(made.token)
                      .then(() => setCopied(true))
                      .catch(() => setCopied(false));
                  }}
                >
                  {copied ? <Check className="text-ok-foreground" /> : <Copy />}
                  {copied ? 'Copied' : 'Copy token'}
                </Button>
                <IconButton label="Dismiss" side="left" onClick={() => setMade(null)}>
                  <X />
                </IconButton>
              </div>
            </Notice>
          )}
          <ErrorNotice error={keyError} compact className="mt-2" />
          {keyNotice !== null && (
            <Notice tone="warn" compact className="mt-2">
              {keyNotice}
            </Notice>
          )}
        </section>
      </div>

      <p className="mt-5 border-t border-border pt-3 text-xs text-muted-foreground">
        Preflight runs six checks against the selected target. No provider call, costs nothing.
      </p>
      <ErrorNotice error={runError} title="Preflight failed" className="mt-3" />
    </Card>
  );
}

function ListHeader({
  title,
  open,
  addLabel,
  onToggle,
}: {
  title: string;
  open: boolean;
  addLabel: string;
  onToggle: () => void;
}) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h3 className="text-2xs font-medium uppercase tracking-wider text-muted-foreground">
        {title}
      </h3>
      <Button
        type="button"
        variant="ghost"
        size="xs"
        onClick={onToggle}
        aria-expanded={open}
        className="h-7 gap-1 px-2 text-xs font-normal text-muted-foreground"
      >
        {open ? <X /> : <Plus />}
        {open ? 'Cancel' : addLabel}
      </Button>
    </div>
  );
}

function KeyGroup({
  title,
  empty,
  children,
}: {
  title: string;
  empty?: string;
  children: ReactNode[];
}) {
  return (
    <div>
      <div className="mb-1.5 text-xs text-muted-foreground">{title}</div>
      {children.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
          {empty}
        </p>
      ) : (
        <ul className="space-y-1.5">{children}</ul>
      )}
    </div>
  );
}

/**
 * One gateway or credential. A row that can be selected shows a radio-style
 * mark; one that cannot (a management key signs nothing on /v1) shows none, so
 * "can't pick it" does not look like "not picked".
 */
function TargetRow({
  active = false,
  onSelect,
  name,
  detail,
  chips,
  source,
  onRemove,
}: {
  active?: boolean;
  onSelect?: () => void;
  name: string;
  detail: string;
  chips?: ReactNode;
  source: 'file' | 'session';
  onRemove: () => void;
}) {
  const body = (
    <span className="min-w-0 flex-1">
      <span className="block truncate text-sm text-foreground">{name}</span>
      <span className="mono block truncate text-2xs text-muted-foreground" title={detail}>
        {detail}
      </span>
    </span>
  );
  return (
    <li
      className={cn(
        'flex items-center gap-2 rounded-md border px-3 py-2 transition-colors',
        active ? 'border-primary/50 bg-primary/10' : 'border-border bg-background/40',
        onSelect !== undefined && !active && 'hover:border-ring/40',
      )}
    >
      {onSelect !== undefined ? (
        // A bare click region filling the row, not a control with chrome —
        // Button's height and padding would break the row. The global
        // *:focus-visible rule gives it a ring.
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={active}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded text-left"
        >
          {active ? (
            <CircleCheck aria-hidden className="size-4 shrink-0 text-info-foreground" />
          ) : (
            <span aria-hidden className="size-4 shrink-0 rounded-full border border-input" />
          )}
          {body}
        </button>
      ) : (
        <span className="flex min-w-0 flex-1 items-center gap-2.5 pl-[26px]">{body}</span>
      )}
      {chips}
      {source === 'session' ? (
        <>
          <Chip
            tone="warn"
            title="Entered in the console. Lives in the engine's memory and is gone when it restarts."
          >
            session
          </Chip>
          <IconButton label={`Remove ${name}`} side="left" onClick={onRemove}>
            <Trash />
          </IconButton>
        </>
      ) : (
        <Chip title="Declared in .env.local. Survives a restart; remove it there.">.env.local</Chip>
      )}
    </li>
  );
}
