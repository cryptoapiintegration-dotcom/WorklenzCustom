import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ILocalSession } from '@/types/auth/local-session.types';

const { sessionRef } = vi.hoisted(() => ({
  sessionRef: { current: null as unknown as ILocalSession },
}));

vi.mock('@/utils/session-helper', async importOriginal => ({
  ...(await importOriginal<typeof import('@/utils/session-helper')>()),
  getUserSession: () => sessionRef.current,
}));

vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ getCurrentSession: () => sessionRef.current }),
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@/hooks/useAppSelector', () => ({
  useAppSelector: (selector: (state: unknown) => unknown) =>
    selector({
      adminCenterReducer: { isUpgradeModalOpen: true, billingInfo: null },
      themeReducer: { mode: 'light' },
    }),
}));
vi.mock('@/hooks/useAppDispatch', () => ({ useAppDispatch: () => vi.fn() }));
vi.mock('@/hooks/useRegionCheck', () => ({
  useRegionCheck: () => ({ isLkrUser: false, regionCheckComplete: true }),
}));
vi.mock('@/features/admin-center/admin-center.slice', () => ({
  toggleUpgradeModal: () => ({ type: 'adminCenter/toggleUpgradeModal' }),
}));
vi.mock('@/components/admin-center/billing/drawers/upgrade-plans-per-user/UpgradePlansSwitch', () => ({
  default: () => <div data-testid="pricing-plans" />,
}));
vi.mock('@/components/admin-center/billing/drawers/upgrade-plans-lkr/upgrade-plans-lkr', () => ({
  default: () => <div data-testid="pricing-plans-lkr" />,
}));

import { SelfHostedRouteGuard } from './SelfHostedRouteGuard';
import { withSelfHostedHidden } from './withSelfHostedHidden';
import GlobalUpgradeModal from '@/components/upgrade/GlobalUpgradeModal';
import UpgradePlanButton from '@/features/navbar/upgradePlan/UpgradePlanButton';

const trialSession = (overrides: Partial<ILocalSession>) =>
  ({
    subscription_type: 'TRIAL',
    valid_till_date: new Date(Date.now() + 9999 * 86_400_000).toISOString(),
    ...overrides,
  }) as ILocalSession;

describe('withSelfHostedHidden', () => {
  const Probe = withSelfHostedHidden(() => <div data-testid="probe" />);

  beforeEach(() => {
    sessionRef.current = trialSession({});
  });

  it('renders the wrapped component for cloud sessions', () => {
    sessionRef.current = trialSession({ deployment_mode: 'cloud' });
    render(<Probe />);
    expect(screen.getByTestId('probe')).toBeInTheDocument();
  });

  it('renders the wrapped component when deployment mode is missing', () => {
    render(<Probe />);
    expect(screen.getByTestId('probe')).toBeInTheDocument();
  });

  it('renders nothing for self-hosted sessions', () => {
    sessionRef.current = trialSession({ deployment_mode: 'self_hosted' });
    render(<Probe />);
    expect(screen.queryByTestId('probe')).not.toBeInTheDocument();
  });
});

describe('GlobalUpgradeModal guard', () => {
  it('shows the pricing modal in cloud mode', () => {
    sessionRef.current = trialSession({ deployment_mode: 'cloud' });
    render(<GlobalUpgradeModal />);
    expect(screen.getByTestId('pricing-plans')).toBeInTheDocument();
  });

  it.each(['TRIAL', 'FREE', 'SELF_HOSTED'])('is inert in self-hosted mode (%s license)', subscription_type => {
    sessionRef.current = trialSession({ deployment_mode: 'self_hosted', subscription_type });
    render(<GlobalUpgradeModal />);
    expect(screen.queryByTestId('pricing-plans')).not.toBeInTheDocument();
  });
});

describe('UpgradePlanButton guard', () => {
  const renderButton = () =>
    render(
      <MemoryRouter>
        <UpgradePlanButton />
      </MemoryRouter>
    );

  it('shows the upgrade button in cloud mode', () => {
    sessionRef.current = trialSession({ deployment_mode: 'cloud' });
    renderButton();
    expect(screen.getByRole('button', { name: 'upgradePlan' })).toBeInTheDocument();
  });

  it('renders nothing in self-hosted mode', () => {
    sessionRef.current = trialSession({ deployment_mode: 'self_hosted' });
    renderButton();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});

describe('billing route guard (SelfHostedRouteGuard)', () => {
  const renderRoutes = () =>
    render(
      <MemoryRouter initialEntries={['/worklenz/admin-center/billing']}>
        <Routes>
          <Route
            path="/worklenz/admin-center/billing"
            element={
              <SelfHostedRouteGuard redirectTo="/worklenz/admin-center/overview">
                <div data-testid="billing-page" />
              </SelfHostedRouteGuard>
            }
          />
          <Route path="/worklenz/admin-center/overview" element={<div data-testid="overview-page" />} />
        </Routes>
      </MemoryRouter>
    );

  it('cloud: keeps the billing page', () => {
    sessionRef.current = trialSession({ deployment_mode: 'cloud' });
    renderRoutes();
    expect(screen.getByTestId('billing-page')).toBeInTheDocument();
  });

  it.each(['TRIAL', 'FREE', 'SELF_HOSTED'])('self-hosted (%s): redirects to the overview', subscription_type => {
    sessionRef.current = trialSession({ deployment_mode: 'self_hosted', subscription_type });
    renderRoutes();
    expect(screen.queryByTestId('billing-page')).not.toBeInTheDocument();
    expect(screen.getByTestId('overview-page')).toBeInTheDocument();
  });
});
