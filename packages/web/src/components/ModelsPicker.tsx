import { useMemo } from 'react';

import type { ModelInfo } from '@tokenshield/client';

import { chatModelsByProvider, OTHER_PROVIDER } from '../lib/modelProvider';

import { Button, ToggleGroup, ToggleGroupItem } from './ui';

/** The engine refuses a run on more models than this. */
export const MAX_MODELS = 8;

/** Pick several models at once, grouped by the provider that serves them. */
export function ModelsPicker({
  models,
  picked,
  onChange,
}: {
  models: readonly ModelInfo[];
  picked: string[];
  onChange: (models: string[]) => void;
}) {
  const groups = useMemo(() => chatModelsByProvider(models), [models]);
  const full = picked.length >= MAX_MODELS;

  function pickOnePerProvider(): void {
    onChange(
      groups
        .filter((g) => g.provider !== OTHER_PROVIDER)
        .flatMap((g) => g.models.slice(0, 1))
        .slice(0, MAX_MODELS),
    );
  }

  return (
    <div className="rounded-md border border-border">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
        <span className="mr-auto text-xs text-muted-foreground">
          {picked.length === 0
            ? `Pick up to ${MAX_MODELS} models`
            : `${picked.length} of ${MAX_MODELS} picked`}
        </span>
        <Button type="button" variant="outline" size="sm" onClick={pickOnePerProvider}>
          One per provider
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={() => onChange([])}
          disabled={picked.length === 0}
        >
          Clear
        </Button>
      </div>
      <div className="max-h-72 space-y-3 overflow-y-auto p-3">
        {groups.map((group) => (
          <div
            key={group.provider}
            className="grid items-start gap-x-3 gap-y-1 sm:grid-cols-[7.5rem_minmax(0,1fr)]"
          >
            <span className="pt-1.5 text-xs text-muted-foreground">{group.provider}</span>
            <ToggleGroup
              type="multiple"
              value={picked.filter((id) => group.models.includes(id))}
              onValueChange={(ids) =>
                onChange([...picked.filter((id) => !group.models.includes(id)), ...ids])
              }
              aria-label={`Models: ${group.provider}`}
            >
              {group.models.map((id) => (
                <ToggleGroupItem
                  key={id}
                  value={id}
                  disabled={full && !picked.includes(id)}
                  className="disabled:opacity-50"
                >
                  {id}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
        ))}
        {groups.length === 0 && (
          <p className="text-xs text-muted-foreground">No chat models for this credential.</p>
        )}
      </div>
      <p className="border-t border-border px-3 py-2 text-xs leading-relaxed text-muted-foreground">
        Grouped by model name: the gateway&rsquo;s model list does not say which provider serves
        each one.
      </p>
    </div>
  );
}
