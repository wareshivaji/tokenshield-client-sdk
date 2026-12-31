import { TOKENSHIELD_KIND } from '@tokenshield/client';

import { Chip } from './ui';

/**
 * A gateway's type, as a small tag beside its name: the target bar, Connect,
 * the compare grid. TokenShield is neutral; any other gateway gets the
 * alternate tone so a mixed list reads at a glance.
 *
 * `label` is the kind's name from the engine's catalogue. Pass `kind?.label`:
 * it is undefined on an engine that describes no kinds, and then nothing is
 * drawn, so nothing changes there.
 */
export function GatewayKindBadge({
  kindId,
  label,
  className,
}: {
  kindId: string | undefined;
  label: string | undefined;
  className?: string;
}) {
  if (label === undefined) return null;
  return (
    <Chip
      tone={kindId === TOKENSHIELD_KIND ? 'neutral' : 'alt'}
      title={`Gateway type: ${label}`}
      className={className}
    >
      {label}
    </Chip>
  );
}
