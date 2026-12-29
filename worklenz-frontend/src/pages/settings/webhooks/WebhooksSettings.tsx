import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Grid } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import {
  Alert,
  Button,
  Checkbox,
  DatePicker,
  Drawer,
  Empty,
  Flex,
  Form,
  Input,
  Modal,
  Popconfirm,
  Result,
  Select,
  Skeleton,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
  message,
  theme,
} from '@/shared/antd-imports';
import {
  ApiOutlined,
  CopyOutlined,
  DeleteOutlined,
  EditOutlined,
  HistoryOutlined,
  KeyOutlined,
  PlusOutlined,
  ReloadOutlined,
  SendOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import { webhooksApiService } from '@/api/webhooks/webhooks.api.service';
import { projectsApiService } from '@/api/projects/projects.api.service';
import { useAuthService } from '@/hooks/useAuth';
import { useDocumentTitle } from '@/hooks/useDoumentTItle';
import {
  IWebhook,
  IWebhookDelivery,
  IWebhookEventDescriptor,
  IServiceToken,
  IServiceTokenAccount,
  ServiceTokenScope,
  WebhookDeliveryStatus,
  WebhookEventCategory,
} from '@/types/webhooks/webhooks.types';
import logger from '@/utils/errorLogger';
import './webhooks-settings.css';

interface IProjectOption {
  id: string;
  name: string;
}

interface IWebhookFormValues {
  name: string;
  url: string;
  project_id: string | null;
  events: string[];
  is_active: boolean;
}

interface ITokenFormValues {
  name: string;
  account: string;
  scopes: ServiceTokenScope[];
  expires_at?: { toISOString: () => string } | null;
}

const ALL_PROJECTS_VALUE = '__all__';
const OWN_ACCOUNT_VALUE = '__self__';

const DELIVERY_STATUS_COLOR: Record<WebhookDeliveryStatus, string> = {
  delivered: 'success',
  failed: 'error',
  pending: 'warning',
  processing: 'processing',
};

const formatDateTime = (iso: string | null | undefined, fallback: string): string => {
  if (!iso) return fallback;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
};

const validateEndpointUrl = (value: string): boolean => {
  try {
    const parsed = new URL(value.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const getApiErrorMessage = (error: unknown, fallback: string): string => {
  const msg = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message;
  return typeof msg === 'string' && msg.trim().length > 0 ? msg : fallback;
};

const getHttpStatus = (error: unknown): number | undefined =>
  (error as { response?: { status?: number } })?.response?.status;

const isTokenExpired = (expiresAt: string | null | undefined): boolean => {
  if (!expiresAt) return false;
  const ms = new Date(expiresAt).getTime();
  return !Number.isNaN(ms) && ms <= Date.now();
};

export const WebhooksSettings: React.FC = () => {
  const { t } = useTranslation('settings/webhooks');
  const { token } = theme.useToken();
  const screens = Grid.useBreakpoint();
  const isCompact = screens.lg === false;
  const authService = useAuthService();
  const isOwnerOrAdmin = authService.isOwnerOrAdmin();
  const [messageApi, contextHolder] = message.useMessage();

  useDocumentTitle(t('pageTitle', { defaultValue: 'Webhooks & Service Tokens' }));

  const [activeTab, setActiveTab] = useState<'webhooks' | 'tokens'>('webhooks');
  const [scopeFilter, setScopeFilter] = useState<string>('all');

  const [webhooks, setWebhooks] = useState<IWebhook[]>([]);
  const [eventsCatalog, setEventsCatalog] = useState<IWebhookEventDescriptor[]>([]);
  const [projects, setProjects] = useState<IProjectOption[]>([]);
  const [isLoadingWebhooks, setIsLoadingWebhooks] = useState(true);
  const [hasWebhooksError, setHasWebhooksError] = useState(false);

  const [tokens, setTokens] = useState<IServiceToken[]>([]);
  const [isLoadingTokens, setIsLoadingTokens] = useState(true);
  const [tokensUnavailable, setTokensUnavailable] = useState(false);
  const [hasTokensError, setHasTokensError] = useState(false);

  const [isWebhookDrawerOpen, setIsWebhookDrawerOpen] = useState(false);
  const [editingWebhook, setEditingWebhook] = useState<IWebhook | null>(null);
  const [isSavingWebhook, setIsSavingWebhook] = useState(false);
  const [webhookForm] = Form.useForm<IWebhookFormValues>();

  const [revealedSecret, setRevealedSecret] = useState<{
    title: string;
    subtitle: string;
    value: string;
  } | null>(null);

  const [pingingId, setPingingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const [deliveriesWebhook, setDeliveriesWebhook] = useState<IWebhook | null>(null);
  const [deliveries, setDeliveries] = useState<IWebhookDelivery[]>([]);
  const [deliveriesTotal, setDeliveriesTotal] = useState(0);
  const [deliveriesPage, setDeliveriesPage] = useState(1);
  const [isLoadingDeliveries, setIsLoadingDeliveries] = useState(false);
  const [hasDeliveriesError, setHasDeliveriesError] = useState(false);

  const [isTokenModalOpen, setIsTokenModalOpen] = useState(false);
  const [isSavingToken, setIsSavingToken] = useState(false);
  const [tokenForm] = Form.useForm<ITokenFormValues>();
  const [tokenAccounts, setTokenAccounts] = useState<IServiceTokenAccount[]>([]);
  const [isLoadingAccounts, setIsLoadingAccounts] = useState(false);
  const [hasAccountsError, setHasAccountsError] = useState(false);

  const latestWebhooksReq = useRef(0);
  const latestTokensReq = useRef(0);
  const latestDeliveriesReq = useRef(0);

  const loadWebhooksData = useCallback(
    async (projectFilter?: string) => {
      if (!isOwnerOrAdmin) return;
      const reqId = ++latestWebhooksReq.current;
      setIsLoadingWebhooks(true);
      setHasWebhooksError(false);

      try {
        const queryProjectId =
          projectFilter && projectFilter !== 'all' && projectFilter !== ALL_PROJECTS_VALUE
            ? projectFilter
            : undefined;
        const [webhooksRes, eventsRes] = await Promise.all([
          webhooksApiService.list(queryProjectId),
          webhooksApiService.listEvents(),
        ]);

        if (reqId !== latestWebhooksReq.current) return;

        if (webhooksRes.done && Array.isArray(webhooksRes.body)) {
          const list =
            projectFilter === ALL_PROJECTS_VALUE
              ? webhooksRes.body.filter(item => item.project_id === null)
              : webhooksRes.body;
          setWebhooks(list);
        } else {
          setHasWebhooksError(true);
        }

        if (eventsRes.done && Array.isArray(eventsRes.body)) {
          setEventsCatalog(eventsRes.body);
        } else {
          setHasWebhooksError(true);
        }
      } catch (error) {
        if (reqId !== latestWebhooksReq.current) return;
        logger.error('Failed to load webhooks', error);
        setHasWebhooksError(true);
      } finally {
        if (reqId === latestWebhooksReq.current) {
          setIsLoadingWebhooks(false);
        }
      }
    },
    [isOwnerOrAdmin]
  );

  const loadProjects = useCallback(async () => {
    if (!isOwnerOrAdmin) return;
    try {
      const response = await projectsApiService.getProjects(1, 100, 'name', 'asc', null);
      if (response.done && response.body?.data) {
        setProjects(
          response.body.data
            .filter((project): project is { id: string; name: string } =>
              Boolean(project.id && project.name)
            )
            .map(project => ({
              id: project.id,
              name: project.name,
            }))
        );
      }
    } catch (error) {
      logger.error('Failed to load projects for webhook scope selector', error);
    }
  }, [isOwnerOrAdmin]);

  const loadTokens = useCallback(async () => {
    if (!isOwnerOrAdmin) return;
    const reqId = ++latestTokensReq.current;
    setIsLoadingTokens(true);
    setTokensUnavailable(false);
    setHasTokensError(false);

    try {
      const response = await webhooksApiService.listTokens(true);
      if (reqId !== latestTokensReq.current) return;
      if (response.done && Array.isArray(response.body)) {
        setTokens(response.body);
      } else {
        setHasTokensError(true);
      }
    } catch (error) {
      if (reqId !== latestTokensReq.current) return;
      const status = getHttpStatus(error);
      if (status === 404 || status === 501) {
        setTokensUnavailable(true);
      } else {
        logger.error('Failed to load service tokens', error);
        setHasTokensError(true);
      }
    } finally {
      if (reqId === latestTokensReq.current) {
        setIsLoadingTokens(false);
      }
    }
  }, [isOwnerOrAdmin]);

  const loadTokenAccounts = async () => {
    setIsLoadingAccounts(true);
    setHasAccountsError(false);
    try {
      const response = await webhooksApiService.listTokenAccounts();
      if (response.done && Array.isArray(response.body)) {
        setTokenAccounts(response.body);
      } else {
        setHasAccountsError(true);
      }
    } catch (error) {
      logger.error('Failed to load accounts for service tokens', error);
      setHasAccountsError(true);
    } finally {
      setIsLoadingAccounts(false);
    }
  };

  const openTokenModal = () => {
    tokenForm.setFieldsValue({
      name: '',
      account: OWN_ACCOUNT_VALUE,
      scopes: ['read', 'write'],
      expires_at: null,
    });
    setTokenAccounts([]);
    setIsTokenModalOpen(true);
    void loadTokenAccounts();
  };

  useEffect(() => {
    void loadWebhooksData(scopeFilter);
  }, [loadWebhooksData, scopeFilter]);

  useEffect(() => {
    void loadProjects();
    void loadTokens();
  }, [loadProjects, loadTokens]);

  const eventsByCategory = useMemo(() => {
    const groups: Record<WebhookEventCategory, IWebhookEventDescriptor[]> = {
      task: [],
      project: [],
      team: [],
      system: [],
    };
    for (const item of eventsCatalog) {
      if (groups[item.category]) {
        groups[item.category].push(item);
      }
    }
    return groups;
  }, [eventsCatalog]);

  const handleCopyText = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      void messageApi.success(t('copiedToClipboard', { defaultValue: 'Copied to clipboard' }));
    } catch {
      void messageApi.error(t('copyFailed', { defaultValue: 'Failed to copy to clipboard' }));
    }
  };

  const openCreateDrawer = () => {
    setEditingWebhook(null);
    webhookForm.setFieldsValue({
      name: '',
      url: '',
      project_id: ALL_PROJECTS_VALUE,
      events: eventsCatalog.map(item => item.event),
      is_active: true,
    });
    setIsWebhookDrawerOpen(true);
  };

  const openEditDrawer = (record: IWebhook) => {
    setEditingWebhook(record);
    webhookForm.setFieldsValue({
      name: record.name,
      url: record.url,
      project_id: record.project_id ?? ALL_PROJECTS_VALUE,
      events: record.events,
      is_active: record.is_active,
    });
    setIsWebhookDrawerOpen(true);
  };

  const handleSaveWebhook = async (values: IWebhookFormValues) => {
    setIsSavingWebhook(true);
    const projectId =
      !values.project_id || values.project_id === ALL_PROJECTS_VALUE ? null : values.project_id;

    try {
      if (editingWebhook) {
        const response = await webhooksApiService.update(editingWebhook.id, {
          name: values.name.trim(),
          url: values.url.trim(),
          project_id: projectId,
          events: values.events,
          is_active: values.is_active,
        });
        if (!response.done) {
          void messageApi.error(
            response.message || t('saveError', { defaultValue: 'Failed to save webhook' })
          );
          return;
        }
        void messageApi.success(t('webhookUpdated', { defaultValue: 'Webhook updated' }));
        setIsWebhookDrawerOpen(false);
        await loadWebhooksData(scopeFilter);
      } else {
        const response = await webhooksApiService.create({
          name: values.name.trim(),
          url: values.url.trim(),
          project_id: projectId,
          events: values.events,
          is_active: values.is_active,
        });
        if (!response.done || !response.body) {
          void messageApi.error(
            response.message || t('saveError', { defaultValue: 'Failed to create webhook' })
          );
          return;
        }
        setIsWebhookDrawerOpen(false);
        setRevealedSecret({
          title: t('secretCreatedTitle', { defaultValue: 'Webhook signing secret' }),
          subtitle: t('secretOneTimeNotice', {
            defaultValue:
              'Copy and store this HMAC-SHA256 signing secret now. It will not be shown again.',
          }),
          value: response.body.secret,
        });
        await loadWebhooksData(scopeFilter);
      }
    } catch (error) {
      logger.error('Failed to save webhook', error);
      void messageApi.error(
        getApiErrorMessage(error, t('saveError', { defaultValue: 'Failed to save webhook' }))
      );
    } finally {
      setIsSavingWebhook(false);
    }
  };

  const handleToggleActive = async (record: IWebhook, checked: boolean) => {
    setTogglingId(record.id);
    try {
      const response = await webhooksApiService.update(record.id, { is_active: checked });
      if (response.done) {
        setWebhooks(prev =>
          prev.map(item => (item.id === record.id ? { ...item, is_active: checked } : item))
        );
        void messageApi.success(
          checked
            ? t('webhookEnabled', { defaultValue: 'Webhook enabled' })
            : t('webhookDisabled', { defaultValue: 'Webhook disabled' })
        );
      } else {
        void messageApi.error(
          response.message || t('updateError', { defaultValue: 'Failed to update webhook' })
        );
      }
    } catch (error) {
      logger.error('Failed to toggle webhook status', error);
      void messageApi.error(
        getApiErrorMessage(error, t('updateError', { defaultValue: 'Failed to update webhook' }))
      );
    } finally {
      setTogglingId(null);
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    try {
      const response = await webhooksApiService.remove(id);
      if (response.done) {
        void messageApi.success(t('webhookDeleted', { defaultValue: 'Webhook deleted' }));
        await loadWebhooksData(scopeFilter);
      } else {
        void messageApi.error(
          response.message || t('deleteError', { defaultValue: 'Failed to delete webhook' })
        );
      }
    } catch (error) {
      logger.error('Failed to delete webhook', error);
      void messageApi.error(
        getApiErrorMessage(error, t('deleteError', { defaultValue: 'Failed to delete webhook' }))
      );
    }
  };

  const handleRotateSecret = async (id: string) => {
    try {
      const response = await webhooksApiService.rotateSecret(id);
      if (response.done && response.body) {
        setRevealedSecret({
          title: t('secretRotatedTitle', { defaultValue: 'New webhook signing secret' }),
          subtitle: t('secretOneTimeNotice', {
            defaultValue:
              'Copy and store this HMAC-SHA256 signing secret now. It will not be shown again.',
          }),
          value: response.body.secret,
        });
      } else {
        void messageApi.error(
          response.message || t('rotateSecretError', { defaultValue: 'Failed to rotate secret' })
        );
      }
    } catch (error) {
      logger.error('Failed to rotate webhook secret', error);
      void messageApi.error(
        getApiErrorMessage(
          error,
          t('rotateSecretError', { defaultValue: 'Failed to rotate secret' })
        )
      );
    }
  };

  const loadDeliveriesPage = useCallback(async (webhook: IWebhook, page: number) => {
    const reqId = ++latestDeliveriesReq.current;
    setIsLoadingDeliveries(true);
    setHasDeliveriesError(false);
    try {
      const response = await webhooksApiService.listDeliveries(webhook.id, page, 10);
      if (reqId !== latestDeliveriesReq.current) return;
      if (response.done && response.body) {
        setDeliveries(response.body.data);
        setDeliveriesTotal(response.body.total);
      } else {
        setHasDeliveriesError(true);
      }
    } catch (error) {
      if (reqId !== latestDeliveriesReq.current) return;
      logger.error('Failed to load webhook deliveries', error);
      setHasDeliveriesError(true);
    } finally {
      if (reqId === latestDeliveriesReq.current) {
        setIsLoadingDeliveries(false);
      }
    }
  }, []);

  const openDeliveriesDrawer = (record: IWebhook) => {
    setDeliveriesWebhook(record);
    setDeliveries([]);
    setDeliveriesTotal(0);
    setDeliveriesPage(1);
    setHasDeliveriesError(false);
    void loadDeliveriesPage(record, 1);
  };

  const handleTestPing = async (record: IWebhook) => {
    setPingingId(record.id);
    try {
      const response = await webhooksApiService.ping(record.id);
      if (response.done && response.body) {
        if (response.body.status === 'delivered') {
          void messageApi.success(
            t('pingDelivered', {
              defaultValue: 'Test ping delivered (HTTP {{status}})',
              status: response.body.response_status ?? 200,
            })
          );
        } else {
          void messageApi.warning(
            t('pingFailedStatus', {
              defaultValue: 'Test ping failed: {{reason}}',
              reason:
                response.body.error_message ||
                `HTTP ${response.body.response_status ?? 'error'}`,
            })
          );
        }
        if (deliveriesWebhook?.id === record.id) {
          setDeliveriesPage(1);
          void loadDeliveriesPage(record, 1);
        }
      } else {
        void messageApi.error(
          response.message || t('pingError', { defaultValue: 'Failed to send test ping' })
        );
      }
    } catch (error) {
      logger.error('Failed to send webhook ping', error);
      void messageApi.error(
        getApiErrorMessage(error, t('pingError', { defaultValue: 'Failed to send test ping' }))
      );
    } finally {
      setPingingId(null);
    }
  };

  const handleCreateToken = async (values: ITokenFormValues) => {
    setIsSavingToken(true);
    try {
      const response = await webhooksApiService.createToken({
        name: values.name.trim(),
        scopes: values.scopes,
        expires_at: values.expires_at ? values.expires_at.toISOString() : null,
        ...(values.account !== OWN_ACCOUNT_VALUE && { user_id: values.account }),
      });
      if (response.done && response.body) {
        setIsTokenModalOpen(false);
        tokenForm.resetFields();
        setRevealedSecret({
          title: t('tokenCreatedTitle', { defaultValue: 'Service API token created' }),
          subtitle: t('tokenOneTimeNotice', {
            defaultValue:
              'Copy this Bearer token now. For security reasons it will not be displayed again.',
          }),
          value: response.body.token,
        });
        await loadTokens();
      } else {
        void messageApi.error(
          response.message || t('tokenCreateError', { defaultValue: 'Failed to create token' })
        );
      }
    } catch (error) {
      logger.error('Failed to create service token', error);
      void messageApi.error(
        getApiErrorMessage(
          error,
          t('tokenCreateError', { defaultValue: 'Failed to create token' })
        )
      );
    } finally {
      setIsSavingToken(false);
    }
  };

  const handleRotateToken = async (id: string) => {
    try {
      const response = await webhooksApiService.rotateToken(id);
      if (response.done && response.body) {
        setRevealedSecret({
          title: t('tokenRotatedTitle', { defaultValue: 'New service API token' }),
          subtitle: t('tokenOneTimeNotice', {
            defaultValue:
              'Copy this Bearer token now. For security reasons it will not be displayed again.',
          }),
          value: response.body.token,
        });
        await loadTokens();
      } else {
        void messageApi.error(
          response.message || t('tokenRotateError', { defaultValue: 'Failed to rotate token' })
        );
      }
    } catch (error) {
      logger.error('Failed to rotate service token', error);
      void messageApi.error(
        getApiErrorMessage(
          error,
          t('tokenRotateError', { defaultValue: 'Failed to rotate token' })
        )
      );
    }
  };

  const handleRevokeToken = async (id: string) => {
    try {
      const response = await webhooksApiService.revokeToken(id);
      if (response.done) {
        void messageApi.success(t('tokenRevoked', { defaultValue: 'Service token revoked' }));
        await loadTokens();
      } else {
        void messageApi.error(
          response.message || t('tokenRevokeError', { defaultValue: 'Failed to revoke token' })
        );
      }
    } catch (error) {
      logger.error('Failed to revoke service token', error);
      void messageApi.error(
        getApiErrorMessage(
          error,
          t('tokenRevokeError', { defaultValue: 'Failed to revoke token' })
        )
      );
    }
  };

  if (!isOwnerOrAdmin) {
    return (
      <div className="webhooks-settings-page">
        <Result
          status="403"
          title={t('accessDeniedTitle', { defaultValue: 'Administrator access required' })}
          subTitle={t('accessDeniedDescription', {
            defaultValue:
              'Only workspace owners and administrators can manage outgoing webhooks and service API tokens.',
          })}
        />
      </div>
    );
  }

  const renderWebhookActions = (record: IWebhook) => (
    <Space size={4} wrap>
      <Tooltip title={t('testPingTooltip', { defaultValue: 'Send test ping' })}>
        <Button
          icon={<SendOutlined />}
          loading={pingingId === record.id}
          onClick={() => void handleTestPing(record)}
          aria-label={t('testPingAria', {
            defaultValue: 'Test ping {{name}}',
            name: record.name,
          })}
        >
          {t('pingBtn', { defaultValue: 'Ping' })}
        </Button>
      </Tooltip>
      <Tooltip title={t('deliveriesTooltip', { defaultValue: 'Delivery history' })}>
        <Button
          icon={<HistoryOutlined />}
          onClick={() => openDeliveriesDrawer(record)}
          aria-label={t('deliveriesAria', {
            defaultValue: 'View deliveries for {{name}}',
            name: record.name,
          })}
        />
      </Tooltip>
      <Popconfirm
        title={t('rotateSecretConfirmTitle', { defaultValue: 'Rotate signing secret?' })}
        description={t('rotateSecretConfirmDesc', {
          defaultValue: 'The previous secret will stop working immediately.',
        })}
        okText={t('rotateBtn', { defaultValue: 'Rotate' })}
        onConfirm={() => void handleRotateSecret(record.id)}
      >
        <Tooltip title={t('rotateSecretTooltip', { defaultValue: 'Rotate signing secret' })}>
          <Button
            icon={<SyncOutlined />}
            aria-label={t('rotateSecretAria', {
              defaultValue: 'Rotate secret for {{name}}',
              name: record.name,
            })}
          />
        </Tooltip>
      </Popconfirm>
      <Tooltip title={t('editTooltip', { defaultValue: 'Edit subscription' })}>
        <Button
          icon={<EditOutlined />}
          onClick={() => openEditDrawer(record)}
          aria-label={t('editAria', {
            defaultValue: 'Edit {{name}}',
            name: record.name,
          })}
        />
      </Tooltip>
      <Popconfirm
        title={t('deleteConfirmTitle', { defaultValue: 'Delete webhook?' })}
        description={t('deleteConfirmDesc', {
          defaultValue: 'Pending deliveries for this subscription will be removed.',
        })}
        okText={t('deleteBtn', { defaultValue: 'Delete' })}
        okButtonProps={{ danger: true }}
        onConfirm={() => void handleDeleteWebhook(record.id)}
      >
        <Tooltip title={t('deleteTooltip', { defaultValue: 'Delete subscription' })}>
          <Button
            danger
            icon={<DeleteOutlined />}
            aria-label={t('deleteAria', {
              defaultValue: 'Delete {{name}}',
              name: record.name,
            })}
          />
        </Tooltip>
      </Popconfirm>
    </Space>
  );

  const webhookColumns: ColumnsType<IWebhook> = [
    {
      title: t('colEndpoint', { defaultValue: 'Subscription' }),
      key: 'name',
      render: (_, record) => (
        <Space direction="vertical" size={4} style={{ maxWidth: 340, width: '100%' }}>
          <Flex align="center" gap={8} wrap="wrap">
            <Typography.Text strong>{record.name}</Typography.Text>
            <Tag color={record.project_id ? 'blue' : 'default'}>
              {record.project_id
                ? record.project_name || t('scopedProject', { defaultValue: 'Project' })
                : t('allProjects', { defaultValue: 'All projects' })}
            </Tag>
          </Flex>
          <Typography.Text
            type="secondary"
            className="webhooks-url-ellipsis"
            ellipsis={{ tooltip: record.url }}
          >
            {record.url}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: t('colEvents', { defaultValue: 'Events' }),
      key: 'events',
      render: (_, record) => (
        <Flex gap={4} wrap="wrap" style={{ maxWidth: 260 }}>
          {record.events.slice(0, 2).map(ev => (
            <Tag key={ev}>{ev}</Tag>
          ))}
          {record.events.length > 2 && (
            <Tooltip title={record.events.slice(2).join(', ')}>
              <Tag>+{record.events.length - 2}</Tag>
            </Tooltip>
          )}
        </Flex>
      ),
    },
    {
      title: t('colStatus', { defaultValue: 'Active' }),
      key: 'is_active',
      width: 96,
      render: (_, record) => (
        <Switch
          checked={record.is_active}
          loading={togglingId === record.id}
          aria-label={t('toggleWebhookAria', {
            defaultValue: 'Toggle {{name}} active state',
            name: record.name,
          })}
          onChange={checked => void handleToggleActive(record, checked)}
        />
      ),
    },
    {
      title: t('colActions', { defaultValue: 'Actions' }),
      key: 'actions',
      width: 240,
      render: (_, record) => renderWebhookActions(record),
    },
  ];

  const tokenColumns: ColumnsType<IServiceToken> = [
    {
      title: t('colTokenName', { defaultValue: 'Name' }),
      dataIndex: 'name',
      key: 'name',
      render: (name: string) => <Typography.Text strong>{name}</Typography.Text>,
    },
    {
      title: t('colTokenAccount', { defaultValue: 'Account' }),
      dataIndex: 'user_name',
      key: 'user_name',
      render: (name?: string) => name || '—',
    },
    {
      title: t('colTokenIssuedBy', { defaultValue: 'Issued by' }),
      dataIndex: 'issued_by_name',
      key: 'issued_by_name',
      render: (name?: string | null) => name || '—',
    },
    {
      title: t('colTokenPrefix', { defaultValue: 'Prefix' }),
      dataIndex: 'token_prefix',
      key: 'token_prefix',
      render: (prefix: string) => (
        <Typography.Text className="webhooks-mono">{prefix}…</Typography.Text>
      ),
    },
    {
      title: t('colTokenScopes', { defaultValue: 'Scopes' }),
      dataIndex: 'scopes',
      key: 'scopes',
      render: (scopes: ServiceTokenScope[]) => (
        <Space size={4} wrap>
          {scopes.map(scope => (
            <Tag key={scope}>{scope}</Tag>
          ))}
        </Space>
      ),
    },
    {
      title: t('colTokenLastUsed', { defaultValue: 'Last used' }),
      dataIndex: 'last_used_at',
      key: 'last_used_at',
      render: (val: string | null) =>
        formatDateTime(val, t('never', { defaultValue: 'Never' })),
    },
    {
      title: t('colTokenExpires', { defaultValue: 'Expires' }),
      dataIndex: 'expires_at',
      key: 'expires_at',
      render: (val: string | null) =>
        formatDateTime(val, t('never', { defaultValue: 'Never' })),
    },
    {
      title: t('colTokenStatus', { defaultValue: 'Status' }),
      key: 'status',
      render: (_, record) => {
        if (record.revoked_at) {
          return <Tag color="default">{t('statusRevoked', { defaultValue: 'Revoked' })}</Tag>;
        }
        if (isTokenExpired(record.expires_at)) {
          return <Tag color="error">{t('statusExpired', { defaultValue: 'Expired' })}</Tag>;
        }
        return <Tag color="success">{t('statusActive', { defaultValue: 'Active' })}</Tag>;
      },
    },
    {
      title: t('colActions', { defaultValue: 'Actions' }),
      key: 'actions',
      width: 140,
      // Rotate and Revoke stay on screen while the table scrolls; on a narrow screen a pinned column would cover it.
      fixed: screens.lg ? 'right' : undefined,
      render: (_, record) =>
        record.revoked_at ? null : (
          <Space size={4}>
            {!isTokenExpired(record.expires_at) && record.can_rotate === false && (
              <Tooltip
                title={t('rotateTokenForbidden', {
                  defaultValue: 'Only your own token or the token of an active Member can be rotated',
                })}
              >
                <Button icon={<SyncOutlined />} disabled>
                  {t('rotateBtn', { defaultValue: 'Rotate' })}
                </Button>
              </Tooltip>
            )}
            {!isTokenExpired(record.expires_at) && record.can_rotate !== false && (
              <Popconfirm
                title={t('rotateTokenConfirmTitle', { defaultValue: 'Rotate service token?' })}
                description={t('rotateTokenConfirmDesc', {
                  defaultValue: 'The current token will be invalidated immediately.',
                })}
                okText={t('rotateBtn', { defaultValue: 'Rotate' })}
                onConfirm={() => void handleRotateToken(record.id)}
              >
                <Button icon={<SyncOutlined />}>
                  {t('rotateBtn', { defaultValue: 'Rotate' })}
                </Button>
              </Popconfirm>
            )}
            <Popconfirm
              title={t('revokeTokenConfirmTitle', { defaultValue: 'Revoke service token?' })}
              okText={t('revokeBtn', { defaultValue: 'Revoke' })}
              okButtonProps={{ danger: true }}
              onConfirm={() => void handleRevokeToken(record.id)}
            >
              <Button
                danger
                icon={<DeleteOutlined />}
                aria-label={t('revokeBtn', { defaultValue: 'Revoke' })}
              />
            </Popconfirm>
          </Space>
        ),
    },
  ];

  const deliveryColumns: ColumnsType<IWebhookDelivery> = [
    {
      title: t('colDeliveryEvent', { defaultValue: 'Event' }),
      dataIndex: 'event_type',
      key: 'event_type',
      render: (ev: string) => <Tag>{ev}</Tag>,
    },
    {
      title: t('colDeliveryStatus', { defaultValue: 'Status' }),
      dataIndex: 'status',
      key: 'status',
      render: (status: WebhookDeliveryStatus) => (
        <Tag color={DELIVERY_STATUS_COLOR[status]}>{status}</Tag>
      ),
    },
    {
      title: t('colDeliveryHttp', { defaultValue: 'HTTP' }),
      dataIndex: 'response_status',
      key: 'response_status',
      width: 80,
      render: (code: number | null) => code ?? '—',
    },
    {
      title: t('colDeliveryAttempts', { defaultValue: 'Attempts' }),
      dataIndex: 'attempts',
      key: 'attempts',
      width: 90,
    },
    {
      title: t('colDeliveryTime', { defaultValue: 'Created' }),
      dataIndex: 'created_at',
      key: 'created_at',
      render: (val: string) => formatDateTime(val, '—'),
    },
  ];

  const isDarkTheme = token.colorBgContainer === '#1f1f1f' || token.colorBgLayout === '#141414';

  return (
    <div
      className="webhooks-settings-page"
      data-theme={isDarkTheme ? 'dark' : 'light'}
      style={
        {
          color: token.colorText,
          '--wh-focus-color': isDarkTheme ? '#91caff' : '#0958d9',
        } as React.CSSProperties
      }
    >
      {contextHolder}

      <div className="webhooks-header">
        <div className="webhooks-header-text">
          <Typography.Title level={3} style={{ margin: 0 }}>
            {t('heading', { defaultValue: 'Webhooks & Service Tokens' })}
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ marginTop: 4, marginBottom: 0 }}>
            {t('subheading', {
              defaultValue:
                'Configure signed outgoing webhooks for workspace or project events and manage Bearer tokens for the Emplair connector.',
            })}
          </Typography.Paragraph>
        </div>

        <div className="webhooks-header-actions">
          <Button
            icon={<ReloadOutlined />}
            onClick={() => {
              void loadWebhooksData(scopeFilter);
              void loadTokens();
            }}
          >
            {t('refreshBtn', { defaultValue: 'Refresh' })}
          </Button>
          {activeTab === 'webhooks' ? (
            <Button
              type="primary"
              icon={<PlusOutlined />}
              disabled={isLoadingWebhooks || hasWebhooksError}
              onClick={openCreateDrawer}
            >
              {t('addWebhookBtn', { defaultValue: 'Add webhook' })}
            </Button>
          ) : (
            <Button
              type="primary"
              icon={<KeyOutlined />}
              disabled={isLoadingTokens || tokensUnavailable || hasTokensError}
              onClick={openTokenModal}
            >
              {t('generateTokenBtn', { defaultValue: 'Generate token' })}
            </Button>
          )}
        </div>
      </div>

      <Tabs
        activeKey={activeTab}
        onChange={key => setActiveTab(key as 'webhooks' | 'tokens')}
        items={[
          {
            key: 'webhooks',
            label: (
              <Space size={6}>
                <ApiOutlined />
                <span>{t('tabWebhooks', { defaultValue: 'Webhook Subscriptions' })}</span>
              </Space>
            ),
            children: (
              <div>
                <div className="webhooks-toolbar">
                  <Space size={8} wrap>
                    <Typography.Text type="secondary">
                      {t('filterScopeLabel', { defaultValue: 'Scope:' })}
                    </Typography.Text>
                    <Select
                      value={scopeFilter}
                      style={{ width: 240 }}
                      onChange={setScopeFilter}
                      aria-label={t('filterScopeAria', { defaultValue: 'Filter webhooks by scope' })}
                      options={[
                        { value: 'all', label: t('filterAll', { defaultValue: 'All subscriptions' }) },
                        {
                          value: ALL_PROJECTS_VALUE,
                          label: t('allProjects', { defaultValue: 'All projects' }),
                        },
                        ...projects.map(p => ({ value: p.id, label: p.name })),
                      ]}
                    />
                  </Space>
                </div>

                {isLoadingWebhooks ? (
                  <Skeleton active paragraph={{ rows: 5 }} />
                ) : hasWebhooksError ? (
                  <Alert
                    type="error"
                    showIcon
                    message={t('loadErrorTitle', { defaultValue: 'Failed to load webhooks' })}
                    description={t('loadErrorDesc', {
                      defaultValue: 'Could not fetch webhook subscriptions. Please try again.',
                    })}
                    action={
                      <Button size="small" onClick={() => void loadWebhooksData(scopeFilter)}>
                        {t('retryBtn', { defaultValue: 'Retry' })}
                      </Button>
                    }
                  />
                ) : webhooks.length === 0 ? (
                  <Empty
                    description={t('emptyWebhooks', {
                      defaultValue: 'No webhook subscriptions configured yet.',
                    })}
                  >
                    <Button type="primary" icon={<PlusOutlined />} onClick={openCreateDrawer}>
                      {t('addWebhookBtn', { defaultValue: 'Add webhook' })}
                    </Button>
                  </Empty>
                ) : isCompact ? (
                  <div className="webhooks-mobile-list">
                    {webhooks.map(record => (
                      <div
                        key={record.id}
                        className="webhooks-mobile-item"
                        style={{
                          background: token.colorBgContainer,
                          borderColor: token.colorBorderSecondary,
                        }}
                      >
                        <Flex align="center" justify="space-between" gap={8} wrap="wrap">
                          <Flex align="center" gap={8} wrap="wrap" style={{ minWidth: 0, flex: 1 }}>
                            <Typography.Text strong>{record.name}</Typography.Text>
                            <Tag color={record.project_id ? 'blue' : 'default'}>
                              {record.project_id
                                ? record.project_name ||
                                  t('scopedProject', { defaultValue: 'Project' })
                                : t('allProjects', { defaultValue: 'All projects' })}
                            </Tag>
                          </Flex>
                          <Switch
                            checked={record.is_active}
                            loading={togglingId === record.id}
                            aria-label={t('toggleWebhookAria', {
                              defaultValue: 'Toggle {{name}} active state',
                              name: record.name,
                            })}
                            onChange={checked => void handleToggleActive(record, checked)}
                          />
                        </Flex>
                        <Typography.Text
                          type="secondary"
                          className="webhooks-url-ellipsis"
                          style={{ marginTop: 4 }}
                          ellipsis={{ tooltip: record.url }}
                        >
                          {record.url}
                        </Typography.Text>
                        <Flex gap={4} wrap="wrap" style={{ marginTop: 8, marginBottom: 8 }}>
                          {record.events.slice(0, 3).map(ev => (
                            <Tag key={ev}>{ev}</Tag>
                          ))}
                          {record.events.length > 3 && (
                            <Tag>+{record.events.length - 3}</Tag>
                          )}
                        </Flex>
                        {renderWebhookActions(record)}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="webhooks-table-wrap">
                    <Table<IWebhook>
                      rowKey="id"
                      dataSource={webhooks}
                      columns={webhookColumns}
                      pagination={false}
                      scroll={{ x: 'max-content' }}
                      size="middle"
                    />
                  </div>
                )}
              </div>
            ),
          },
          {
            key: 'tokens',
            label: (
              <Space size={6}>
                <KeyOutlined />
                <span>{t('tabTokens', { defaultValue: 'Service API Tokens' })}</span>
              </Space>
            ),
            children: (
              <div>
                <Alert
                  type="info"
                  showIcon
                  style={{ marginBottom: 16 }}
                  message={t('tokensInfoTitle', {
                    defaultValue: 'Long-lived Bearer authentication for Emplair connector',
                  })}
                  description={t('tokensInfoDesc', {
                    defaultValue:
                      'Use service tokens in the Authorization: Bearer header when connecting external automation or the Emplair tracker connector.',
                  })}
                />

                {isLoadingTokens ? (
                  <Skeleton active paragraph={{ rows: 4 }} />
                ) : tokensUnavailable ? (
                  <Alert
                    type="warning"
                    showIcon
                    message={t('tokensUnavailableTitle', {
                      defaultValue: 'Service token API is not enabled on this backend',
                    })}
                    description={t('tokensUnavailableDesc', {
                      defaultValue:
                        'Upgrade or enable the service token endpoints to generate long-lived connector tokens.',
                    })}
                  />
                ) : hasTokensError ? (
                  <Alert
                    type="error"
                    showIcon
                    message={t('tokensLoadErrorTitle', {
                      defaultValue: 'Failed to load service tokens',
                    })}
                    description={t('tokensLoadErrorDesc', {
                      defaultValue: 'Could not fetch service API tokens. Please try again.',
                    })}
                    action={
                      <Button size="small" onClick={() => void loadTokens()}>
                        {t('retryBtn', { defaultValue: 'Retry' })}
                      </Button>
                    }
                  />
                ) : tokens.length === 0 ? (
                  <Empty
                    description={t('emptyTokens', {
                      defaultValue: 'No service API tokens generated yet.',
                    })}
                  >
                    <Button type="primary" icon={<KeyOutlined />} onClick={openTokenModal}>
                      {t('generateTokenBtn', { defaultValue: 'Generate token' })}
                    </Button>
                  </Empty>
                ) : (
                  <div className="webhooks-table-wrap">
                    <Table<IServiceToken>
                      rowKey="id"
                      dataSource={tokens}
                      columns={tokenColumns}
                      pagination={false}
                      scroll={{ x: 'max-content' }}
                      size="middle"
                    />
                  </div>
                )}
              </div>
            ),
          },
        ]}
      />

      {/* Create / Edit Webhook Drawer */}
      <Drawer
        title={
          editingWebhook
            ? t('editWebhookTitle', { defaultValue: 'Edit webhook' })
            : t('createWebhookTitle', { defaultValue: 'Create webhook' })
        }
        open={isWebhookDrawerOpen}
        onClose={() => setIsWebhookDrawerOpen(false)}
        width={520}
        destroyOnClose
      >
        <Form<IWebhookFormValues>
          form={webhookForm}
          layout="vertical"
          onFinish={values => void handleSaveWebhook(values)}
        >
          <Form.Item
            name="name"
            label={t('fieldName', { defaultValue: 'Name' })}
            rules={[
              {
                required: true,
                whitespace: true,
                message: t('fieldNameRequired', { defaultValue: 'Enter a webhook name' }),
              },
            ]}
          >
            <Input
              placeholder={t('fieldNamePlaceholder', { defaultValue: 'e.g. Emplair Connector' })}
              maxLength={120}
            />
          </Form.Item>

          <Form.Item
            name="url"
            label={t('fieldUrl', { defaultValue: 'Endpoint URL' })}
            rules={[
              {
                required: true,
                whitespace: true,
                message: t('fieldUrlRequired', { defaultValue: 'Enter a target URL' }),
              },
              {
                validator: (_, val) =>
                  !val || validateEndpointUrl(val)
                    ? Promise.resolve()
                    : Promise.reject(
                        new Error(
                          t('fieldUrlInvalid', {
                            defaultValue: 'Enter a valid http:// or https:// URL',
                          })
                        )
                      ),
              },
            ]}
          >
            <Input placeholder="https://example.com/webhooks/worklenz" />
          </Form.Item>

          <Form.Item
            name="project_id"
            label={t('fieldScope', { defaultValue: 'Project scope' })}
          >
            <Select
              options={[
                {
                  value: ALL_PROJECTS_VALUE,
                  label: t('allProjects', { defaultValue: 'All projects' }),
                },
                ...projects.map(p => ({ value: p.id, label: p.name })),
              ]}
            />
          </Form.Item>

          <Form.Item
            name="events"
            label={
              <Flex align="center" justify="space-between" style={{ width: '100%' }} gap={12}>
                <span>{t('fieldEvents', { defaultValue: 'Subscribed events' })}</span>
                <Space size={8}>
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: 0 }}
                    onClick={() =>
                      webhookForm.setFieldValue(
                        'events',
                        eventsCatalog.map(item => item.event)
                      )
                    }
                  >
                    {t('selectAllBtn', { defaultValue: 'Select all' })}
                  </Button>
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: 0 }}
                    onClick={() => webhookForm.setFieldValue('events', [])}
                  >
                    {t('clearAllBtn', { defaultValue: 'Clear' })}
                  </Button>
                </Space>
              </Flex>
            }
            rules={[
              {
                required: true,
                type: 'array',
                min: 1,
                message: t('fieldEventsRequired', {
                  defaultValue: 'Select at least one event',
                }),
              },
            ]}
          >
            <Checkbox.Group style={{ width: '100%' }}>
              <div style={{ width: '100%' }}>
                {(['task', 'project', 'team', 'system'] as WebhookEventCategory[]).map(cat => {
                  const list = eventsByCategory[cat];
                  if (!list.length) return null;
                  return (
                    <div key={cat} className="webhooks-event-group">
                      <div className="webhooks-event-group-header">
                        <Typography.Text strong style={{ fontSize: 13 }}>
                          {t(`category_${cat}`, { defaultValue: cat })}
                        </Typography.Text>
                      </div>
                      <Flex vertical gap={4}>
                        {list.map(item => (
                          <Checkbox key={item.event} value={item.event}>
                            <Space size={6} wrap>
                              <span className="webhooks-mono">{item.event}</span>
                              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                {item.description}
                              </Typography.Text>
                            </Space>
                          </Checkbox>
                        ))}
                      </Flex>
                    </div>
                  );
                })}
              </div>
            </Checkbox.Group>
          </Form.Item>

          <Form.Item
            name="is_active"
            label={t('fieldActive', { defaultValue: 'Active' })}
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>

          <Flex justify="end" gap={8}>
            <Button onClick={() => setIsWebhookDrawerOpen(false)}>
              {t('cancelBtn', { defaultValue: 'Cancel' })}
            </Button>
            <Button type="primary" htmlType="submit" loading={isSavingWebhook}>
              {editingWebhook
                ? t('saveBtn', { defaultValue: 'Save changes' })
                : t('createBtn', { defaultValue: 'Create webhook' })}
            </Button>
          </Flex>
        </Form>
      </Drawer>

      {/* Delivery History Drawer */}
      <Drawer
        title={
          deliveriesWebhook
            ? t('deliveriesDrawerTitle', {
                defaultValue: 'Deliveries: {{name}}',
                name: deliveriesWebhook.name,
              })
            : t('deliveriesTooltip', { defaultValue: 'Delivery history' })
        }
        open={Boolean(deliveriesWebhook)}
        onClose={() => setDeliveriesWebhook(null)}
        width={680}
        extra={
          deliveriesWebhook ? (
            <Button
              size="small"
              icon={<ReloadOutlined />}
              onClick={() => void loadDeliveriesPage(deliveriesWebhook, deliveriesPage)}
            >
              {t('refreshBtn', { defaultValue: 'Refresh' })}
            </Button>
          ) : null
        }
      >
        {hasDeliveriesError ? (
          <Alert
            type="error"
            showIcon
            message={t('deliveriesLoadErrorTitle', {
              defaultValue: 'Failed to load delivery history',
            })}
            description={t('deliveriesLoadErrorDesc', {
              defaultValue: 'Could not fetch webhook deliveries. Please try again.',
            })}
            action={
              deliveriesWebhook ? (
                <Button
                  size="small"
                  onClick={() => void loadDeliveriesPage(deliveriesWebhook, deliveriesPage)}
                >
                  {t('retryBtn', { defaultValue: 'Retry' })}
                </Button>
              ) : null
            }
          />
        ) : (
          <Table<IWebhookDelivery>
            rowKey="id"
            loading={isLoadingDeliveries}
            dataSource={deliveries}
            columns={deliveryColumns}
            scroll={{ x: 'max-content' }}
            size="small"
            pagination={{
              current: deliveriesPage,
              pageSize: 10,
              total: deliveriesTotal,
              onChange: page => {
                setDeliveriesPage(page);
                if (deliveriesWebhook) {
                  void loadDeliveriesPage(deliveriesWebhook, page);
                }
              },
            }}
            expandable={{
              expandedRowRender: record => (
                <Space direction="vertical" size={8} style={{ width: '100%' }}>
                  {record.error_message && (
                    <Alert type="error" showIcon message={record.error_message} />
                  )}
                  {record.response_body_excerpt && (
                    <div>
                      <Typography.Text strong style={{ fontSize: 12 }}>
                        {t('responseExcerptLabel', { defaultValue: 'Response excerpt:' })}
                      </Typography.Text>
                      <pre className="webhooks-mono" style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>
                        {record.response_body_excerpt}
                      </pre>
                    </div>
                  )}
                  <div>
                    <Typography.Text strong style={{ fontSize: 12 }}>
                      {t('payloadLabel', { defaultValue: 'Payload:' })}
                    </Typography.Text>
                    <pre className="webhooks-mono" style={{ margin: '4px 0 0', whiteSpace: 'pre-wrap' }}>
                      {JSON.stringify(record.payload, null, 2)}
                    </pre>
                  </div>
                </Space>
              ),
            }}
          />
        )}
      </Drawer>

      {/* Generate Service Token Modal */}
      <Modal
        title={t('generateTokenModalTitle', { defaultValue: 'Generate service API token' })}
        open={isTokenModalOpen}
        onCancel={() => setIsTokenModalOpen(false)}
        footer={null}
        destroyOnHidden
      >
        <Form<ITokenFormValues>
          form={tokenForm}
          layout="vertical"
          onFinish={values => void handleCreateToken(values)}
        >
          <Form.Item
            name="name"
            label={t('fieldTokenName', { defaultValue: 'Token name' })}
            rules={[
              {
                required: true,
                whitespace: true,
                message: t('fieldTokenNameRequired', { defaultValue: 'Enter a token name' }),
              },
            ]}
          >
            <Input placeholder={t('fieldTokenNamePlaceholder', { defaultValue: 'e.g. Emplair Production' })} />
          </Form.Item>

          <Form.Item
            name="account"
            label={t('fieldTokenAccount', { defaultValue: 'Account' })}
            extra={t('fieldTokenAccountHelp', {
              defaultValue:
                'A token issued for a Member acts with their permissions and works only while they have the Member role.',
            })}
            validateStatus={hasAccountsError ? 'warning' : undefined}
            help={
              hasAccountsError
                ? t('tokenAccountsLoadError', {
                    defaultValue: 'Could not load members. You can still issue a token for yourself.',
                  })
                : undefined
            }
          >
            <Select
              showSearch
              optionFilterProp="label"
              loading={isLoadingAccounts}
              options={[
                {
                  value: OWN_ACCOUNT_VALUE,
                  label: t('tokenAccountSelf', { defaultValue: 'Yourself' }),
                },
                ...tokenAccounts.map(account => ({
                  value: account.id,
                  label: `${account.name} (${account.email})`,
                })),
              ]}
            />
          </Form.Item>

          <Form.Item
            name="scopes"
            label={t('fieldTokenScopes', { defaultValue: 'Scopes' })}
            rules={[
              {
                required: true,
                type: 'array',
                min: 1,
                message: t('fieldTokenScopesRequired', {
                  defaultValue: 'Select at least one scope',
                }),
              },
            ]}
          >
            <Checkbox.Group
              options={[
                { label: t('scopeRead', { defaultValue: 'read' }), value: 'read' },
                { label: t('scopeWrite', { defaultValue: 'write' }), value: 'write' },
              ]}
            />
          </Form.Item>

          <Form.Item
            name="expires_at"
            label={t('fieldTokenExpires', { defaultValue: 'Expiration (optional)' })}
          >
            <DatePicker
              style={{ width: '100%' }}
              showTime
              disabledDate={current =>
                Boolean(current && current.valueOf() < new Date().setHours(0, 0, 0, 0))
              }
            />
          </Form.Item>

          <Flex justify="end" gap={8}>
            <Button onClick={() => setIsTokenModalOpen(false)}>
              {t('cancelBtn', { defaultValue: 'Cancel' })}
            </Button>
            <Button type="primary" htmlType="submit" loading={isSavingToken}>
              {t('generateBtn', { defaultValue: 'Generate' })}
            </Button>
          </Flex>
        </Form>
      </Modal>

      {/* One-time Secret / Token Reveal Modal */}
      <Modal
        title={revealedSecret?.title}
        open={Boolean(revealedSecret)}
        onCancel={() => setRevealedSecret(null)}
        footer={[
          <Button key="close" type="primary" onClick={() => setRevealedSecret(null)}>
            {t('doneBtn', { defaultValue: 'Done' })}
          </Button>,
        ]}
      >
        {revealedSecret && (
          <Space direction="vertical" size={12} style={{ width: '100%' }}>
            <Alert type="warning" showIcon message={revealedSecret.subtitle} />
            <Flex gap={8} align="center">
              <Input
                readOnly
                value={revealedSecret.value}
                className="webhooks-mono"
                aria-label={revealedSecret.title}
              />
              <Button
                icon={<CopyOutlined />}
                onClick={() => void handleCopyText(revealedSecret.value)}
              >
                {t('copyBtn', { defaultValue: 'Copy' })}
              </Button>
            </Flex>
          </Space>
        )}
      </Modal>
    </div>
  );
};

export default WebhooksSettings;
