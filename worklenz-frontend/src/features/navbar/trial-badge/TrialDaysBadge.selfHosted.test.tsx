import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ILocalSession } from '@/types/auth/local-session.types';

const { sessionRef } = vi.hoisted(() => ({
  sessionRef: { current: null as unknown as ILocalSession },
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => sessionRef.current }),
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: { days?: number }) => (options?.days ? `${key}:${options.days}` : key),
  }),
}));

import { TrialDaysBadge } from './TrialDaysBadge';
import { TrialExpirationAlert } from '@/components/TrialExpirationAlert/TrialExpirationAlert';

const daysFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString();
const session = (overrides: Partial<ILocalSession>) => overrides as ILocalSession;
const renderInRouter = (node: React.ReactElement) => render(<MemoryRouter>{node}</MemoryRouter>);

describe('TrialDaysBadge', () => {
  beforeEach(() => localStorage.clear());

  it('cloud: shows the trial badge for a TRIAL license', () => {
    sessionRef.current = session({
      subscription_type: 'TRIAL',
      deployment_mode: 'cloud',
      valid_till_date: daysFromNow(10),
    });
    renderInRouter(<TrialDaysBadge />);
    expect(screen.getByRole('button')).toHaveTextContent('trial-badge-days');
  });

  it('self-hosted: hides the badge even with a 9999-day TRIAL license', () => {
    sessionRef.current = session({
      subscription_type: 'TRIAL',
      deployment_mode: 'self_hosted',
      valid_till_date: daysFromNow(9999),
    });
    renderInRouter(<TrialDaysBadge />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('TrialExpirationAlert', () => {
  beforeEach(() => localStorage.clear());

  it('cloud: warns when a trial is about to expire', () => {
    sessionRef.current = session({
      subscription_type: 'TRIAL',
      deployment_mode: 'cloud',
      valid_till_date: daysFromNow(2),
    });
    renderInRouter(<TrialExpirationAlert />);
    expect(screen.getByText('license-expired-upgrade')).toBeInTheDocument();
  });

  it('self-hosted: shows no alert for an expiring or expired TRIAL license', () => {
    for (const days of [2, -3]) {
      sessionRef.current = session({
        subscription_type: 'TRIAL',
        deployment_mode: 'self_hosted',
        valid_till_date: daysFromNow(days),
      });
      const { unmount } = renderInRouter(<TrialExpirationAlert />);
      expect(screen.queryByText('license-expired-upgrade')).not.toBeInTheDocument();
      unmount();
    }
  });
});
