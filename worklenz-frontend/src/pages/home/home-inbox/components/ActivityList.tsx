import React from 'react';
import dayjs from 'dayjs';
import { useTranslation } from 'react-i18next';
import { CheckOutlined, MailOutlined } from '@ant-design/icons';
import { Button, Flex, Spin, Tag, Tooltip, Typography, theme } from '@/shared/antd-imports';
import { formatDate } from '@/utils/dateUtils';
import { decodeHtmlEntities } from '@/utils/html-entities';
import { renderNotificationMessage } from '@/utils/notification-message-renderer';
import type { IInboxActivityItem } from '@/types/home/inbox.types';
import { useOpenHomeTask } from '../../home-widgets/useOpenHomeTask';
import { useInboxActivity } from '../hooks/useInboxActivity';
import { formatTime } from './ConversationListItem';

/** formatTime names only the weekday of an older date, which stops being enough after a week. */
const formatActivityTime = (value: string, yesterdayLabel: string, language: string) =>
  dayjs().diff(value, 'day') < 6
    ? formatTime(value, yesterdayLabel, language)
    : formatDate(value, 'MMM D', language);

/** The Home Inbox "Activity" tab: what happened on the user's tasks, newest first. */
const ActivityList: React.FC = () => {
  const { t, i18n } = useTranslation('home-inbox');
  const { t: tNotifications } = useTranslation('notifications');
  const { token } = theme.useToken();
  const openTask = useOpenHomeTask();
  const { items, hasMore, loading, error, retry, loadMore, loadingMore, loadMoreError, setRead } =
    useInboxActivity();

  const open = (item: IInboxActivityItem) => {
    openTask(
      item.task_id,
      item.project_id,
      item.comment_id ?? undefined,
      item.comment_id ? 'mention' : 'notification'
    );
    if (!item.read) void setRead(item.id, true);
  };

  const centered: React.CSSProperties = { flex: 1, padding: 24, textAlign: 'center' };

  if (loading) {
    return (
      <Flex align="center" justify="center" style={centered}>
        <Spin />
      </Flex>
    );
  }

  if (error && items.length === 0) {
    return (
      <Flex vertical align="center" justify="center" gap={10} style={centered} role="alert">
        <Typography.Text type="secondary">
          {t('activity.loadFailed', { defaultValue: "Couldn't load your activity." })}
        </Typography.Text>
        <Button size="small" onClick={retry}>
          {t('activity.retry', { defaultValue: 'Retry' })}
        </Button>
      </Flex>
    );
  }

  if (items.length === 0) {
    return (
      <Flex vertical align="center" justify="center" gap={10} style={centered}>
        <Typography.Text strong>
          {t('activity.emptyTitle', { defaultValue: 'No task activity yet' })}
        </Typography.Text>
        <Typography.Text type="secondary" style={{ fontSize: 12, maxWidth: 320 }}>
          {t('activity.emptyDescription', {
            defaultValue:
              'Assignments, status changes, mentions, comments and blockers on your tasks appear here.',
          })}
        </Typography.Text>
      </Flex>
    );
  }

  return (
    <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
      <ul
        aria-label={t('tabs.activity', { defaultValue: 'Activity' })}
        style={{ listStyle: 'none', margin: 0, padding: 0 }}
      >
        {items.map(item => {
          const toggleLabel = item.read
            ? t('activity.markUnread', { defaultValue: 'Mark as unread' })
            : t('activity.markRead', { defaultValue: 'Mark as read' });
          return (
            <li
              key={item.id}
              data-testid="inbox-activity-item"
              data-unread={!item.read}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                paddingRight: 12,
                borderBottom: `1px solid ${token.colorBorderSecondary}`,
                background: item.read ? 'transparent' : token.colorPrimaryBg,
              }}
            >
              <button
                type="button"
                onClick={() => open(item)}
                style={{
                  flex: 1,
                  minWidth: 0,
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: 10,
                  padding: '10px 8px 10px 14px',
                  border: 'none',
                  background: 'transparent',
                  color: token.colorText,
                  textAlign: 'left',
                  cursor: 'pointer',
                  font: 'inherit',
                }}
              >
                <span
                  role={item.read ? undefined : 'img'}
                  aria-label={
                    item.read ? undefined : t('activity.unread', { defaultValue: 'Unread' })
                  }
                  style={{
                    width: 8,
                    height: 8,
                    marginTop: 7,
                    borderRadius: '50%',
                    flexShrink: 0,
                    background: item.read ? 'transparent' : token.colorPrimary,
                  }}
                />
                <span style={{ flex: 1, minWidth: 0 }}>
                  <span
                    style={{ display: 'block', fontSize: 13, overflowWrap: 'anywhere' }}
                    // The renderer sanitizes the message down to emphasis tags.
                    dangerouslySetInnerHTML={{
                      __html: renderNotificationMessage(
                        {
                          message: item.message,
                          message_key: item.message_key ?? undefined,
                          message_params: item.message_params ?? undefined,
                        },
                        tNotifications
                      ),
                    }}
                  />
                  <span
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      columnGap: 8,
                      marginTop: 2,
                      fontSize: 12,
                      color: token.colorTextSecondary,
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                      <span
                        aria-hidden="true"
                        style={{
                          width: 8,
                          height: 8,
                          borderRadius: '50%',
                          background: item.project_color || token.colorPrimary,
                        }}
                      />
                      {decodeHtmlEntities(item.project_name)}
                    </span>
                    <span style={{ overflowWrap: 'anywhere' }}>
                      {decodeHtmlEntities(item.task_name)}
                    </span>
                    <time dateTime={item.created_at} style={{ color: token.colorTextTertiary }}>
                      {formatActivityTime(
                        item.created_at,
                        t('yesterday', { defaultValue: 'Yesterday' }),
                        i18n.language
                      )}
                    </time>
                    {item.resolved && (
                      <Tag color="green" style={{ margin: 0, fontSize: 11, lineHeight: '18px' }}>
                        {t('activity.resolved', { defaultValue: 'Resolved' })}
                      </Tag>
                    )}
                  </span>
                </span>
              </button>
              <Tooltip title={toggleLabel}>
                <Button
                  type="text"
                  size="small"
                  aria-label={toggleLabel}
                  icon={item.read ? <MailOutlined /> : <CheckOutlined />}
                  onClick={() => void setRead(item.id, !item.read)}
                />
              </Tooltip>
            </li>
          );
        })}
      </ul>
      {hasMore && (
        <Flex vertical align="center" gap={6} style={{ padding: 12 }}>
          {loadMoreError && (
            <Typography.Text type="danger" style={{ fontSize: 12 }}>
              {t('activity.loadFailed', { defaultValue: "Couldn't load your activity." })}
            </Typography.Text>
          )}
          <Button size="small" loading={loadingMore} onClick={() => void loadMore()}>
            {loadMoreError
              ? t('activity.retry', { defaultValue: 'Retry' })
              : t('activity.loadMore', { defaultValue: 'Load more' })}
          </Button>
        </Flex>
      )}
    </div>
  );
};

export default ActivityList;
