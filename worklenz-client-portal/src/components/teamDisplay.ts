import type { ClientOrganization } from '@/types';
import { decodeHtmlEntities } from '@/utils/html-entities';

/**
 * What the client calls this portal: its Portal Title, or the common portal name when the operator has
 * not set one. The Worklenz team name is an internal label and is never shown to a client.
 */
export const teamDisplayName = (team: ClientOrganization, defaultName: string): string =>
  decodeHtmlEntities(team.portalTitle?.trim() || defaultName);

/** The client company the person acts for in this portal, shown above its name. */
export const teamSecondaryLabel = (team: ClientOrganization, defaultName: string): string | null => {
  const clientName = decodeHtmlEntities(team.clientName);
  return clientName && clientName !== teamDisplayName(team, defaultName) ? clientName : null;
};
