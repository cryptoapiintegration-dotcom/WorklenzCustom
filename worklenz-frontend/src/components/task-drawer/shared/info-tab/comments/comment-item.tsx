import { CheckOutlined } from '@ant-design/icons';
import { TFunction } from 'i18next';

import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import { ITaskCommentViewModel } from '@/types/tasks/task-comments.types';
import { compactFromNow, formatDate } from '@/utils/dateUtils';
import { keepCardBarReachable } from './keep-card-bar-reachable';

/** Names longer than this keep a minimum width when the header runs out of room. */
const SHORT_NAME_LENGTH = 6;

interface CommentItemProps {
  item: ITaskCommentViewModel;
  t: TFunction;
  isReply?: boolean;
  isResolved?: boolean;
  isHighlighted?: boolean;
  /** Shows the unread dot in the gutter. */
  isUnread?: boolean;
  /** Set while the comment still has to be marked read once it is visible. */
  isReadPending?: boolean;
  /** Off for the hidden feed copy of the root that the thread view shows: one element per id. */
  isAnchor?: boolean;
  /** Assignee chip, shown in the header after the time. */
  assignee?: React.ReactNode;
  /** Thread controls at the right end of the header. */
  actions?: React.ReactNode;
  /** Status or failure of a thread action, on its own line under the header. */
  feedback?: React.ReactNode;
  /** Floating reactions / copy link / edit / delete bar. */
  hoverBar?: React.ReactNode;
  /** The comment body with its attachments and reactions. */
  children: React.ReactNode;
}

/**
 * The one layout of a task comment: own or not, root or reply, assigned or resolved. A single-line
 * header over the body; thread state only adds controls to the header and lines under it.
 */
const CommentItem = ({
  item,
  t,
  isReply,
  isResolved,
  isHighlighted,
  isUnread,
  isReadPending,
  isAnchor = true,
  assignee,
  actions,
  feedback,
  hoverBar,
  children,
}: CommentItemProps) => {
  const name = item.member_name ?? '';
  const createdAt = item.created_at ?? '';
  const className = [
    'wl-comment-item',
    isReply && 'comment-reply',
    isResolved && 'is-resolved',
    isHighlighted && 'is-highlighted',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      id={isAnchor ? `comment-${item.id}` : undefined}
      className={className}
      data-testid="comment-item"
      data-unread-id={isReadPending ? item.id : undefined}
      data-created-at={isReadPending ? createdAt : undefined}
      onMouseLeave={event => keepCardBarReachable(event.currentTarget, event)}
    >
      <div className="comment-wrapper">
        {isUnread && (
          <span className="wl-unread-dot">
            <span className="wl-visually-hidden">
              {t('taskInfoTab.comments.unread', { defaultValue: 'Unread' })}
            </span>
          </span>
        )}
        <div className="wl-comment-header">
          <span className="wl-comment-avatar">
            <SingleAvatar
              name={item.member_name}
              avatarUrl={item.avatar_url}
              size={24}
              fontSize={12}
              marginRight={0}
            />
          </span>
          <span
            className={`wl-comment-author${name.length > SHORT_NAME_LENGTH ? ' is-long' : ''}`}
            title={name}
          >
            {name}
          </span>
          <span className="wl-comment-meta">
            {createdAt && (
              <time
                className="wl-comment-time"
                dateTime={createdAt}
                title={formatDate(createdAt, 'LLL')}
              >
                {compactFromNow(createdAt)}
              </time>
            )}
            {item.is_edited && (
              <span
                className="wl-comment-edited"
                title={t('taskInfoTab.comments.edited', { defaultValue: '(edited)' })}
              >
                {t('taskInfoTab.comments.edited', { defaultValue: '(edited)' })}
              </span>
            )}
            {assignee && <span className="wl-comment-assignee">{assignee}</span>}
          </span>
          {actions && <span className="wl-comment-actions">{actions}</span>}
        </div>

        {feedback && <div className="wl-comment-feedback">{feedback}</div>}

        {isResolved && (
          <div className="wl-comment-resolved-line">
            <CheckOutlined aria-hidden />{' '}
            {t('taskInfoTab.comments.resolvedByAt', {
              name: item.resolved_by?.name ?? '',
              time: compactFromNow(item.resolved_at ?? ''),
              defaultValue: 'Resolved by {{name}} · {{time}}',
            })}
          </div>
        )}

        {hoverBar}
        <div className="wl-comment-body">{children}</div>
      </div>
    </div>
  );
};

export default CommentItem;
