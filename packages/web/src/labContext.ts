import { createContext, useContext } from 'react';

import { gatewayInfo, modelHintFor } from '@tokenshield/client';
import type { GatewayInfo, GatewayKind } from '@tokenshield/client';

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

/**
 * The gateway kinds (fetched once, `[]` on an engine that has none) and the
 * gateway the target bar has selected. Pages and components read which gateway
 * they are talking to from here, so a kind is never threaded through props.
 */
export interface GatewayContextValue {
  kinds: GatewayKind[];
  activeProfileId: string;
}

export const GatewayContext = createContext<GatewayContextValue>({
  kinds: [],
  activeProfileId: '',
});

export function useGatewayKinds(): GatewayKind[] {
  return useContext(GatewayContext).kinds;
}

/** Which gateway a profile is. A profile with no kind is TokenShield. */
export function useGateway(profileId: string): GatewayInfo {
  const profile = useProfile(profileId);
  return gatewayInfo(profile, useContext(GatewayContext).kinds);
}

/** The gateway selected in the target bar. */
export function useActiveGateway(): GatewayInfo {
  return useGateway(useContext(GatewayContext).activeProfileId);
}

/**
 * How the selected gateway names models, for a model picker's hint. Undefined
 * for TokenShield, so its pickers look exactly as before.
 */
export function useModelHint(): string | undefined {
  return modelHintFor(useActiveGateway()) ?? undefined;
}
