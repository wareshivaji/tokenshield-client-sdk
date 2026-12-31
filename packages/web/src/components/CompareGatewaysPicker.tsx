import { Plus, Trash } from 'lucide-react';
import { useEffect, useId } from 'react';

import {
  canUse,
  compareRowIssue,
  gatewayInfo,
  MAX_COMPARE_ROWS,
  modelHintFor,
  notAvailableFor,
  wireScheme,
} from '@tokenshield/client';
import type { AuthScheme, CompareRow } from '@tokenshield/client';

import { isCallKey, wifProviderLabel } from '../api';
import type { LabKey, LabTargetProfile } from '../api';
import { useModelCatalogue } from '../hooks/useModelCatalogue';
import { useGatewayKinds } from '../labContext';
import { ModelListNote } from './ModelListNote';
import {
  Button,
  IconButton,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from './ui';

/**
 * The rows of a gateway comparison: each one a gateway, a credential and a
 * model. Gateways name models differently, so the model is per row, typed or
 * picked from what that gateway lists, with the gateway's naming hint under it.
 */
export function CompareGatewaysPicker({
  rows,
  onChange,
  profiles,
  keys,
  scheme,
}: {
  rows: CompareRow[];
  onChange: (rows: CompareRow[]) => void;
  profiles: LabTargetProfile[];
  keys: LabKey[];
  /** The target bar's Bearer / x-api-key switch, used for TokenShield rows. */
  scheme: AuthScheme;
}) {
  const update = (i: number, row: CompareRow): void =>
    onChange(rows.map((r, j) => (j === i ? row : r)));

  function addRow(): void {
    const unused = profiles.find((p) => !rows.some((r) => r.profileId === p.id));
    onChange([...rows, { profileId: unused?.id ?? '', keyAlias: null, model: '' }]);
  }

  return (
    <div>
      <div className="overflow-hidden rounded-md border border-border">
        <Table className="table-fixed text-xs">
          <TableHeader className="bg-muted/40">
            <TableRow>
              <TableHead className="w-[31%]">Gateway</TableHead>
              <TableHead className="w-[31%]">Credential</TableHead>
              <TableHead className="w-[31%]">Model</TableHead>
              <TableHead className="w-[7%]" aria-label="Remove" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row, i) => (
              <CompareRowEditor
                key={i}
                index={i}
                row={row}
                onChange={(next) => update(i, next)}
                onRemove={rows.length > 1 ? () => onChange(rows.filter((_, j) => j !== i)) : null}
                profiles={profiles}
                keys={keys}
                scheme={scheme}
              />
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={addRow}
          disabled={rows.length >= MAX_COMPARE_ROWS}
        >
          <Plus />
          Add gateway
        </Button>
        <span className="text-xs text-muted-foreground">
          {rows.length >= MAX_COMPARE_ROWS
            ? `${MAX_COMPARE_ROWS} of ${MAX_COMPARE_ROWS}, the most one run compares.`
            : `${rows.length} of ${MAX_COMPARE_ROWS}. Each gateway runs the same suite on its own model.`}
        </span>
      </div>
    </div>
  );
}

function CompareRowEditor({
  index,
  row,
  onChange,
  onRemove,
  profiles,
  keys,
  scheme,
}: {
  /** From 0; rows are named from 1 for screen readers. */
  index: number;
  row: CompareRow;
  onChange: (row: CompareRow) => void;
  onRemove: (() => void) | null;
  profiles: LabTargetProfile[];
  keys: LabKey[];
  scheme: AuthScheme;
}) {
  const kinds = useGatewayKinds();
  const listId = useId();
  const profile = profiles.find((p) => p.id === row.profileId);
  const info = gatewayInfo(profile, kinds);
  const callKeys = keys.filter(isCallKey);
  const wifAllowed = canUse(info, 'wif');
  const hint = modelHintFor(info);
  const issue = compareRowIssue(row, { profiles, keys, kinds });

  // What this gateway lists for this credential (a free GET of its model list),
  // for picking. Typing a model it does not list is still allowed.
  const catalogue = useModelCatalogue({
    profileId: row.profileId,
    keyAlias: profile !== undefined ? row.keyAlias : null,
    scheme: wireScheme(info, scheme),
  });
  const { defaultModel } = catalogue;
  useEffect(() => {
    if (row.model === '' && defaultModel !== '') onChange({ ...row, model: defaultModel });
    // Only when a list arrives for a row with no model yet.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultModel]);

  return (
    <TableRow className="hover:bg-transparent">
      <TableCell className="align-top">
        <Select
          value={row.profileId === '' ? undefined : row.profileId}
          onValueChange={(id) => onChange({ ...row, profileId: id, model: '' })}
        >
          <SelectTrigger aria-label={`Gateway, row ${index + 1}`} className="w-full text-xs">
            <SelectValue placeholder="Pick a gateway" />
          </SelectTrigger>
          <SelectContent>
            {profiles.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.label} · {gatewayInfo(p, kinds).label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell className="align-top">
        <Select
          value={row.keyAlias ?? undefined}
          onValueChange={(alias) => onChange({ ...row, keyAlias: alias })}
        >
          <SelectTrigger aria-label={`Credential, row ${index + 1}`} className="w-full text-xs">
            <SelectValue placeholder="Pick a credential" />
          </SelectTrigger>
          <SelectContent>
            {callKeys.map((k) => {
              const blocked = k.kind === 'wif' && !wifAllowed;
              return (
                <SelectItem key={k.alias} value={k.alias} disabled={blocked}>
                  {k.alias}
                  {k.kind === 'wif' && ` · ${wifProviderLabel(k.wif?.provider)}`}
                  {blocked && ` — ${notAvailableFor(info)}`}
                </SelectItem>
              );
            })}
          </SelectContent>
        </Select>
      </TableCell>
      <TableCell className="align-top">
        <Input
          aria-label={`Model, row ${index + 1}`}
          className="mono h-9 text-xs"
          spellCheck={false}
          list={listId}
          placeholder={catalogue.loading ? 'Loading models…' : 'Type or pick a model'}
          value={row.model}
          onChange={(e) => onChange({ ...row, model: e.target.value })}
        />
        <datalist id={listId}>
          {catalogue.models.map((m) => (
            <option key={m.id} value={m.id} />
          ))}
        </datalist>
        {profile !== undefined && row.keyAlias !== null && (
          <ModelListNote
            empty={catalogue.models.length === 0}
            error={
              catalogue.error !== null
                ? 'This gateway listed no models for this credential. You can still type one.'
                : null
            }
            loading={catalogue.loading}
            onRetry={catalogue.reload}
          />
        )}
        {hint !== null && (
          <span className="mt-1 block leading-relaxed text-muted-foreground">{hint}</span>
        )}
        {issue !== null && (
          <span className="mt-1 block leading-relaxed text-warn-foreground">{issue}</span>
        )}
      </TableCell>
      <TableCell className="align-top">
        {onRemove !== null && (
          <IconButton label={`Remove row ${index + 1}`} side="left" onClick={onRemove}>
            <Trash />
          </IconButton>
        )}
      </TableCell>
    </TableRow>
  );
}
