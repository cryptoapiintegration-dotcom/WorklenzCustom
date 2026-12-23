import { useMemo, useRef, useState } from 'react';
import { Avatar, Button, Input, Popover, Tooltip, Typography, theme } from '@/shared/antd-imports';
import {
  CheckCircleOutlined,
  CheckOutlined,
  CloseOutlined,
  LoadingOutlined,
  UndoOutlined,
  UserAddOutlined,
  RollbackOutlined,
  LockOutlined,
} from '@ant-design/icons';
import { TFunction } from 'i18next';
import { ITaskCommentAssignee } from '@/types/tasks/task-comments.types';

/** A selectable assignee; `id` is a users.id (what the API expects as assignee_id). */
export interface ICommentAssigneeOption {
  id: string;
  name: string;
  email?: string;
  avatar_url?: string;
}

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
}

/** Compact assignee badge; the name button opens the picker, the ✕ clears the assignee. */
export const AssigneeChip = ({ assignee, t, isMe, onOpen, onClear, readOnly }: AssigneeChipProps) => {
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

  return (
    <span
      className={`comment-assignee-chip${readOnly ? ' is-readonly' : ''}`}
      style={style}
      data-testid="comment-assignee-chip"
    >
      <Tooltip title={name}>
        {readOnly || !onOpen ? (
          <span className="comment-assignee-chip-main" aria-label={label} role="img">
            <Avatar size={18} src={assignee.avatar_url || undefined}>
              {name?.charAt(0)?.toUpperCase()}
            </Avatar>
            <span className="comment-assignee-chip-name">{name}</span>
          </span>
        ) : (
          <button
            type="button"
            className="comment-assignee-chip-main"
            aria-label={`${label}. ${t('taskInfoTab.comments.changeAssignee', {
              defaultValue: 'Change assignee',
            })}`}
            onClick={onOpen}
          >
            <Avatar size={18} src={assignee.avatar_url || undefined}>
              {name?.charAt(0)?.toUpperCase()}
            </Avatar>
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
  placement?: 'bottomLeft' | 'topRight';
  disabled?: boolean;
  /** Custom trigger; defaults to the compact "Assign" button. */
  children?: React.ReactNode;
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
    return [...matches].sort((a, b) => Number(b.id === currentUserId) - Number(a.id === currentUserId));
  }, [options, query, currentUserId]);

  const close = (refocus = true) => {
    setOpen(false);
    setQuery('');
    setActiveIndex(0);
    if (refocus) {
      triggerRef.current?.querySelector<HTMLElement>('button')?.focus();
    }
  };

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
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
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
                {option.email && <span className="comment-assignee-option-email">{option.email}</span>}
              </span>
              {isSelected && <CheckOutlined style={{ fontSize: 12 }} />}
            </li>
          );
        })}
      </ul>
      <div className="comment-assignee-picker-footer">
        <Button
          type="text"
          size="small"
          disabled={!selectedId}
          onClick={() => choose(null)}
        >
          {t('taskInfoTab.comments.clearAssignee', { defaultValue: 'Clear assignee' })}
        </Button>
      </div>
    </div>
  );

  return (
    <Popover
      open={open}
      onOpenChange={next => (next ? setOpen(true) : close(false))}
      trigger="click"
      placement={placement}
      content={content}
      destroyTooltipOnHide
      overlayClassName="comment-assignee-popover"
    >
      <span ref={triggerRef}>
        {children ?? (
          <Button
            type="text"
            size="small"
            className="comment-action-btn"
            icon={<UserAddOutlined />}
            disabled={disabled}
          >
            {t('taskInfoTab.comments.assign', { defaultValue: 'Assign' })}
          </Button>
        )}
      </span>
    </Popover>
  );
};

interface ThreadActionRowProps {
  t: TFunction;
  canReply: boolean;
  canResolve: boolean;
  isResolved: boolean;
  isOwn: boolean;
  actionState?: ICommentActionState;
  assignee?: ITaskCommentAssignee | null;
  pickerOptions: ICommentAssigneeOption[];
  currentUserId?: string;
  onReply: () => void;
  onResolve: () => void;
  onReopen: () => void;
  onAssign: (assigneeId: string | null) => void;
  onRetry: () => void;
}

/** Reply · Resolve/Reopen · Assign/assignee chip, shown under every root comment. */
export const ThreadActionRow = ({
  t,
  canReply,
  canResolve,
  isResolved,
  isOwn,
  actionState,
  assignee,
  pickerOptions,
  currentUserId,
  onReply,
  onResolve,
  onReopen,
  onAssign,
  onRetry,
}: ThreadActionRowProps) => {
  const busy = actionState?.busy;
  const error = actionState?.error;
  const busyLabel =
    busy === 'resolve'
      ? t('taskInfoTab.comments.resolving', { defaultValue: 'Resolving…' })
      : busy === 'reopen'
        ? t('taskInfoTab.comments.reopening', { defaultValue: 'Reopening…' })
        : busy === 'assign'
          ? t('taskInfoTab.comments.assigning', { defaultValue: 'Assigning…' })
          : '';
  const errorLabel =
    error === 'reopen'
      ? t('taskInfoTab.comments.reopenFailed', { defaultValue: "Couldn't reopen thread." })
      : error === 'assign'
        ? t('taskInfoTab.comments.assignFailed', { defaultValue: "Couldn't update assignee." })
        : t('taskInfoTab.comments.resolveFailed', { defaultValue: "Couldn't resolve thread." });

  return (
    <div
      className={`comment-thread-actions${isOwn ? ' is-own' : ''}`}
      aria-busy={busy ? true : undefined}
    >
      {canReply && !isResolved && (
        <Button
          type="text"
          size="small"
          className="comment-action-btn"
          icon={<RollbackOutlined />}
          disabled={Boolean(busy)}
          onClick={onReply}
        >
          {t('taskInfoTab.comments.reply', { defaultValue: 'Reply' })}
        </Button>
      )}
      {canResolve &&
        (isResolved ? (
          <Button
            type="text"
            size="small"
            className="comment-action-btn"
            icon={busy === 'reopen' ? <LoadingOutlined spin /> : <UndoOutlined />}
            disabled={Boolean(busy)}
            onClick={onReopen}
          >
            {busy === 'reopen' ? busyLabel : t('taskInfoTab.comments.reopen', { defaultValue: 'Reopen' })}
          </Button>
        ) : (
          <Button
            type="text"
            size="small"
            className="comment-action-btn"
            icon={busy === 'resolve' ? <LoadingOutlined spin /> : <CheckCircleOutlined />}
            disabled={Boolean(busy)}
            onClick={onResolve}
          >
            {busy === 'resolve'
              ? busyLabel
              : t('taskInfoTab.comments.resolve', { defaultValue: 'Resolve' })}
          </Button>
        ))}
      {assignee && isResolved && (
        <AssigneeChip assignee={assignee} t={t} readOnly />
      )}
      {canResolve && !isResolved && (
        <AssigneePicker
          options={pickerOptions}
          selectedId={assignee?.id}
          currentUserId={currentUserId}
          t={t}
          onSelect={onAssign}
          disabled={Boolean(busy)}
        >
          {assignee ? (
            <AssigneeChip
              assignee={assignee}
              t={t}
              isMe={assignee.id === currentUserId}
              onOpen={() => undefined}
              onClear={() => onAssign(null)}
            />
          ) : undefined}
        </AssigneePicker>
      )}
      {assignee && !canResolve && !isResolved && <AssigneeChip assignee={assignee} t={t} readOnly />}
      {busy === 'assign' && (
        <span className="comment-action-status" role="status" aria-live="polite">
          {busyLabel}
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
    </div>
  );
};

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
