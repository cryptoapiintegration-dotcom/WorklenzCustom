import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { webhooksApiService } from '@/api/webhooks/webhooks.api.service';
import { projectsApiService } from '@/api/projects/projects.api.service';
import WebhooksSettings from './WebhooksSettings';

const mocks = vi.hoisted(() => ({
  t: (_key: string, options?: { defaultValue?: string; [k: string]: unknown }) => {
    let text = options?.defaultValue ?? _key;
    if (options) {
      for (const [k, v] of Object.entries(options)) {
        if (k !== 'defaultValue') {
          text = text.replace(`{{${k}}}`, String(v));
        }
      }
    }
    return text;
  },
  isOwnerOrAdmin: vi.fn(() => true),
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: mocks.t }) }));
vi.mock('@/hooks/useAuth', () => ({
  useAuthService: () => ({ isOwnerOrAdmin: mocks.isOwnerOrAdmin }),
}));
vi.mock('@/hooks/useDoumentTItle', () => ({
  useDocumentTitle: vi.fn(),
}));
vi.mock('@/api/webhooks/webhooks.api.service', () => ({
  webhooksApiService: {
    listEvents: vi.fn(),
    list: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    rotateSecret: vi.fn(),
    ping: vi.fn(),
    listDeliveries: vi.fn(),
    listTokens: vi.fn(),
    listTokenAccounts: vi.fn(),
    createToken: vi.fn(),
    rotateToken: vi.fn(),
    revokeToken: vi.fn(),
  },
}));
vi.mock('@/api/projects/projects.api.service', () => ({
  projectsApiService: {
    getProjects: vi.fn(),
  },
}));

const sampleEvents = [
  { event: 'task.created', category: 'task', description: 'Task created' },
  { event: 'task.updated', category: 'task', description: 'Task updated' },
  { event: 'webhook.ping', category: 'system', description: 'Webhook test ping' },
];

const sampleWebhooks = [
  {
    id: 'wh-1',
    team_id: 'team-1',
    organization_id: 'org-1',
    project_id: null,
    project_name: null,
    name: 'Emplair Global',
    url: 'https://emplair.example.com/hook',
    events: ['task.created', 'task.updated'],
    is_active: true,
    created_by: 'user-1',
    created_at: '2026-12-14T10:00:00.000Z',
    updated_at: '2026-12-14T10:00:00.000Z',
  },
  {
    id: 'wh-2',
    team_id: 'team-1',
    organization_id: 'org-1',
    project_id: 'proj-1',
    project_name: 'Alpha Project',
    name: 'Alpha Sync',
    url: 'https://alpha.example.com/hook',
    events: ['task.created'],
    is_active: false,
    created_by: 'user-1',
    created_at: '2026-12-14T10:00:00.000Z',
    updated_at: '2026-12-14T10:00:00.000Z',
  },
];

const sampleTokens = [
  {
    id: 'tok-1',
    team_id: 'team-1',
    organization_id: 'org-1',
    user_id: 'user-1',
    name: 'Emplair Prod',
    token_prefix: 'wlz_st_abc123',
    scopes: ['read', 'write'] as ('read' | 'write')[],
    last_used_at: null,
    expires_at: null,
    revoked_at: null,
    created_at: '2026-12-14T10:00:00.000Z',
    updated_at: '2026-12-14T10:00:00.000Z',
  },
];

describe('WebhooksSettings', () => {
  vi.setConfig({ testTimeout: 30000 });
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.isOwnerOrAdmin.mockReturnValue(true);
    vi.mocked(webhooksApiService.listEvents).mockResolvedValue({
      done: true,
      body: sampleEvents as never,
    });
    vi.mocked(webhooksApiService.list).mockResolvedValue({
      done: true,
      body: sampleWebhooks as never,
    });
    vi.mocked(projectsApiService.getProjects).mockResolvedValue({
      done: true,
      body: { data: [{ id: 'proj-1', name: 'Alpha Project' }] } as never,
    });
    vi.mocked(webhooksApiService.listTokens).mockResolvedValue({
      done: true,
      body: sampleTokens as never,
    });
    vi.mocked(webhooksApiService.listTokenAccounts).mockResolvedValue({
      done: true,
      body: [{ id: 'user-bot', name: 'Build Bot', email: 'bot@example.com' }],
    });
  });

  it('denies access for non-admin users without calling API', () => {
    mocks.isOwnerOrAdmin.mockReturnValue(false);
    render(<WebhooksSettings />);

    expect(screen.getByText('Administrator access required')).toBeInTheDocument();
    expect(webhooksApiService.list).not.toHaveBeenCalled();
  });

  it('renders webhook subscriptions with workspace and project scopes and requests 1-based projects', async () => {
    render(<WebhooksSettings />);

    expect(await screen.findByText('Emplair Global')).toBeInTheDocument();
    expect(screen.getByText('https://emplair.example.com/hook')).toBeInTheDocument();
    expect(screen.getByText('Alpha Sync')).toBeInTheDocument();
    expect(screen.getAllByText('All projects').length).toBeGreaterThan(0);
    expect(screen.getByText('Alpha Project')).toBeInTheDocument();
    expect(projectsApiService.getProjects).toHaveBeenCalledWith(1, 100, 'name', 'asc', null);
  });

  it('creates a webhook and reveals one-time signing secret', async () => {
    vi.mocked(webhooksApiService.create).mockResolvedValue({
      done: true,
      body: {
        ...sampleWebhooks[0],
        id: 'wh-3',
        name: 'New Hook',
        secret: 'whsec_one_time_secret_value',
      },
    });

    render(<WebhooksSettings />);
    await screen.findByText('Emplair Global');

    fireEvent.click(screen.getByRole('button', { name: /Add webhook/i }));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'New Hook' } });
    fireEvent.change(screen.getByLabelText('Endpoint URL'), {
      target: { value: 'https://hooks.example.com/receive' },
    });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create webhook' }));
    });

    await waitFor(() => {
      expect(webhooksApiService.create).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'New Hook',
          url: 'https://hooks.example.com/receive',
          project_id: null,
        })
      );
    });

    expect(await screen.findByDisplayValue('whsec_one_time_secret_value')).toBeInTheDocument();
  });

  it('sends test ping and opens delivery history drawer', async () => {
    vi.mocked(webhooksApiService.ping).mockResolvedValue({
      done: true,
      body: {
        id: 'del-1',
        webhook_id: 'wh-1',
        event_id: 'ev-1',
        event_type: 'webhook.ping',
        payload: { event_type: 'webhook.ping' },
        status: 'delivered',
        attempts: 1,
        next_attempt_at: '2026-12-14T10:00:00.000Z',
        response_status: 200,
        response_body_excerpt: 'ok',
        error_message: null,
        delivered_at: '2026-12-14T10:00:01.000Z',
        created_at: '2026-12-14T10:00:00.000Z',
        updated_at: '2026-12-14T10:00:01.000Z',
      },
    });
    vi.mocked(webhooksApiService.listDeliveries).mockResolvedValue({
      done: true,
      body: {
        total: 1,
        data: [
          {
            id: 'del-1',
            webhook_id: 'wh-1',
            event_id: 'ev-1',
            event_type: 'webhook.ping',
            payload: { event_type: 'webhook.ping' },
            status: 'delivered',
            attempts: 1,
            next_attempt_at: '2026-12-14T10:00:00.000Z',
            response_status: 200,
            response_body_excerpt: 'ok',
            error_message: null,
            delivered_at: '2026-12-14T10:00:01.000Z',
            created_at: '2026-12-14T10:00:00.000Z',
            updated_at: '2026-12-14T10:00:01.000Z',
          },
        ],
      },
    });

    render(<WebhooksSettings />);
    await screen.findByText('Emplair Global');

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Test ping Emplair Global' }));
    });
    expect(webhooksApiService.ping).toHaveBeenCalledWith('wh-1');

    fireEvent.click(screen.getByRole('button', { name: 'View deliveries for Emplair Global' }));
    expect(await screen.findByText('Deliveries: Emplair Global')).toBeInTheDocument();
    expect(await screen.findByText('webhook.ping')).toBeInTheDocument();
    expect(screen.getByText('delivered')).toBeInTheDocument();
    expect(webhooksApiService.listDeliveries).toHaveBeenCalledWith('wh-1', 1, 10);
  });

  it('uses 1-based pagination in deliveries drawer and resets to page 1 after ping', async () => {
    const makeDelivery = (id: string, eventType: string) => ({
      id,
      webhook_id: 'wh-1',
      event_id: `ev-${id}`,
      event_type: eventType,
      payload: { event_type: eventType },
      status: 'delivered' as const,
      attempts: 1,
      next_attempt_at: '2026-12-14T10:00:00.000Z',
      response_status: 200,
      response_body_excerpt: 'ok',
      error_message: null,
      delivered_at: '2026-12-14T10:00:01.000Z',
      created_at: '2026-12-14T10:00:00.000Z',
      updated_at: '2026-12-14T10:00:01.000Z',
    });

    vi.mocked(webhooksApiService.listDeliveries)
      .mockResolvedValueOnce({
        done: true,
        body: { total: 15, data: [makeDelivery('del-1', 'task.comment_created')] },
      })
      .mockResolvedValueOnce({
        done: true,
        body: { total: 15, data: [makeDelivery('del-2', 'task.comment_updated')] },
      })
      .mockResolvedValueOnce({
        done: true,
        body: { total: 16, data: [makeDelivery('del-3', 'webhook.ping')] },
      });
    vi.mocked(webhooksApiService.ping).mockResolvedValue({
      done: true,
      body: makeDelivery('del-3', 'webhook.ping'),
    });

    render(<WebhooksSettings />);
    await screen.findByText('Emplair Global');

    fireEvent.click(screen.getByRole('button', { name: 'View deliveries for Emplair Global' }));
    expect(await screen.findByText('task.comment_created')).toBeInTheDocument();
    expect(webhooksApiService.listDeliveries).toHaveBeenLastCalledWith('wh-1', 1, 10);

    fireEvent.click(screen.getByTitle('2'));
    expect(await screen.findByText('task.comment_updated')).toBeInTheDocument();
    expect(webhooksApiService.listDeliveries).toHaveBeenLastCalledWith('wh-1', 2, 10);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Test ping Emplair Global' }));
    });
    expect(await screen.findByText('webhook.ping')).toBeInTheDocument();
    expect(webhooksApiService.listDeliveries).toHaveBeenLastCalledWith('wh-1', 1, 10);
  });

  it('creates a service API token on the Service API Tokens tab', async () => {
    vi.mocked(webhooksApiService.createToken).mockResolvedValue({
      done: true,
      body: {
        ...sampleTokens[0],
        id: 'tok-2',
        name: 'CI Token',
        token: 'wlz_st_plain_secret_token',
      },
    });

    render(<WebhooksSettings />);
    await screen.findByText('Emplair Global');

    fireEvent.click(screen.getByRole('tab', { name: /Service API Tokens/i }));
    expect(await screen.findByText('Emplair Prod')).toBeInTheDocument();
    expect(screen.getByText('wlz_st_abc123…')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Generate token/i }));
    fireEvent.change(screen.getByLabelText('Token name'), { target: { value: 'CI Token' } });

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
    });

    await waitFor(() => {
      expect(webhooksApiService.createToken).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'CI Token',
          scopes: ['read', 'write'] as ('read' | 'write')[],
        })
      );
    });

    expect(await screen.findByDisplayValue('wlz_st_plain_secret_token')).toBeInTheDocument();
  });

  it('rotates and revokes a service API token', async () => {
    vi.mocked(webhooksApiService.rotateToken).mockResolvedValue({
      done: true,
      body: {
        ...sampleTokens[0],
        id: 'tok-1',
        token: 'wlz_st_rotated_secret_token',
      },
    });
    vi.mocked(webhooksApiService.revokeToken).mockResolvedValue({
      done: true,
      body: { id: 'tok-1' },
    });

    render(<WebhooksSettings />);
    await screen.findByText('Emplair Global');

    fireEvent.click(screen.getByRole('tab', { name: /Service API Tokens/i }));
    expect(await screen.findByText('Emplair Prod')).toBeInTheDocument();

    // Rotate token
    fireEvent.click(screen.getByRole('button', { name: /Rotate/i }));
    const confirmRotateBtns = await screen.findAllByRole('button', { name: /Rotate/i });
    await act(async () => {
      fireEvent.click(confirmRotateBtns[confirmRotateBtns.length - 1]);
    });
    expect(webhooksApiService.rotateToken).toHaveBeenCalledWith('tok-1');
    expect(await screen.findByDisplayValue('wlz_st_rotated_secret_token')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // Revoke token
    fireEvent.click(screen.getByRole('button', { name: 'Revoke' }));
    const confirmRevokeBtns = await screen.findAllByRole('button', { name: 'Revoke' });
    await act(async () => {
      fireEvent.click(confirmRevokeBtns[confirmRevokeBtns.length - 1]);
    });
    expect(webhooksApiService.revokeToken).toHaveBeenCalledWith('tok-1');
  });

  it('edits, toggles, rotates secret, and deletes a webhook', async () => {
    vi.mocked(webhooksApiService.update).mockResolvedValue({
      done: true,
      body: { ...sampleWebhooks[0], name: 'Emplair Updated', is_active: false },
    });
    vi.mocked(webhooksApiService.rotateSecret).mockResolvedValue({
      done: true,
      body: { ...sampleWebhooks[0], secret: 'whsec_rotated_value' },
    });
    vi.mocked(webhooksApiService.remove).mockResolvedValue({
      done: true,
      body: { id: 'wh-1' },
    });

    render(<WebhooksSettings />);
    await screen.findByText('Emplair Global');

    // Toggle active
    await act(async () => {
      fireEvent.click(screen.getByRole('switch', { name: 'Toggle Emplair Global active state' }));
    });
    expect(webhooksApiService.update).toHaveBeenCalledWith('wh-1', { is_active: false });

    // Edit webhook
    fireEvent.click(screen.getByRole('button', { name: 'Edit Emplair Global' }));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Emplair Updated' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    });
    await waitFor(() => {
      expect(webhooksApiService.update).toHaveBeenCalledWith(
        'wh-1',
        expect.objectContaining({ name: 'Emplair Updated' })
      );
    });

    // Rotate secret
    fireEvent.click(screen.getByRole('button', { name: 'Rotate secret for Emplair Global' }));
    const rotateConfirm = await screen.findByRole('button', { name: 'Rotate' });
    await act(async () => {
      fireEvent.click(rotateConfirm);
    });
    expect(webhooksApiService.rotateSecret).toHaveBeenCalledWith('wh-1');
    expect(await screen.findByDisplayValue('whsec_rotated_value')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // Delete webhook
    fireEvent.click(screen.getByRole('button', { name: 'Delete Emplair Global' }));
    const deleteConfirm = await screen.findByRole('button', { name: 'Delete' });
    await act(async () => {
      fireEvent.click(deleteConfirm);
    });
    expect(webhooksApiService.remove).toHaveBeenCalledWith('wh-1');
  });

  it('filters webhooks by scope and distinguishes 404/501 vs load errors', async () => {
    vi.mocked(webhooksApiService.listTokens)
      .mockRejectedValueOnce({ response: { status: 404 } })
      .mockRejectedValueOnce({ response: { status: 500, data: { message: 'Tokens DB down' } } });

    render(<WebhooksSettings />);
    await screen.findByText('Emplair Global');

    // Scope filter to Alpha Project
    const scopeSelect = screen.getByRole('combobox', { name: 'Filter webhooks by scope' });
    fireEvent.mouseDown(scopeSelect);
    const alphaOptions = await screen.findAllByText('Alpha Project');
    fireEvent.click(alphaOptions[alphaOptions.length - 1]);
    await waitFor(() => {
      expect(webhooksApiService.list).toHaveBeenCalledWith('proj-1');
    });

    // Tokens 404 -> unavailable warning
    fireEvent.click(screen.getByRole('tab', { name: /Service API Tokens/i }));
    expect(
      await screen.findByText('Service token API is not enabled on this backend')
    ).toBeInTheDocument();

    // Refresh -> 500 -> error alert with retry
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Refresh/i }));
    });
    expect(await screen.findByText('Failed to load service tokens')).toBeInTheDocument();
  });

  it('shows Expired status for expired tokens and disables Add webhook on webhooks error', async () => {
    vi.mocked(webhooksApiService.listTokens).mockResolvedValue({
      done: true,
      body: [
        {
          ...sampleTokens[0],
          id: 'tok-exp',
          name: 'Expired Token',
          expires_at: '2020-01-01T00:00:00.000Z',
        },
      ] as never,
    });
    vi.mocked(webhooksApiService.list).mockResolvedValue({
      done: false,
      message: 'Failed',
    } as never);

    render(<WebhooksSettings />);
    expect(await screen.findByText('Failed to load webhooks')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add webhook/i })).toBeDisabled();

    fireEvent.click(screen.getByRole('tab', { name: /Service API Tokens/i }));
    expect(await screen.findByText('Expired Token')).toBeInTheDocument();
    expect(screen.getByText('Expired')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Rotate/i })).not.toBeInTheDocument();
  });

  it('clears previous deliveries when switching webhooks and shows error alert on load failure', async () => {
    vi.mocked(webhooksApiService.listDeliveries)
      .mockResolvedValueOnce({
        done: true,
        body: {
          total: 1,
          data: [
            {
              id: 'del-old',
              webhook_id: 'wh-1',
              event_id: 'ev-old',
              event_type: 'task.attachment_created',
              payload: {},
              status: 'delivered',
              attempts: 1,
              next_attempt_at: '2026-12-14T10:00:00.000Z',
              response_status: 200,
              response_body_excerpt: 'ok',
              error_message: null,
              delivered_at: '2026-12-14T10:00:01.000Z',
              created_at: '2026-12-14T10:00:00.000Z',
              updated_at: '2026-12-14T10:00:01.000Z',
            },
          ],
        },
      })
      .mockResolvedValueOnce({
        done: false,
        message: 'Server error',
      } as never);

    render(<WebhooksSettings />);
    await screen.findByText('Emplair Global');

    fireEvent.click(screen.getByRole('button', { name: 'View deliveries for Emplair Global' }));
    expect(await screen.findByText('Deliveries: Emplair Global')).toBeInTheDocument();
    expect(await screen.findByText('task.attachment_created')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'View deliveries for Alpha Sync' }));
    expect(await screen.findByText('Deliveries: Alpha Sync')).toBeInTheDocument();
    expect(await screen.findByText('Failed to load delivery history')).toBeInTheDocument();
  });

  const openTokenDialog = async () => {
    render(<WebhooksSettings />);
    fireEvent.click(screen.getByRole('tab', { name: /Service API Tokens/i }));
    await screen.findByText('Emplair Prod');
    fireEvent.click(screen.getByRole('button', { name: /Generate token/i }));
    fireEvent.change(await screen.findByLabelText('Token name'), { target: { value: 'Agent' } });
  };

  it('issues a token for the caller by default, without user_id', async () => {
    vi.mocked(webhooksApiService.createToken).mockResolvedValue({
      done: true,
      body: { ...sampleTokens[0], token: 'wlz_st_own' } as never,
    });
    await openTokenDialog();
    expect(screen.getByText('Yourself')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Generate$/i }));

    await waitFor(() => expect(webhooksApiService.createToken).toHaveBeenCalled());
    expect(vi.mocked(webhooksApiService.createToken).mock.calls[0][0]).not.toHaveProperty(
      'user_id'
    );
  });

  it('issues a token for the Member chosen in the Account selector', async () => {
    vi.mocked(webhooksApiService.createToken).mockResolvedValue({
      done: true,
      body: { ...sampleTokens[0], token: 'wlz_st_member' } as never,
    });
    await openTokenDialog();

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Account' }));
    fireEvent.click(await screen.findByText('Build Bot (bot@example.com)'));
    fireEvent.click(screen.getByRole('button', { name: /^Generate$/i }));

    await waitFor(() =>
      expect(webhooksApiService.createToken).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'Agent', user_id: 'user-bot' })
      )
    );
  });

  it('keeps issuing for yourself available when the member list fails to load', async () => {
    vi.mocked(webhooksApiService.listTokenAccounts).mockRejectedValue(new Error('down'));
    await openTokenDialog();

    expect(
      await screen.findByText('Could not load members. You can still issue a token for yourself.')
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Generate$/i })).toBeEnabled();
  });

  it('shows account and issuer and disables rotation the server would refuse', async () => {
    vi.mocked(webhooksApiService.listTokens).mockResolvedValue({
      done: true,
      body: [
        {
          ...sampleTokens[0],
          user_name: 'Olga Owner',
          issued_by_name: 'Adam Admin',
          can_rotate: false,
        },
      ] as never,
    });
    render(<WebhooksSettings />);
    fireEvent.click(screen.getByRole('tab', { name: /Service API Tokens/i }));

    expect(await screen.findByText('Olga Owner')).toBeInTheDocument();
    expect(screen.getByText('Adam Admin')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Rotate/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Revoke' })).toBeEnabled();
  });
});
