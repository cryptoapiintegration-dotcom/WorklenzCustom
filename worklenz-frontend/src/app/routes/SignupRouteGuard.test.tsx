import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const getConfig = vi.hoisted(() => vi.fn());
vi.mock('@/api/public-config/public-config.api.service', () => ({
  publicConfigApiService: { getConfig },
}));

import { resetPublicConfigForTests } from '@/hooks/usePublicConfig';
import { SignupRouteGuard } from './SignupRouteGuard';

const renderAt = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="/auth/signup"
          element={
            <SignupRouteGuard>
              <div>signup form</div>
            </SignupRouteGuard>
          }
        />
        <Route path="/auth/login" element={<div>login page</div>} />
      </Routes>
    </MemoryRouter>
  );

describe('SignupRouteGuard', () => {
  beforeEach(() => {
    getConfig.mockReset();
    resetPublicConfigForTests();
  });

  it('shows the signup form when public signup is enabled', async () => {
    getConfig.mockResolvedValue({ disable_public_signup: false, disable_team_creation: false });
    renderAt('/auth/signup');
    expect(await screen.findByText('signup form')).toBeInTheDocument();
  });

  it('redirects to login when public signup is disabled', async () => {
    getConfig.mockResolvedValue({ disable_public_signup: true, disable_team_creation: false });
    renderAt('/auth/signup');
    expect(await screen.findByText('login page')).toBeInTheDocument();
    expect(screen.queryByText('signup form')).not.toBeInTheDocument();
  });

  it('keeps invitation signup links working when public signup is disabled', async () => {
    getConfig.mockResolvedValue({ disable_public_signup: true, disable_team_creation: false });
    renderAt('/auth/signup?team=t1&user=m1&email=a%40b.c');
    expect(await screen.findByText('signup form')).toBeInTheDocument();
  });

  it('redirects when only one invitation parameter is present', async () => {
    getConfig.mockResolvedValue({ disable_public_signup: true, disable_team_creation: false });
    renderAt('/auth/signup?team=t1');
    await waitFor(() => expect(screen.getByText('login page')).toBeInTheDocument());
  });

  it('shows the signup form when the config request fails', async () => {
    getConfig.mockRejectedValue(new Error('network'));
    renderAt('/auth/signup');
    expect(await screen.findByText('signup form')).toBeInTheDocument();
  });
});
