import { RotateCw } from 'lucide-react';

import { Button } from './ui';

/**
 * Under a model picker: why the list is empty, and a way to load it again.
 *
 * The list is fetched once per gateway and credential. Fetched while the
 * gateway was down, it used to stay empty until the page was refreshed.
 */
export function ModelListNote({
  empty,
  error,
  loading,
  onRetry,
}: {
  empty: boolean;
  error: string | null;
  loading: boolean;
  onRetry: () => void;
}) {
  if (!empty && error === null) return null;
  return (
    <span className="mt-1 flex items-start gap-2 text-xs text-warn-foreground">
      <span className="min-w-0 flex-1">
        {loading
          ? 'Loading models…'
          : (error ?? 'The gateway listed no models for this credential.')}
      </span>
      <Button
        type="button"
        variant="link"
        size="xs"
        className="h-auto shrink-0 p-0 text-xs"
        disabled={loading}
        onClick={onRetry}
      >
        <RotateCw aria-hidden />
        Retry
      </Button>
    </span>
  );
}
