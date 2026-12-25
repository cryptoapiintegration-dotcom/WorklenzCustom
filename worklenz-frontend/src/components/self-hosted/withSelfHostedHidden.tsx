import React, { ComponentType } from 'react';
import { useIsSelfHosted } from '@/hooks/useIsSelfHosted';

/**
 * Wraps a SaaS-only surface (trial banner, upgrade modal, pricing UI) so it renders nothing in a
 * self-hosted deployment. The wrapped component is not mounted at all, so none of its effects or
 * network calls run either.
 */
export const withSelfHostedHidden = <P extends object>(Component: ComponentType<P>): React.FC<P> => {
  const SelfHostedHidden: React.FC<P> = props => {
    const isSelfHosted = useIsSelfHosted();
    if (isSelfHosted) return null;
    return <Component {...props} />;
  };
  SelfHostedHidden.displayName = `SelfHostedHidden(${Component.displayName || Component.name || 'Component'})`;
  return SelfHostedHidden;
};
