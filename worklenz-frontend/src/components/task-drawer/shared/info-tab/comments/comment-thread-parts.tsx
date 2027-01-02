import { useMemo, useRef, useState } from 'react';
import { Avatar, Button, Input, Popover, Tooltip, Typography, theme } from '@/shared/antd-imports';
import {
  CheckCircleFilled,
  CheckCircleOutlined,
  CheckOutlined,
  CloseOutlined,
  LoadingOutlined,
  UserAddOutlined,
  LockOutlined,
} from '@ant-design/icons';
import { TFunction } from 'i18next';
import { ITaskCommentAssignee, ITaskCommentViewModel } from '@/types/tasks/task-comments.types';
import { compactFromNow } from '@/utils/dateUtils';
import { useCloseOnEscape } from '@/hooks/useCloseOnEscape';

/** A selectable assignee; `id` is a users.id (what the API expects as assignee_id). */
export interface ICommentAssigneeOption {
  id: string;
  name: string;
  email?: string;
  avatar_url?: string;
}

/** Header tooltips open downwards and take no pointer: the hover bar lies above the header. */
const HEADER_TOOLTIP_PROPS = {
  placement: 'bottom',
  autoAdjustOverflow: { adjustX: 1, adjustY: 0 },
  styles: { root: { pointerEvents: 'none' } },
} as const;

interface CommentIconButtonProps extends Omit<
  React.ButtonHTMLAttributes<HTMLButtonElement>,
  'type' | 'disabled'
> {
  label: string;
  icon: React.ReactNode;
  isUnavailable?: boolean;
  isTooltipHidden?: boolean;
}

/** A 24px icon button of a comment header, named by its tooltip. */
export const CommentIconButton = ({
  label,
  icon,
  isUnavailable,
  isTooltipHidden,
  onClick,
  ...rest
}: CommentIconButtonProps) => (
  <Tooltip title={label} open={isTooltipHidden ? false : undefined} {...HEADER_TOOLTIP_PROPS}>
    {/* aria-disabled rather than disabled, so keyboard focus stays here while saving. */}
    <button
      type="button"
      className="wl-comment-action"
      aria-label={label}
      aria-disabled={isUnavailable ? true : undefined}
      onClick={event => {
        if (!isUnavailable) onClick?.(event);
      }}
      {...rest}
    >
      {icon}
    </button>
  </Tooltip>
);

export type CommentActionKind = 'resolve' | 'reopen' | 'assign';

export interface ICommentActionState {
  busy?: CommentActionKind;
  error?: CommentActionKind;
}

interface AssigneeChipProps {
  assignee: ITaskCommentAssignee | ICommentAssigneeOption;
  t: TFunction;
  isMe?: boolean;
  onOpen?: () => void;
  onClear?: () => void;
  readOnly?: boolean;
  /** Keeps the name tooltip under the chip, for places with controls right above it. */
  tooltipBelow?: boolean;
  /** Shows a spinner while the assignee is being saved. */
  busy?: boolean;
}

/** Compact assignee badge; the name button opens the picker, the ✕ clears the assignee. */
export const AssigneeChip = ({
  assignee,
  t,
  isMe,
  onOpen,
  onClear,
  readOnly,
  tooltipBelow,
  busy,
}: AssigneeChipProps) => {
  const { token } = theme.useToken();
  const name = assignee.name;
  const style = {
    '--chip-bg': isMe && !readOnly ? token.colorPrimaryBg : token.colorFillTertiary,
    '--chip-border': isMe && !readOnly ? token.colorPrimaryBorder : token.colorBorderSecondary,
    '--chip-text': readOnly ? token.colorTextSecondary : token.colorText,
    '--chip-clear': token.colorTextTertiary,
    '--chip-clear-hover': token.colorFillSecondary,
    '--chip-focus': token.colorPrimary,
  } as React.CSSProperties;
  const label = t('taskInfoTab.comments.assignedTo', {
    name,
    defaultValue: 'Assigned to {{name}}',
  });

  const avatar = busy ? (
    <LoadingOutlined className="comment-assignee-chip-busy" />
  ) : (
    <Avatar size={18} src={assignee.avatar_url || undefined}>
      {name?.charAt(0)?.toUpperCase()}
    </Avatar>
  );

  return (
    <span
      className={`comment-assignee-chip${readOnly ? ' is-readonly' : isMe ? ' is-me' : ''}`}
      style={style}
      data-testid="comment-assignee-chip"
    >
      <Tooltip
        title={name}
        placement={tooltipBelow ? 'bottom' : 'top'}
        // No vertical flip near the bottom edge when the tooltip has to stay below.
        autoAdjustOverflow={tooltipBelow ? { adjustX: 1, adjustY: 0 } : true}
      >
        {readOnly || !onOpen ? (
          <span className="comment-assignee-chip-main" aria-label={label} role="img">
            {avatar}
            <span className="comment-assignee-chip-name">{name}</span>
          </span>
        ) : (
          <button
            type="button"
            className="comment-assignee-chip-main"
            data-thread-focus="assignee"
            aria-label={`${label}. ${t('taskInfoTab.comments.changeAssignee', {
              defaultValue: 'Change assignee',
            })}`}
            onClick={onOpen}
          >
            {avatar}
            <span className="comment-assignee-chip-name">{name}</span>
          </button>
        )}
      </Tooltip>
      {!readOnly && onClear && (
        <button
          type="button"
          className="comment-assignee-chip-clear"
          aria-label={t('taskInfoTab.comments.removeAssignee', { defaultValue: 'Remove assignee' })}
          onClick={e => {
            e.stopPropagation();
            onClear();
          }}
        >
          <CloseOutlined style={{ fontSize: 8 }} />
        </button>
      )}
    </span>
  );
};

interface AssigneePickerProps {
  options: ICommentAssigneeOption[];
  selectedId?: string | null;
  currentUserId?: string;
  t: TFunction;
  onSelect: (assigneeId: string | null) => void;
  placement?: 'bottomLeft' | 'bottomRight' | 'topRight';
  disabled?: boolean;
  /** Custom trigger; defaults to the compact "Assign" button. */
  children?: React.ReactNode | ((isOpen: boolean) => React.ReactNode);
}

/** Popover listbox of project members with search, keyboard navigation and "Clear assignee". */
export const AssigneePicker = ({
  options,
  selectedId,
  currentUserId,
  t,
  onSelect,
  placement = 'bottomLeft',
  disabled,
  children,
}: AssigneePickerProps) => {
  const { token } = theme.useToken();
  const pickerVars = {
    '--tc-border': token.colorBorderSecondary,
    '--tc-hover': token.colorFillTertiary,
    '--tc-selected': token.colorPrimaryBg,
    '--tc-text': token.colorText,
    '--tc-text-secondary': token.colorTextSecondary,
  } as React.CSSProperties;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const triggerRef = useRef<HTMLSpanElement>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matches = options.filter(
      o => !q || o.name.toLowerCase().includes(q) || (o.email ?? '').toLowerCase().includes(q)
    );
    // Current user first
    return [...matches].sort(
      (a, b) => Number(b.id === currentUserId) - Number(a.id === currentUserId)
    );
  }, [options, query, currentUserId]);

  const close = (refocus = true) => {
    setOpen(false);
    setQuery('');
    setActiveIndex(0);
    if (refocus) {
      triggerRef.current?.querySelector<HTMLElement>('button')?.focus();
    }
  };

  // Escape closes only the picker, wherever the focus is: the thread view and the drawer stay.
  useCloseOnEscape(open, close);

  const choose = (id: string | null) => {
    close();
    onSelect(id);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex(i => Math.min(i + 1, filtered.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex(i => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const option = filtered[activeIndex];
      if (option) choose(option.id);
    }
  };

  const content = (
    <div className="comment-assignee-picker" style={pickerVars} onKeyDown={onKeyDown}>
      <Input
        size="small"
        autoFocus
        allowClear
        value={query}
        onChange={e => {
          setQuery(e.target.value);
          setActiveIndex(0);
        }}
        aria-label={t('taskInfoTab.comments.searchMembers', { defaultValue: 'Search members' })}
        placeholder={t('taskInfoTab.comments.searchMembers', { defaultValue: 'Search members' })}
      />
      <ul
        role="listbox"
        className="comment-assignee-picker-list"
        aria-label={t('taskInfoTab.comments.assign', { defaultValue: 'Assign' })}
      >
        {filtered.map((option, index) => {
          const isSelected = option.id === selectedId;
          return (
            <li
              key={option.id}
              role="option"
              aria-selected={isSelected}
              className={`comment-assignee-option${index === activeIndex ? ' is-active' : ''}${
                isSelected ? ' is-selected' : ''
              }`}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => choose(option.id)}
            >
              <Avatar size={24} src={option.avatar_url || undefined}>
                {option.name?.charAt(0)?.toUpperCase()}
              </Avatar>
              <span className="comment-assignee-option-text">
                <span className="comment-assignee-option-name">
                  {option.name}
                  {option.id === currentUserId &&
                    ` (${t('taskInfoTab.comments.you', { defaultValue: 'you' })})`}
                </span>
                {option.email && (
                  <span className="comment-assignee-option-email">{option.email}</span>
                )}
              </span>
              {isSelected && <CheckOutlined style={{ fontSize: 12 }} />}
            </li>
          );
        })}
      </ul>
      <div className="comment-assignee-picker-footer">
        <Button type="text" size="small" disabled={!selectedId} onClick={() => choose(null)}>
          {t('taskInfoTab.comments.clearAssignee', { defaultValue: 'Clear assignee' })}
        </Button>
      </div>
    </div>
  );

  return (
    <Popover
      open={open}
      onOpenChange={next => {
        if (!next) close(false);
        else if (!disabled) setOpen(true);
      }}
      trigger="click"
      placement={placement}
      content={content}
      destroyOnHidden
      overlayClassName="comment-assignee-popover"
    >
      <span ref={triggerRef}>
        {(typeof children === 'function' ? children(open) : children) ?? (
          <Button
            type="text"
            size="small"
            className="comment-action-btn"
            icon={<UserAddOutlined />}
            disabled={disabled}
            data-thread-focus="assignee"
          >
            {t('taskInfoTab.comments.assign', { defaultValue: 'Assign' })}
          </Button>
        )}
      </span>
    </Popover>
  );
};

interface ResolveCheckProps {
  t: TFunction;
  isResolved: boolean;
  busy?: CommentActionKind;
  /** Omitted for read-only viewers, who only see the resolved state. */
  onToggle?: () => void;
}

/** Header checkmark of a root comment: resolves an open thread and reopens a resolved one. */
export const ResolveCheck = ({ t, isResolved, busy, onToggle }: ResolveCheckProps) => {
  if (!onToggle) {
    if (!isResolved) return null;
    return (
      <span
        className="wl-comment-action comment-resolve-check is-resolved"
        role="img"
        aria-label={t('taskInfoTab.comments.resolved', { defaultValue: 'Resolved' })}
      >
        <CheckCircleFilled />
      </span>
    );
  }

  const isToggling = busy === 'resolve' || busy === 'reopen';
  const label =
    busy === 'resolve'
      ? t('taskInfoTab.comments.resolving', { defaultValue: 'Resolving…' })
      : busy === 'reopen'
        ? t('taskInfoTab.comments.reopening', { defaultValue: 'Reopening…' })
        : isResolved
          ? t('taskInfoTab.comments.reopen', { defaultValue: 'Reopen' })
          : t('taskInfoTab.comments.resolve', { defaultValue: 'Resolve' });

  return (
    <Tooltip title={label} {...HEADER_TOOLTIP_PROPS}>
      {/* aria-disabled rather than disabled, so keyboard focus stays here while saving. */}
      <button
        type="button"
        className={`wl-comment-action comment-resolve-check${isResolved ? ' is-resolved' : ''}`}
        aria-label={label}
        aria-disabled={busy ? true : undefined}
        aria-busy={isToggling || undefined}
        data-thread-focus="check"
        onClick={() => {
          if (!busy) onToggle();
        }}
      >
        {isToggling ? (
          <LoadingOutlined />
        ) : isResolved ? (
          <CheckCircleFilled />
        ) : (
          <CheckCircleOutlined />
        )}
      </button>
    </Tooltip>
  );
};

interface ThreadActionFeedbackProps {
  t: TFunction;
  actionState?: ICommentActionState;
  onRetry: () => void;
}

/** "Assigning…" status and the failure message with Retry for a thread action. */
export const ThreadActionFeedback = ({ t, actionState, onRetry }: ThreadActionFeedbackProps) => {
  const busy = actionState?.busy;
  const error = actionState?.error;
  if (busy !== 'assign' && !error) return null;

  const errorLabel =
    error === 'reopen'
      ? t('taskInfoTab.comments.reopenFailed', { defaultValue: "Couldn't reopen thread." })
      : error === 'assign'
        ? t('taskInfoTab.comments.assignFailed', { defaultValue: "Couldn't update assignee." })
        : t('taskInfoTab.comments.resolveFailed', { defaultValue: "Couldn't resolve thread." });

  return (
    <>
      {busy === 'assign' && (
        <span className="comment-action-status" role="status" aria-live="polite">
          {t('taskInfoTab.comments.assigning', { defaultValue: 'Assigning…' })}
        </span>
      )}
      {error && (
        <span className="comment-action-error" role="alert">
          {errorLabel}{' '}
          <button type="button" className="comment-action-retry" onClick={onRetry}>
            {t('taskInfoTab.comments.retry', { defaultValue: 'Retry' })}
          </button>
        </span>
      )}
    </>
  );
};

const MAX_SHOWN_COUNT = 99;
const MAX_PILL_AVATARS = 3;

/** A pluralized count label; counts above 99 read "99+". */
export const formatCount = (t: TFunction, key: string, count: number, defaultValue: string) => {
  const label = t(key, { count, defaultValue }) as string;
  return count > MAX_SHOWN_COUNT ? label.replace(String(count), `${MAX_SHOWN_COUNT}+`) : label;
};

/** The latest authors of a thread, one entry each, newest first. */
const latestAuthors = (replies: ITaskCommentViewModel[]) => {
  const authors = new Map<string, ITaskCommentViewModel>();
  for (let i = replies.length - 1; i >= 0 && authors.size < MAX_PILL_AVATARS; i--) {
    const reply = replies[i];
    const key = reply.user_id ?? reply.member_name ?? '';
    if (!authors.has(key)) authors.set(key, reply);
  }
  return [...authors.values()];
};

interface ThreadPillProps {
  t: TFunction;
  /** Ordered by creation time; never empty. */
  replies: ITaskCommentViewModel[];
  unreadCount: number;
  onOpen: (opener: HTMLElement) => void;
}

/** The collapsed replies of a thread in the feed; opens the thread view. */
export const ThreadPill = ({ t, replies, unreadCount, onOpen }: ThreadPillProps) => {
  const count = formatCount(
    t,
    'taskInfoTab.comments.replyCount',
    replies.length,
    '{{count}} replies'
  );
  const lastReply = t('taskInfoTab.comments.lastReply', {
    time: compactFromNow(replies[replies.length - 1].created_at ?? ''),
    defaultValue: 'Last reply {{time}}',
  }) as string;
  const unread =
    unreadCount > 0
      ? formatCount(t, 'taskInfoTab.comments.newCount', unreadCount, '{{count}} new')
      : '';
  const summary = [count, lastReply, unread].filter(Boolean).join(' · ');

  return (
    <button
      type="button"
      className="wl-thread-pill"
      data-testid="thread-pill"
      aria-label={t('taskInfoTab.comments.openThread', {
        summary,
        defaultValue: 'Open thread: {{summary}}',
        interpolation: { escapeValue: false },
      })}
      onClick={event => onOpen(event.currentTarget)}
    >
      <span className="wl-thread-pill-avatars" aria-hidden>
        {latestAuthors(replies).map(reply => (
          <Avatar key={reply.id} size={16} src={reply.avatar_url || undefined}>
            {reply.member_name?.charAt(0)?.toUpperCase()}
          </Avatar>
        ))}
      </span>
      <span className="wl-thread-pill-count">{count}</span>
      <span className="wl-thread-pill-last">· {lastReply}</span>
      {unread && <span className="wl-thread-pill-unread">● {unread}</span>}
    </button>
  );
};

/** Marks the first unread comment of a view. */
export const NewDivider = ({ t }: { t: TFunction }) => (
  <div className="wl-new-divider" data-testid="new-divider">
    <span>{t('taskInfoTab.comments.newDivider', { defaultValue: 'New' })}</span>
  </div>
);

/** Placeholder for a thread whose root comment is not in the list (e.g. 90-day history lock). */
export const OrphanPlaceholder = ({ t }: { t: TFunction }) => (
  <div className="comment-orphan-placeholder" role="note">
    <LockOutlined style={{ fontSize: 12 }} />
    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
      {t('taskInfoTab.comments.parentUnavailable', {
        defaultValue: 'Original comment is hidden by the 90-day history limit',
      })}
    </Typography.Text>
  </div>
);
