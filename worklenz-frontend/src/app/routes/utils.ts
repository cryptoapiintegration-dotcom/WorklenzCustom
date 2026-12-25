import { redirect } from 'react-router-dom';
import { store } from '../store';
import { verifyAuthentication } from '@/features/auth/authSlice';
import { isSelfHostedSession } from '@/utils/subscription-utils';

export const authLoader = async () => {
  const session = await store.dispatch(verifyAuthentication(true)).unwrap();

  if (!session.user) {
    return redirect('/auth/login');
  }

  if (session.user.is_expired && !isSelfHostedSession(session.user)) {
    return redirect('/worklenz/license-expired');
  }

  return session;
};
