import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import Navbar from './navbar';

const mocks = vi.hoisted(() => ({
  simplifiedUi: false,
  responsive: { isMobile: false, isTablet: true, isDesktop: true },
}));

const stub = vi.hoisted(() => () => ({ default: () => null }));

vi.mock('./workday/WorkdayControl', () => ({
  default: () => <button data-testid="workday-control">Run</button>,
}));
vi.mock('./timers/TimerButton', () => ({ default: () => <span data-testid="task-timer" /> }));
vi.mock('./NavbarLogo', stub);
vi.mock('./mobile-menu/MobileMenuButton', stub);
vi.mock('./user-profile/ProfileButton', stub);
vi.mock('./switch-team/SwitchTeamButton', stub);
vi.mock('./upgrade-plan/UpgradePlanButton', stub);
vi.mock('./quick-actions/QuickActionButton', stub);
vi.mock('./global-search/GlobalSearchButton', stub);
vi.mock('./trial-badge/TrialDaysBadge', () => ({ TrialDaysBadge: () => null }));
vi.mock('../../components/common/invite-team-members/InviteTeamMembers', stub);
vi.mock(
  '../../components/navbar/notifications/notifications-drawer/notification/notification-button',
  stub
);
vi.mock(
  '../../components/navbar/notifications/notifications-drawer/notification/notfication-drawer',
  stub
);
vi.mock('@/components/client-portal/AddClientDrawer', stub);
vi.mock('@/components/upgrade/UpgradePromptModal', stub);
vi.mock('@/components/whats-new/WhatsNewTag', stub);
vi.mock('@/components/whats-new/WhatsNewModal', stub);
vi.mock('@/components/whats-new/WhatsNewReleaseViewerModal', stub);
vi.mock('@/components/connection-status/ConnectionStatusIndicator', () => ({
  ConnectionStatusIndicator: () => null,
}));

vi.mock('@/hooks/useResponsive', () => ({ useResponsive: () => mocks.responsive }));
vi.mock('@/hooks/useSimplifiedUi', () => ({ useIsSimplifiedUi: () => mocks.simplifiedUi }));
vi.mock('@/hooks/useAuth', () => {
  const service = {
    getCurrentSession: () => ({ team_id: 'team-1' }),
    isOwnerOrAdmin: () => false,
    setCurrentSession: () => {},
  };
  return { useAuthService: () => service };
});
vi.mock('@/hooks/useOrganizationPermission', () => {
  const permissions: string[] = [];
  return { useOrganizationPermissions: () => ({ permissions }) };
});
vi.mock('@/hooks/useMixpanelTracking', () => {
  const setIdentity = () => {};
  return { useMixpanelTracking: () => ({ setIdentity }) };
});
vi.mock('@/hooks/useAppDispatch', () => {
  const dispatch = () => {};
  return { useAppDispatch: () => dispatch };
});
vi.mock('@/hooks/useAppSelector', () => ({ useAppSelector: () => undefined }));
vi.mock('@/api/auth/auth.api.service', () => ({
  authApiService: { verify: () => new Promise(() => {}) },
}));
vi.mock('@/features/whats-new/whatsNewSlice', () => ({ fetchCurrentRelease: () => ({}) }));
vi.mock('@/features/admin-center/admin-center.slice', () => ({
  toggleUpgradeModal: () => ({}),
  fetchOrganizationDetails: () => ({}),
  clearOrganization: () => ({}),
}));
vi.mock('@/features/teams/teamSlice', () => ({ fetchTeams: () => ({}) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const breakpoints = {
  desktop: { isMobile: false, isTablet: true, isDesktop: true },
  tablet: { isMobile: false, isTablet: true, isDesktop: false },
  mobile: { isMobile: true, isTablet: false, isDesktop: false },
  // Both the mobile and the tablet media queries match at exactly this width.
  '576px': { isMobile: true, isTablet: true, isDesktop: false },
};

const renderNavbar = () =>
  render(
    <MemoryRouter initialEntries={['/worklenz/projects']}>
      <Navbar />
    </MemoryRouter>
  );

describe.each([
  ['standard', false],
  ['simplified', true],
])('Navbar workday control in the %s UI', (_mode, simplifiedUi) => {
  beforeEach(() => {
    mocks.simplifiedUi = simplifiedUi;
    localStorage.clear();
  });

  it.each(Object.entries(breakpoints))('is shown once on %s', (_name, responsive) => {
    mocks.responsive = responsive;
    renderNavbar();

    expect(screen.getAllByTestId('workday-control')).toHaveLength(1);
  });

  it('stays apart from the per-task timer, which only the standard UI has', () => {
    mocks.responsive = breakpoints.desktop;
    renderNavbar();

    expect(screen.getByTestId('workday-control')).toBeInTheDocument();
    expect(screen.queryAllByTestId('task-timer')).toHaveLength(simplifiedUi ? 0 : 1);
  });
});

describe('Navbar attendance entry', () => {
  beforeEach(() => {
    mocks.simplifiedUi = false;
    mocks.responsive = breakpoints.desktop;
    localStorage.clear();
  });

  it('is listed even when the saved pinned routes predate it', () => {
    localStorage.setItem('navRoutesPinned', JSON.stringify(['home', 'projects']));
    renderNavbar();

    expect(screen.getByRole('link', { name: 'attendance' })).toHaveAttribute(
      'href',
      '/worklenz/attendance'
    );
  });
});
