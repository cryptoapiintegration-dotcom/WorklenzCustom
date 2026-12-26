import React from 'react';
import { Navigate } from 'react-router-dom';
import { useIsSelfHosted } from '@/hooks/useIsSelfHosted';

interface SelfHostedRouteGuardProps {
  children: React.ReactNode;
  /** Where to send self-hosted users away from a SaaS-only route (billing, license-expired...). */
  redirectTo: string;
}

/** Route guard for SaaS-only pages: self-hosted sessions are redirected, cloud sessions pass through. */
export const SelfHostedRouteGuard = ({ children, redirectTo }: SelfHostedRouteGuardProps) => {
  const isSelfHosted = useIsSelfHosted();

  if (isSelfHosted) {
    return <Navigate to={redirectTo} replace />;
  }

  return <>{children}</>;
};
