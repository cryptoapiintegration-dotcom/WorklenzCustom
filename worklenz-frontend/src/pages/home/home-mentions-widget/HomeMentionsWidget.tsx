import React, { useRef, useState } from 'react';
import dayjs from 'dayjs';
import relativeTime from 'dayjs/plugin/relativeTime';
import { useTranslation } from 'react-i18next';
import { Button, Flex, Tag, Typography, message, theme } from '@/shared/antd-imports';
import CustomAvatar from '@/components/CustomAvatar';
import {
  invalidateTags,
  useGetHomeMentionsQuery,
  type HomeMentionsFilter,
  type IHomeMention,
} from '@/api/home-page/home-page.api.service';
import taskCommentsApiService from '@/api/tasks/task-comments.api.service';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { HomeWidgetCard, WidgetEmpty, WidgetError, WidgetLoading } from '../home-widgets/HomeWidgetCard';
import { useOpenHomeTask } from '../home-widgets/useOpenHomeTask';
import { MAX_ROWS, useRowsViewport } from '../home-widgets/useRowsViewport';
import { WIDGET_DATA_ATTRIBUTE } from '../home-widgets/widgetInteraction';
import PillToggle from '../PillToggle';
import { MentionReplyForm } from './MentionReplyForm';
import { decodeHtmlEntities } from '@/utils/html-entities';

dayjs.extend(relativeTime);

/** Rows shown before the list scrolls. A comment row is about twice as tall as a task row. */
const VISIBLE_COMMENTS = 6;
const COMMENT_ROW_HEIGHT = 96;
/** New comments arrive from other people's actions, so look again from time to time while the page is open. */
const REFRESH_INTERVAL_MS = 2 * 60 * 1000;

/** The avatar (28px) and the gap after it, so the actions line up with the comment's text. */
const ACTIONS_INDENT = 38;

/**
 * Comments addressed to the user: @mentions and open comments assigned to them. Click a comment to
 * open its task at that comment, or reply to and resolve it right here.
 */
export const HomeMentionsWidget: React.FC = () => {
  const { t } = useTranslation('home');
  const { token } = theme.useToken();
  const dispatch = useAppDispatch();
  const openTask = useOpenHomeTask();
  const [filter, setFilter] = useState<HomeMentionsFilter>('all');
  // The comment being replied to, if any: one at a time.
  const [replyingToId, setReplyingToId] = useState<string | null>(null);
  const [resolvingIds, setResolvingIds] = useState<string[]>([]);
  const { data, currentData, isError, refetch } = useGetHomeMentionsQuery(
    { filter, limit: MAX_ROWS },
    { refetchOnMountOrArgChange: 30, pollingInterval: REFRESH_INTERVAL_MS, skipPollingIfUnfocused: true }
  );

  // `currentData` belongs to the selected filter; `data` may still hold the previous one's rows.
  const items = currentData?.body?.items ?? [];
  const assignedCount = data?.body?.assigned_count ?? 0;

  const scrollerRef = useRef<HTMLDivElement>(null);
  const viewportLimits = useRowsViewport(scrollerRef, items.length, {
    rowSelector: '.home-comment-item',
    minRows: 0,
    visibleRows: VISIBLE_COMMENTS,
    fallbackRowHeight: COMMENT_ROW_HEIGHT,
  });

  const filterOptions: { value: HomeMentionsFilter; label: string }[] = [
    { value: 'all', label: t('mentions.filterAll', { defaultValue: 'All' }) },
    {
      value: 'assigned',
      label: t('mentions.filterAssigned', { defaultValue: 'Assigned to me ({{total}})', total: assignedCount }),
    },
    { value: 'mentions', label: t('mentions.filterMentions', { defaultValue: 'Mentions' }) },
  ];

  const emptyText: Record<HomeMentionsFilter, string> = {
    all: t('mentions.emptyAll', { defaultValue: 'No comments are waiting for you.' }),
    assigned: t('mentions.emptyAssigned', { defaultValue: 'No open comments are assigned to you.' }),
    mentions: t('mentions.empty', { defaultValue: 'No one has mentioned you in a comment yet.' }),
  };

  const resolve = async (item: IHomeMention) => {
    setResolvingIds(ids => [...ids, item.id]);
    try {
      const response = await taskCommentsApiService.resolve(item.id);
      if (!response.done) throw new Error(response.message);
      // Every filter's cached list and count are out of date now.
      dispatch(invalidateTags(['homeMentions']));
      await refetch();
      // Lets an open task drawer for this task show the comment as resolved.
      document.dispatchEvent(new CustomEvent('task-comment-create', { detail: { taskId: item.task_id } }));
    } catch {
      message.error(t('mentions.resolveFailed', { defaultValue: "Couldn't resolve the comment. Please try again." }));
    } finally {
      setResolvingIds(ids => ids.filter(id => id !== item.id));
    }
  };

  const actionStyle: React.CSSProperties = { padding: 0, height: 'auto', fontSize: 12 };

  return (
    <HomeWidgetCard title={t('customize.widgets.mentions', { defaultValue: 'Comments for me' })}>
      {!data && !isError && <WidgetLoading />}
      {isError && !currentData && <WidgetError onRetry={refetch} />}
      {data && (
        <>
          <PillToggle<HomeMentionsFilter>
            value={filter}
            options={filterOptions}
            ariaLabel={t('mentions.filterLabel', { defaultValue: 'Filter comments' })}
            wrapLabels
            style={{ maxWidth: '100%', marginBottom: 8 }}
            onChange={next => {
              setFilter(next);
              if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
            }}
          />
          {!currentData && !isError && <WidgetLoading />}
          {currentData && items.length === 0 && <WidgetEmpty text={emptyText[filter]} />}
          <div
            ref={scrollerRef}
            // The rows bleed 8px past the card padding, so the scroller has to make room for them.
            style={{ maxHeight: viewportLimits?.max, overflowY: 'auto', margin: '0 -8px', padding: '0 8px' }}
          >
            <div {...{ [WIDGET_DATA_ATTRIBUTE]: '' }}>
              {items.map(item => (
                // flow-root keeps the actions' margin inside the row's box, which the list height is measured from.
                <div key={item.id} className="home-comment-item" style={{ display: 'flow-root' }}>
                  <button
                    type="button"
                    className="home-widget-row"
                    onClick={() => openTask(item.task_id, item.project_id, item.id)}
                  >
                    <CustomAvatar avatarName={item.author_name} avatarUrl={item.author_avatar_url ?? undefined} size={28} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
                        <Typography.Text ellipsis style={{ fontSize: 13, fontWeight: 500, minWidth: 0 }}>
                          {item.author_name}
                        </Typography.Text>
                        <span style={{ flexShrink: 0, fontSize: 11, color: token.colorTextTertiary }}>
                          {dayjs(item.created_at).fromNow()}
                        </span>
                      </span>
                      <span
                        style={{
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                          overflowWrap: 'anywhere',
                          fontSize: 12,
                          color: token.colorText,
                        }}
                      >
                        {item.excerpt}
                      </span>
                      <Typography.Text ellipsis style={{ display: 'block', fontSize: 11, color: token.colorTextSecondary }}>
                        {decodeHtmlEntities(item.task_name)} · {decodeHtmlEntities(item.project_name)}
                      </Typography.Text>
                      <Flex wrap gap={4} style={{ marginTop: 2 }}>
                        {item.is_assigned && (
                          <Tag color="orange" style={{ margin: 0, fontSize: 11, lineHeight: '18px' }}>
                            {t('mentions.badgeAssigned', { defaultValue: 'Assigned' })}
                          </Tag>
                        )}
                        {item.is_mention && (
                          <Tag color="blue" style={{ margin: 0, fontSize: 11, lineHeight: '18px' }}>
                            {t('mentions.badgeMention', { defaultValue: 'Mention' })}
                          </Tag>
                        )}
                      </Flex>
                    </span>
                  </button>
                  <div style={{ paddingLeft: ACTIONS_INDENT }}>
                    {replyingToId === item.id ? (
                      <MentionReplyForm mention={item} onClose={() => setReplyingToId(null)} />
                    ) : (
                      <Flex gap={16} style={{ marginBottom: 6 }}>
                        {item.can_reply && (
                          <Button
                            type="link"
                            size="small"
                            onClick={() => setReplyingToId(item.id)}
                            aria-label={t('mentions.replyLabel', { defaultValue: 'Reply to {{name}}', name: item.author_name })}
                            style={actionStyle}
                          >
                            {t('mentions.reply', { defaultValue: 'Reply' })}
                          </Button>
                        )}
                        {item.is_assigned && item.can_resolve && (
                          <Button
                            type="link"
                            size="small"
                            loading={resolvingIds.includes(item.id)}
                            onClick={() => resolve(item)}
                            aria-label={t('mentions.resolveLabel', {
                              defaultValue: 'Resolve comment from {{name}}',
                              name: item.author_name,
                            })}
                            style={actionStyle}
                          >
                            {t('mentions.resolve', { defaultValue: 'Resolve' })}
                          </Button>
                        )}
                      </Flex>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </>
      )}
    </HomeWidgetCard>
  );
};

export default HomeMentionsWidget;
