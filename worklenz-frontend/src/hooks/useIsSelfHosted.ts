import { getUserSession } from '@/utils/session-helper';
import { isSelfHostedSession } from '@/utils/subscription-utils';

/**
 * True when the current session belongs to a self-hosted deployment (no SaaS trial/upgrade UI).
 * Reads the stored session directly, so it also works outside a Router context.
 */
export const useIsSelfHosted = (): boolean => isSelfHostedSession(getUserSession());
