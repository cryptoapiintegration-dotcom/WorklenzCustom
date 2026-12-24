import { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';

import { SuspenseFallback } from '@/components/suspense-fallback/suspense-fallback';
import { usePublicConfig } from '@/hooks/usePublicConfig';

/**
 * Invitation signup links carry the invited team and member (`?team=…&user=…`); they must keep
 * working even when public signup is disabled (the server still verifies the invitation token).
 */
export const isInvitationSignupSearch = (search: string): boolean => {
  const params = new URLSearchParams(search);
  return !!params.get('team') && !!params.get('user');
};

interface SignupRouteGuardProps {
  children: ReactNode;
}

/** Redirects /auth/signup to login when the operator disabled public signup. */
export const SignupRouteGuard = ({ children }: SignupRouteGuardProps) => {
  const { config, isLoaded } = usePublicConfig();
  const { search } = useLocation();

  if (isInvitationSignupSearch(search)) return <>{children}</>;
  if (!isLoaded) return <SuspenseFallback />;
  if (config.disable_public_signup) return <Navigate to="/auth/login" replace />;
  return <>{children}</>;
};

export default SignupRouteGuard;
