import { createContext, useContext } from 'react';

import type { LabConfigResponse, LabTargetProfile } from './api';

/**
 * The lab configuration, for components deep in the tree.
 *
 * Only one reader needs it today: the exchange detail, which has to know
 * whether the gateway an exchange went to can have its usage record looked up.
 * That component is rendered from six places, and threading the config through
 * each of them would touch every page for one boolean.
 */
export const LabConfigContext = createContext<LabConfigResponse | null>(null);

export function useProfile(profileId: string): LabTargetProfile | undefined {
  const config = useContext(LabConfigContext);
  return config?.profiles.find((p) => p.id === profileId);
}
