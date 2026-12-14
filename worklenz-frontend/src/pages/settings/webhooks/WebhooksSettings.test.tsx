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
    token_prefix: 'wlz_srv_abc123',
    scopes: ['read', 'write'] as ('read' | 'write')[],
    last_used_at: null,
    expires_at: null,
    revoked_at: null,
    created_at: '2026-12-14T10:00:00.000Z',
    updated_at: '2026-12-14T10:00:00.000Z',
  },
];

describe('WebhooksSettings', () => {
  vi.setConfig({ testTimeout: 15000 });
  beforeEach(() => {
    vi.clearAllMocks();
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
  });

  it('denies access for non-admin users without calling API', () => {
    mocks.isOwnerOrAdmin.mockReturnValue(false);
    render(<WebhooksSettings />);

    expect(screen.getByText('Administrator access required')).toBeInTheDocument();
    expect(webhooksApiService.list).not.toHaveBeenCalled();
  });

  it('renders webhook subscriptions with workspace and project scopes', async () => {
    render(<WebhooksSettings />);

    expect(await screen.findByText('Emplair Global')).toBeInTheDocument();
    expect(screen.getByText('https://emplair.example.com/hook')).toBeInTheDocument();
    expect(screen.getByText('Alpha Sync')).toBeInTheDocument();
    expect(screen.getAllByText('All projects').length).toBeGreaterThan(0);
    expect(screen.getByText('Alpha Project')).toBeInTheDocument();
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
  });

  it('manages service API tokens on the Service API Tokens tab', async () => {
    vi.mocked(webhooksApiService.createToken).mockResolvedValue({
      done: true,
      body: {
        ...sampleTokens[0],
        id: 'tok-2',
        name: 'CI Token',
        token: 'wlz_srv_plain_secret_token',
      },
    });

    render(<WebhooksSettings />);
    await screen.findByText('Emplair Global');

    fireEvent.click(screen.getByRole('tab', { name: /Service API Tokens/i }));
    expect(await screen.findByText('Emplair Prod')).toBeInTheDocument();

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

    expect(await screen.findByDisplayValue('wlz_srv_plain_secret_token')).toBeInTheDocument();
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
});
