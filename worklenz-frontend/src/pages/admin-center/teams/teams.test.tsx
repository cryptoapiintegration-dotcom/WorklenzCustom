import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getConfig = vi.hoisted(() => vi.fn());
vi.mock('@/api/public-config/public-config.api.service', () => ({
  publicConfigApiService: { getConfig },
}));
vi.mock('@/api/admin-center/admin-center.api.service', () => ({
  adminCenterApiService: {
    getOrganizationTeams: vi.fn().mockResolvedValue({ done: true, body: { total: 0, data: [], current_team_data: null } }),
  },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/hooks/useAppSelector', () => ({ useAppSelector: () => 'light' }));
vi.mock('@/hooks/useMixpanelTracking', () => ({ useMixpanelTracking: () => ({ trackMixpanelEvent: vi.fn() }) }));
vi.mock('@/components/common/WorklenzPageHeader', () => ({
  default: ({ extra }: { extra: React.ReactNode }) => <div>{extra}</div>,
}));
vi.mock('@/components/admin-center/teams/teams-table/teams-table', () => ({ default: () => <div /> }));
vi.mock('@/components/admin-center/teams/add-team-drawer/add-team-drawer', () => ({
  default: () => <div data-testid="add-team-drawer" />,
}));

import { resetPublicConfigForTests } from '@/hooks/usePublicConfig';
import Teams from './teams';

describe('Admin center Teams page create-team CTA', () => {
  beforeEach(() => {
    getConfig.mockReset();
    resetPublicConfigForTests();
  });

  it('shows the add-team button and drawer when team creation is enabled', async () => {
    getConfig.mockResolvedValue({ disable_public_signup: false, disable_team_creation: false });
    render(<Teams />);
    await waitFor(() => expect(getConfig).toHaveBeenCalled());
    expect(screen.getByRole('button', { name: 'addTeam' })).toBeInTheDocument();
    expect(screen.getByTestId('add-team-drawer')).toBeInTheDocument();
  });

  it('hides the add-team button and drawer when team creation is disabled', async () => {
    getConfig.mockResolvedValue({ disable_public_signup: false, disable_team_creation: true });
    render(<Teams />);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'addTeam' })).not.toBeInTheDocument());
    expect(screen.queryByTestId('add-team-drawer')).not.toBeInTheDocument();
  });
});
