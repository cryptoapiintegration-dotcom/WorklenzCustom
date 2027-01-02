import {
  useState,
  useEffect,
  useLayoutEffect,
  useRef,
  useCallback,
  useMemo,
  useContext,
} from 'react';
import { createPortal } from 'react-dom';
import {
  Skeleton,
  Tooltip,
  Popconfirm,
  Button,
  Popover,
  message,
  Typography,
  theme,
} from '@/shared/antd-imports';
import {
  EditOutlined,
  DeleteOutlined,
  LinkOutlined,
  RollbackOutlined,
  UserAddOutlined,
  LoadingOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';

import {
  ITaskComment,
  ITaskCommentViewModel,
  ReactionType,
} from '@/types/tasks/task-comments.types';
import taskCommentsApiService from '@/api/tasks/task-comments.api.service';
import { useAuthService } from '@/hooks/useAuth';
import logger from '@/utils/errorLogger';
import './task-comments.css';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { getAllProjectMembers } from '@/features/projects/singleProject/members/projectMembersSlice';
import { setCommentThread, setTargetCommentId } from '@/features/task-drawer/task-drawer.slice';

import { updateTaskCounts } from '@/features/task-management/task-management.slice';
import { themeWiseColor } from '@/utils/themeWiseColor';
import { colors } from '@/styles/colors';
import AttachmentsGrid from '../attachments/attachments-grid';
import { TFunction } from 'i18next';
import { formatDate } from '@/utils/dateUtils';
import { sanitizeCommentContent } from '@/utils/sanitizeInput';
import { formatCommentContent } from './commentContentUtils';
import CommentItem from './comment-item';
import { QUOTE_AUTHOR_SELECTOR, markDeletedQuotes, quotedCommentId } from '../quote/quote-utils';
import { buildCommentThreads, ICommentThread } from './comment-threads';
import {
  AssigneeChip,
  AssigneePicker,
  CommentActionKind,
  CommentIconButton,
  ICommentActionState,
  ICommentAssigneeOption,
  NewDivider,
  OrphanPlaceholder,
  ResolveCheck,
  ThreadActionFeedback,
  ThreadPill,
  formatCount,
} from './comment-thread-parts';
import TaskCommentThreadView from './task-comment-thread-view';
import { CommentThreadHostContext } from './comment-thread-host';
import { IReadBatch, useCommentReadMarking } from './use-comment-read-marking';
import { useCloseOnEscape } from '@/hooks/useCloseOnEscape';
import { REACTION_CONFIGS, getReactionEmoji, toReactionType } from '@/shared/reaction-config';
import EmojiPickerButton, {
  EMOJI_PICKER_SELECTOR,
} from '@/components/common/emoji-picker/emoji-picker-button';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { hasBusinessFeatureAccess } from '@/utils/subscription-utils';
import { teamMembersApiService } from '@/api/team-members/teamMembers.api.service';
import { ITeamMember } from '@/types/teamMembers/teamMember.types';
import {
  RichCommentEditor,
  RichCommentChange,
  MentionMemberOption,
  getRichCommentCssVars,
} from '@/components/common/rich-comment-editor';
import '../info-tab-footer.css';
import { useAppSumoTracking } from '@/hooks/useAppSumoTracking';
import { AppSumoUpsellEvents } from '@/types/mixpanel-events.types';
import { useSocket } from '@/socket/socketContext';
import { SocketEvents } from '@/shared/socket-events';

// Helper function to format date for time separators
const formatDateForSeparator = (date: string, t?: TFunction) => {
  const today = dayjs();
  const commentDate = dayjs(date);

  if (commentDate.isSame(today, 'day')) {
    return t ? t('today', { defaultValue: 'Today' }) : 'Today';
  } else if (commentDate.isSame(today.subtract(1, 'day'), 'day')) {
    return t ? t('yesterday', { defaultValue: 'Yesterday' }) : 'Yesterday';
  } else {
    return formatDate(commentDate, 'LL');
  }
};

/**
 * Checks whether two ISO date strings fall on different calendar days.
 *
 * @param date1 - First ISO date string
 * @param date2 - Second ISO date string
 * @returns True if the dates are on different days, false otherwise
 */
const isDifferentDay = (date1: string, date2: string) => {
  return !dayjs(date1).isSame(dayjs(date2), 'day');
};

const ACTION_ERROR_TIMEOUT_MS = 8000;

const omitKey = <T,>(record: Record<string, T>, key: string): Record<string, T> => {
  const next = { ...record };
  delete next[key];
  return next;
};

/**
 * Renders the task comments thread in the task drawer, displaying existing comments,
 * attachments, reactions, live updates, and inline editing via the rich comment editor.
 *
 * @param props - Task ID, translation function, and guest flag
 * @returns The rendered task comments component
 */
const TaskComments = ({
  taskId,
  t,
  isGuest = false,
}: {
  taskId?: string;
  t: TFunction;
  isGuest?: boolean;
}) => {
  const [loading, setLoading] = useState(true);
  const [comments, setComments] = useState<ITaskCommentViewModel[]>([]);
  const commentsViewRef = useRef<HTMLDivElement | null>(null);
  const auth = useAuthService();
  const { token } = theme.useToken();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const renderedCssVars = useMemo(
    () => getRichCommentCssVars(token, themeMode),
    [token, themeMode]
  );
  const currentSession = auth.getCurrentSession();
  const currentUserId = currentSession?.id;
  const teamMemberId = currentSession?.team_member_id;
  const hasBusinessAccess = hasBusinessFeatureAccess(currentSession);
  const { trackAppSumoEvent } = useAppSumoTracking();
  const isAppSumoUser = String(currentSession?.subscription_type || '')
    .toLowerCase()
    .includes('appsumo');
  const { targetCommentId, commentThread } = useAppSelector(state => state.taskDrawerReducer);
  const activeRootId = commentThread?.rootId ?? null;
  const threadHost = useContext(CommentThreadHostContext);
  const dispatch = useAppDispatch();
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(null);
  // The action bar stays visible while its emoji picker is open.
  const [pickerCommentId, setPickerCommentId] = useState<string | null>(null);
  const { socket } = useSocket();

  // Inline-edit state
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  // Comment whose delete confirmation is open: its hover bar stays visible meanwhile.
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  // Off once the view changes: an editor that comes back with its view must not take the focus.
  const [isEditFocusWanted, setEditFocusWanted] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const isSavingEditRef = useRef(false);
  const [editSelectedMembers, setEditSelectedMembers] = useState<
    { team_member_id: string; name: string }[]
  >([]);
  const [editingInitialMentions, setEditingInitialMentions] = useState<MentionMemberOption[]>([]);

  // Thread view
  const threadViewRef = useRef<HTMLDivElement>(null);
  const [feedElement, setFeedElement] = useState<HTMLDivElement | null>(null);
  const [repliesElement, setRepliesElement] = useState<HTMLDivElement | null>(null);
  const [pinnedRootElement, setPinnedRootElement] = useState<HTMLDivElement | null>(null);
  // Where Back returns to.
  const returnRef = useRef<{ taskId?: string; scrollTop: number; opener: HTMLElement | null }>({
    scrollTop: 0,
    opener: null,
  });

  // Comments marked read while this task is open. Their dots stay until their view is left.
  const [readIds, setReadIds] = useState<ReadonlySet<string>>(() => new Set());

  const [actionStates, setActionStates] = useState<Record<string, ICommentActionState>>({});
  const retryActionsRef = useRef<Record<string, () => void>>({});
  // Thread whose control should get focus back once its action settles.
  const pendingFocusRef = useRef<{ threadId: string; kind: CommentActionKind } | null>(null);

  // Members for mention dropdown (shared with edit input)
  const [members, setMembers] = useState<ITeamMember[]>([]);
  const { projectId } = useAppSelector(state => state.projectReducer);
  const projectMembersList = useAppSelector(
    state => state.projectMemberReducer?.currentMembersList
  );
  const activeTaskIdRef = useRef(taskId);
  activeTaskIdRef.current = taskId;

  const mentionMemberOptions: MentionMemberOption[] = useMemo(() => {
    const seen = new Set<string>();
    const merged: MentionMemberOption[] = [];

    for (const m of members) {
      const id = (m as { team_member_id?: string }).team_member_id || m.id;
      if (!id || !m.name || seen.has(id)) continue;
      seen.add(id);
      merged.push({ id, name: m.name, avatar_url: (m as { avatar_url?: string }).avatar_url });
    }

    const projectMembers = Array.isArray(projectMembersList) ? projectMembersList : [];
    for (const m of projectMembers) {
      const id = (m as { team_member_id?: string }).team_member_id || (m as { id?: string }).id;
      if (!id || !m.name || seen.has(id)) continue;
      seen.add(id);
      merged.push({ id, name: m.name, avatar_url: (m as { avatar_url?: string }).avatar_url });
    }

    return merged;
  }, [members, projectMembersList]);

  const editMentionMemberOptions: MentionMemberOption[] = useMemo(() => {
    const seen = new Set<string>();
    const merged: MentionMemberOption[] = [];
    for (const m of mentionMemberOptions) {
      if (!m.id || seen.has(m.id)) continue;
      seen.add(m.id);
      merged.push(m);
    }
    for (const m of editingInitialMentions) {
      if (!m.id || seen.has(m.id)) continue;
      seen.add(m.id);
      merged.push(m);
    }
    return merged;
  }, [mentionMemberOptions, editingInitialMentions]);

  useEffect(() => {
    setEditingCommentId(null);
    setConfirmingDeleteId(null);
    setEditContent('');
    setEditSelectedMembers([]);
    setEditingInitialMentions([]);
    setEditLoading(false);
    isSavingEditRef.current = false;
    setActionStates({});
    setReadIds(new Set());
    pendingFocusRef.current = null;
  }, [taskId, currentUserId]);

  useEffect(() => {
    if (!projectId) return;
    void dispatch(getAllProjectMembers(projectId));
    teamMembersApiService
      .get(1, 1000, null, null, null, true)
      .then(res => {
        if (res.done) {
          setMembers((res.body.data ?? []).filter(m => !m.pending_invitation) as ITeamMember[]);
        }
      })
      .catch(e => logger.error('Failed to fetch members for edit mentions', e));
  }, [projectId, dispatch]);

  const getComments = useCallback(
    async (showLoading = true) => {
      if (!taskId) return;

      try {
        if (showLoading) {
          setLoading(true);
        }

        const res = await taskCommentsApiService.getByTaskId(taskId);
        if (res.done) {
          // Some comments can come back as multiple rows sharing the same id
          // (e.g. if a backend join fans out per-attachment). Merge by id so
          // React never sees two elements with the same key.
          const byId = new Map<string, ITaskCommentViewModel>();
          for (const row of res.body) {
            const existing = byId.get(row.id!);
            if (!existing) {
              byId.set(row.id!, {
                ...row,
                attachments: row.attachments ? [...row.attachments] : [],
              });
            } else if (row.attachments?.length) {
              const existingIds = new Set(existing.attachments?.map(a => a.id));
              for (const att of row.attachments) {
                if (!existingIds.has(att.id)) existing.attachments!.push(att);
              }
            }
          }

          const sortedComments = Array.from(byId.values()).sort((a, b) => {
            return dayjs(a.created_at).isBefore(dayjs(b.created_at)) ? -1 : 1;
          });

          // Process content for display but preserve task_id from response
          sortedComments.forEach(comment => {
            if (comment.content) {
              comment.raw_content = comment.content;
              // The read API returns mentions as { user_name, user_email }.
              const mentions = comment.mentions as
                { user_name?: string; name?: string }[] | undefined;
              comment.content = formatCommentContent(comment.content, {
                mentionNames: mentions?.map(m => m.user_name || m.name || '').filter(Boolean),
              });
            }
            if (!comment.task_id) {
              comment.task_id = taskId;
            }
          });

          setComments(sortedComments);

          dispatch(
            updateTaskCounts({
              taskId,
              counts: {
                // Don't count soft-deleted comments
                comments_count: sortedComments.filter(c => !c.is_deleted).length,
              },
            })
          );
        }

        setLoading(false);
      } catch (e) {
        logger.error('Error fetching comments', e);
        setLoading(false);
      }
    },
    [taskId, dispatch]
  );

  useEffect(() => {
    if (taskId) {
      getComments();
    }

    return () => {
      setComments([]);
    };
  }, [taskId, getComments]);

  const scrollIntoView = useCallback(() => {
    commentsViewRef.current?.scrollIntoView();
  }, []);

  useEffect(() => {
    const handleCommentCreate = (event: Event) => {
      getComments(false);
      // A reply scrolls its thread view; the feed stays where it was.
      if (!(event as CustomEvent).detail?.parentCommentId) scrollIntoView();
    };

    const handleCommentUpdate = () => {
      getComments(false);
    };

    document.addEventListener('task-comment-create', handleCommentCreate);
    document.addEventListener('task-comment-update', handleCommentUpdate);

    return () => {
      document.removeEventListener('task-comment-create', handleCommentCreate);
      document.removeEventListener('task-comment-update', handleCommentUpdate);
    };
  }, [taskId, getComments, scrollIntoView]);

  // Real-time sync for other members viewing the same task (Inbox / Project Updates pattern)
  useEffect(() => {
    if (!socket || !taskId) return;

    const handleCommentsUpdated = (data: string | { task_id?: string }) => {
      const updatedTaskId = typeof data === 'string' ? data : data?.task_id;
      if (!updatedTaskId || updatedTaskId !== taskId) return;
      getComments(false);
    };

    socket.on(SocketEvents.TASK_COMMENTS_UPDATED.toString(), handleCommentsUpdated);

    return () => {
      socket.off(SocketEvents.TASK_COMMENTS_UPDATED.toString(), handleCommentsUpdated);
    };
  }, [socket, taskId, getComments]);

  const canEdit = (userId?: string) => {
    if (!userId) return false;
    return userId === currentUserId;
  };

  // Scroll to and highlight the target comment from a notification click.
  // Uses a polling approach so it works regardless of when comments finish rendering.
  useEffect(() => {
    if (!targetCommentId) return;
    if (loading) return;

    let attempts = 0;
    const maxAttempts = 20;
    let rafId: number;
    let timerId: ReturnType<typeof setTimeout>;

    const tryScroll = () => {
      attempts++;
      const el = document.getElementById(`comment-${targetCommentId}`);

      if (el) {
        const scrollContainer = el.closest<HTMLElement>(
          '[data-comment-scroller], .ant-drawer-body'
        );
        if (scrollContainer) {
          // Not el.offsetTop: for a reply it is measured from its thread, not from the drawer body.
          const top =
            el.getBoundingClientRect().top -
            scrollContainer.getBoundingClientRect().top +
            scrollContainer.scrollTop;
          const offset = top - scrollContainer.clientHeight / 2 + el.clientHeight / 2;
          scrollContainer.scrollTo({ top: offset, behavior: 'smooth' });
        } else {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        setHighlightedCommentId(targetCommentId);

        timerId = setTimeout(() => {
          setHighlightedCommentId(null);
          dispatch(setTargetCommentId(null));
        }, 2500);
        return;
      }

      if (attempts < maxAttempts) {
        timerId = setTimeout(() => {
          rafId = requestAnimationFrame(tryScroll);
        }, 100);
      } else {
        // Comment truly isn't there (deleted, or comments list came back empty) — clear silently
        dispatch(setTargetCommentId(null));
      }
    };

    timerId = setTimeout(() => {
      rafId = requestAnimationFrame(tryScroll);
    }, 300);

    return () => {
      clearTimeout(timerId);
      cancelAnimationFrame(rafId);
    };
  }, [targetCommentId, loading, dispatch]);

  // ─── Copy Comment Link ────────────────────────────────────────────────────

  const copyCommentLink = async (commentId?: string) => {
    if (!commentId) return;

    try {
      const commentLink = `${window.location.origin}/worklenz/c/${commentId}`;

      await navigator.clipboard.writeText(commentLink);
      message.success(
        t('taskInfoTab.comments.linkCopied', {
          defaultValue: 'Comment link copied',
        })
      );
    } catch (error) {
      logger.error('Error copying comment link', error);
      message.error(
        t('taskInfoTab.comments.linkCopyFailed', {
          defaultValue: 'Failed to copy link',
        })
      );
    }
  };

  // ─── Reactions ────────────────────────────────────────────────────────────

  const handleReactionClick = async (item: ITaskCommentViewModel, reactionType: ReactionType) => {
    if (!item.id || !taskId) return;

    try {
      const res = await taskCommentsApiService.updateReaction(item.id, {
        reaction_type: reactionType,
        task_id: taskId,
      });
      if (res.done) {
        getComments(false);
        document.dispatchEvent(new Event('task-comment-update'));
      }
    } catch (e) {
      logger.error('Error updating reaction', e);
    }
  };

  const hasUserReacted = (item: ITaskCommentViewModel, reactionType: ReactionType): boolean => {
    if (!teamMemberId || !item?.reactions) return false;
    return item.reactions[reactionType]?.reacted_member_ids?.includes(teamMemberId) || false;
  };

  /** The emoji of the current user's own reaction, to mark it in the picker. */
  const getOwnReactionEmoji = (item: ITaskCommentViewModel): string | undefined => {
    const own = Object.keys(item.reactions ?? {}).find(type => hasUserReacted(item, type));
    return own === undefined ? undefined : getReactionEmoji(own);
  };

  const renderReactionPicker = (
    item: ITaskCommentViewModel,
    className: string,
    onOpenChange?: (open: boolean) => void
  ) => (
    <EmojiPickerButton
      className={className}
      label={t('common:emoji.addReaction', { defaultValue: 'Add reaction' })}
      selected={getOwnReactionEmoji(item)}
      onOpenChange={onOpenChange}
      onSelect={emoji => handleReactionClick(item, toReactionType(emoji))}
    />
  );

  const getExistingReactions = (item: ITaskCommentViewModel) => {
    if (!item.reactions) return [];
    return Object.entries(item.reactions)
      .filter(([_, details]) => details.count > 0)
      .map(([type, details]) => ({
        type,
        emoji: getReactionEmoji(type),
        count: details.count,
        members: details.reacted_members || [],
        isUserReacted: hasUserReacted(item, type),
      }));
  };

  // ─── Delete ───────────────────────────────────────────────────────────────

  const deleteComment = async (id?: string) => {
    if (!taskId || !id) return;

    try {
      const res = await taskCommentsApiService.delete(id, taskId);
      if (res.done) {
        await getComments(false);
      }
    } catch (e) {
      logger.error('Error deleting comment', e);
    }
  };

  // ─── Edit ─────────────────────────────────────────────────────────────────

  /** Opens the inline editor with the comment's HTML and preserves existing mentions. */
  const startEdit = (item: ITaskCommentViewModel) => {
    setEditingCommentId(item.id || null);
    setEditFocusWanted(true);
    setEditContent(formatCommentContent(item.raw_content ?? '', { forEditor: true }));
    const rawMentions = (
      item as {
        mentions?: Array<{
          team_member_id?: string;
          user_id?: string;
          user_name?: string;
          name?: string;
        }>;
      }
    ).mentions;
    const existingMentions = (rawMentions ?? [])
      .map(m => ({
        team_member_id: m.team_member_id || m.user_id || '',
        name: m.user_name || m.name || '',
      }))
      .filter(m => m.team_member_id && m.name);
    setEditSelectedMembers(existingMentions);
    setEditingInitialMentions(existingMentions.map(m => ({ id: m.team_member_id, name: m.name })));
  };

  const cancelEdit = () => {
    setEditingCommentId(null);
    setEditContent('');
    setEditSelectedMembers([]);
    setEditingInitialMentions([]);
  };

  /**
   * Saves changed comment HTML with mentions deduplicated by team member ID.
   * Missing IDs or blank content are ignored; unchanged content closes the editor.
   * Success refreshes comments and dispatches task-comment-update. Request errors
   * are caught and shown as messages, leaving the editor open for retry.
   */
  const saveEdit = async (item: ITaskCommentViewModel) => {
    if (isSavingEditRef.current) return;
    const resolvedTaskId = item.task_id || taskId;

    if (!item.id || !resolvedTaskId || !editContent.trim()) return;

    const originalContent = formatCommentContent(item.raw_content ?? '', { forEditor: true });
    if (editContent.trim() === originalContent.trim()) {
      cancelEdit();
      return;
    }

    isSavingEditRef.current = true;
    try {
      setEditLoading(true);

      // Deduplicate mentions by team_member_id
      const uniqueMentions = Array.from(
        new Map(editSelectedMembers.map(m => [m.team_member_id, m])).values()
      );

      const res = await taskCommentsApiService.update(item.id, {
        task_id: resolvedTaskId,
        content: editContent,
        mentions: uniqueMentions,
      } as ITaskComment);

      if (activeTaskIdRef.current !== resolvedTaskId) {
        return;
      }

      if (res.done) {
        setEditingCommentId(null);
        setEditContent('');
        setEditSelectedMembers([]);
        setEditingInitialMentions([]);
        getComments(false);
        document.dispatchEvent(
          new CustomEvent('task-comment-update', {
            detail: { taskId: resolvedTaskId },
          })
        );
      } else {
        message.error(
          res.message ||
            t('taskInfoTab.comments.saveCommentError', {
              defaultValue: 'Failed to save comment. Please try again.',
            })
        );
      }
    } catch (e) {
      if (activeTaskIdRef.current !== resolvedTaskId) {
        return;
      }
      logger.error('Error updating comment', e);
      message.error(
        t('taskInfoTab.comments.saveCommentError', {
          defaultValue: 'Failed to save comment. Please try again.',
        })
      );
    } finally {
      if (activeTaskIdRef.current === resolvedTaskId) {
        isSavingEditRef.current = false;
        setEditLoading(false);
      }
    }
  };

  // ─── Delete Attachment ────────────────────────────────────────────────────

  const deleteAttachment = async (attachmentId: string) => {
    if (!attachmentId || !taskId) return;

    try {
      const res = await taskCommentsApiService.deleteAttachment(attachmentId, taskId);
      if (res.done) {
        await getComments(false);
        document.dispatchEvent(
          new CustomEvent('task-comment-update', {
            detail: { taskId },
          })
        );
      }
    } catch (e) {
      logger.error('Error deleting attachment', e);
    }
  };

  const renderTimeSeparator = (date: string) => (
    <div className="comment-time-separator">
      <span>{formatDateForSeparator(date, t)}</span>
    </div>
  );

  const isCurrentUser = (userId?: string) => {
    return userId === currentUserId;
  };

  const ninetyDaysAgo = Date.now() - 90 * 24 * 60 * 60 * 1000;
  const visibleComments = hasBusinessAccess
    ? comments
    : comments.filter(comment => {
        if (!comment.created_at) return true;
        return new Date(comment.created_at).getTime() >= ninetyDaysAgo;
      });
  const lockedCommentsCount = hasBusinessAccess ? 0 : comments.length - visibleComments.length;

  // WhatsApp-style: only the last non-deleted comment sent by the current user is editable
  const lastOwnCommentId = useMemo(() => {
    for (let i = visibleComments.length - 1; i >= 0; i--) {
      const c = visibleComments[i];
      if (c.user_id === currentUserId && !c.is_deleted) {
        return c.id;
      }
    }
    return null;
  }, [visibleComments, currentUserId]);
  const [isHistoryPopoverOpen, setIsHistoryPopoverOpen] = useState(false);

  // ─── Threads: reply / assign / resolve / reopen ──────────────────────────

  const assigneeOptions: ICommentAssigneeOption[] = useMemo(() => {
    const seen = new Set<string>();
    const list: ICommentAssigneeOption[] = [];
    const source = Array.isArray(projectMembersList) ? projectMembersList : [];
    for (const m of source) {
      const userId = (m as { user_id?: string }).user_id;
      if (!userId || !m.name || seen.has(userId)) continue;
      seen.add(userId);
      list.push({
        id: userId,
        name: m.name,
        email: (m as { email?: string }).email,
        avatar_url: (m as { avatar_url?: string }).avatar_url,
      });
    }
    return list;
  }, [projectMembersList]);

  const setActionState = useCallback((id: string, state: ICommentActionState | null) => {
    setActionStates(prev => {
      const next = { ...prev };
      if (state) next[id] = state;
      else delete next[id];
      return next;
    });
  }, []);

  /** Shows the inline action error; it clears itself after 8 s (or on the next action). */
  const showActionError = useCallback(
    (id: string, kind: CommentActionKind) => {
      setActionState(id, { error: kind });
      setTimeout(() => {
        setActionStates(prev => (prev[id]?.error === kind ? omitKey(prev, id) : prev));
      }, ACTION_ERROR_TIMEOUT_MS);
    },
    [setActionState]
  );

  const refreshAfterMutation = useCallback(async () => {
    await getComments(false);
    document.dispatchEvent(new CustomEvent('task-comment-update', { detail: { taskId } }));
  }, [getComments, taskId]);

  /** The thread in the view that is shown: the thread view, else the feed. */
  const findThreadElement = (threadId: string) =>
    threadViewRef.current?.dataset.threadId === threadId
      ? threadViewRef.current
      : commentsViewRef.current?.querySelector(`[data-thread-id="${threadId}"]`);

  /** Runs a PATCH action with busy/error state; failures keep the thread unchanged and offer Retry. */
  const runThreadAction = useCallback(
    async (
      commentId: string,
      kind: CommentActionKind,
      request: () => Promise<{ done: boolean; message?: string }>
    ) => {
      const execute = async () => {
        const threadEl = findThreadElement(commentId);
        const active = document.activeElement;
        if (threadEl && (active === document.body || threadEl.contains(active))) {
          pendingFocusRef.current = { threadId: commentId, kind };
        }
        setActionState(commentId, { busy: kind });
        try {
          const res = await request();
          if (activeTaskIdRef.current !== taskId) return;
          if (res.done) {
            delete retryActionsRef.current[commentId];
            // Stay busy until the new state is loaded, so the old glyph does not flash back.
            await refreshAfterMutation();
            if (activeTaskIdRef.current !== taskId) return;
            setActionState(commentId, null);
          } else {
            showActionError(commentId, kind);
          }
        } catch (e) {
          logger.error(`Error during comment ${kind}`, e);
          if (activeTaskIdRef.current !== taskId) return;
          showActionError(commentId, kind);
        }
      };
      retryActionsRef.current[commentId] = execute;
      await execute();
    },
    [taskId, setActionState, refreshAfterMutation]
  );

  // An (un)assign swaps the Assign button and the assignee chip, and a failed action can leave
  // focus on the body. Put it back on the matching control unless the user moved on.
  useLayoutEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending || actionStates[pending.threadId]?.busy) return;
    pendingFocusRef.current = null;
    const threadEl = findThreadElement(pending.threadId);
    const active = document.activeElement;
    if (!threadEl || (active !== document.body && !threadEl.contains(active))) return;
    const selector =
      pending.kind === 'assign' ? '[data-thread-focus="assignee"]' : '[data-thread-focus="check"]';
    threadEl.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true });
  }, [comments, actionStates]);

  const resolveThread = (rootId: string) =>
    runThreadAction(rootId, 'resolve', () => taskCommentsApiService.resolve(rootId));
  const reopenThread = (rootId: string) =>
    runThreadAction(rootId, 'reopen', () => taskCommentsApiService.reopen(rootId));
  const assignComment = (commentId: string, assigneeId: string | null) =>
    runThreadAction(commentId, 'assign', () =>
      taskCommentsApiService.assign(commentId, assigneeId)
    );

  const canMutateThreads = !isGuest;

  /** Floating reactions / copy link / edit / delete bar; hidden while editing and once deleted. */
  const renderHoverBar = (item: ITaskCommentViewModel) => {
    if (editingCommentId === item.id || item.is_deleted === true) return null;
    const isUserComment = isCurrentUser(item.user_id);
    const isConfirmingDelete = confirmingDeleteId !== null && confirmingDeleteId === item.id;

    return (
      <div
        className={`comment-hover-bar theme-${themeMode}${isConfirmingDelete ? ' is-pinned' : ''}${
          pickerCommentId === item.id ? ' is-picker-open' : ''
        }`}
        // A mouse click must not leave focus in the bar, or :focus-within would hold it open, nor
        // in the delete confirmation, which takes the focus with it when it closes.
        // React also sends the events of the emoji picker's popover here; those keep their default,
        // or the search field could not be clicked.
        onMouseDown={event => {
          if (!(event.target as Element).closest(EMOJI_PICKER_SELECTOR)) event.preventDefault();
        }}
      >
        {/* Quick emoji reactions */}
        <div className="quick-reactions">
          {REACTION_CONFIGS.slice(0, 6).map(config => (
            <Tooltip
              key={config.type}
              title={t(`reactions.${config.type}`, {
                defaultValue: config.label,
              })}
            >
              <button
                type="button"
                className={`quick-emoji${hasUserReacted(item, config.type) ? ' reacted-emoji' : ''}`}
                aria-label={t(`reactions.${config.type}`, { defaultValue: config.label })}
                aria-pressed={hasUserReacted(item, config.type)}
                onClick={() => handleReactionClick(item, config.type)}
              >
                {config.emoji}
              </button>
            </Tooltip>
          ))}
        </div>

        {renderReactionPicker(item, 'hover-action-btn comment-add-reaction', open =>
          setPickerCommentId(open ? (item.id ?? null) : null)
        )}

        {/* Copy Link Button */}
        <div className={`hover-divider theme-${themeMode}`} />
        <Tooltip
          title={t('taskInfoTab.comments.copyLink', {
            defaultValue: 'Copy Link',
          })}
        >
          <Button
            type="text"
            size="small"
            icon={<LinkOutlined />}
            className="hover-action-btn comment-copy-link-btn"
            aria-label={t('taskInfoTab.comments.copyLink', {
              defaultValue: 'Copy Link',
            })}
            onClick={() => copyCommentLink(item.id)}
          />
        </Tooltip>

        {/* Edit + Delete (own comments only) */}
        {isUserComment && (
          <>
            <div className={`hover-divider theme-${themeMode}`} />
            {/* WhatsApp-style: edit only available on the last own comment */}
            {item.id === lastOwnCommentId && (
              <Tooltip
                title={t('taskInfoTab.comments.edit', {
                  defaultValue: 'Edit',
                })}
              >
                <Button
                  type="text"
                  size="small"
                  icon={<EditOutlined />}
                  className="hover-action-btn"
                  onClick={() => startEdit(item)}
                />
              </Tooltip>
            )}
            <Popconfirm
              title={t('taskInfoTab.comments.confirmDeleteComment', {
                defaultValue: 'Delete this comment?',
              })}
              onConfirm={() => deleteComment(item.id)}
              open={isConfirmingDelete}
              onOpenChange={open => setConfirmingDeleteId(open ? (item.id ?? null) : null)}
              okText={t('common.yes', { defaultValue: 'Yes' })}
              cancelText={t('common.no', { defaultValue: 'No' })}
              placement="topRight"
            >
              <Tooltip
                title={t('taskInfoTab.comments.delete', {
                  defaultValue: 'Delete',
                })}
                // The tooltip would cover the confirmation buttons.
                open={isConfirmingDelete ? false : undefined}
              >
                <Button
                  type="text"
                  size="small"
                  icon={<DeleteOutlined />}
                  className="hover-action-btn"
                  danger
                />
              </Tooltip>
            </Popconfirm>
          </>
        )}
      </div>
    );
  };

  const deletedCommentIds = useMemo(
    () => new Set(comments.filter(c => c.is_deleted).map(c => c.id as string)),
    [comments]
  );

  /** A click on the author of a quote scrolls to the quoted comment when it is in the list. */
  const openQuotedComment = (event: React.MouseEvent) => {
    const link = (event.target as Element).closest(QUOTE_AUTHOR_SELECTOR);
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const commentId = quotedCommentId(link);
    if (!visibleComments.some(c => c.id === commentId)) return;
    event.preventDefault();
    dispatch(setTargetCommentId(commentId));
  };

  const renderBody = (item: ITaskCommentViewModel) => {
    const existingReactions = getExistingReactions(item);
    const isEditing = editingCommentId === item.id;
    const isDeleted = item.is_deleted === true;

    return (
      <div className={`comment-content-${themeMode}`}>
        {isDeleted ? (
          <p className="wl-comment-deleted">
            {t('taskInfoTab.comments.messageDeleted', {
              defaultValue: 'This message was deleted',
            })}
          </p>
        ) : isEditing ? (
          <div
            className="comment-edit-container"
            onKeyDown={event => {
              if (event.key !== 'Escape') return;
              event.stopPropagation();
              cancelEdit();
            }}
          >
            <div className="comment-edit-input">
              <RichCommentEditor
                value={editContent}
                controlled
                onChange={({ html, mentions }: RichCommentChange) => {
                  setEditContent(html);
                  setEditSelectedMembers(
                    mentions.map(m => ({
                      team_member_id: m.id,
                      name: m.name,
                    }))
                  );
                }}
                onSubmit={() => saveEdit(item)}
                mentionOptions={editMentionMemberOptions}
                disabled={editLoading}
                themeMode={themeMode}
                autoFocus={isEditFocusWanted}
                placeholder={t('taskInfoTab.comments.addCommentPlaceholder', {
                  defaultValue: 'Add a comment...',
                })}
                minHeight={90}
                maxHeight={200}
              />
            </div>

            <div className="comment-edit-actions">
              <Typography.Text type="secondary" style={{ fontSize: 11, marginRight: 'auto' }}>
                {t('taskInfoTab.comments.pressCmdEnterToSubmit', {
                  defaultValue: 'Press Ctrl+Enter (or Cmd+Enter) to submit',
                })}
              </Typography.Text>

              <Button size="small" disabled={editLoading} onClick={cancelEdit}>
                {t('taskInfoTab.comments.cancel', {
                  defaultValue: 'Cancel',
                })}
              </Button>

              <Button
                size="small"
                type="primary"
                loading={editLoading}
                onClick={() => saveEdit(item)}
              >
                {t('taskInfoTab.comments.save', {
                  defaultValue: 'Save',
                })}
              </Button>
            </div>
          </div>
        ) : (
          <>
            <div
              className="rich-comment-rendered"
              style={renderedCssVars}
              data-quote-source="comment"
              data-comment-id={item.id}
              data-author={item.member_name}
              onClick={openQuotedComment}
              dangerouslySetInnerHTML={{
                __html: markDeletedQuotes(
                  sanitizeCommentContent(item.content || ''),
                  deletedCommentIds,
                  t('taskInfoTab.comments.messageDeleted', {
                    defaultValue: 'This message was deleted',
                  })
                ),
              }}
            />
            {item.attachments && item.attachments.length > 0 && (
              <div className="ant-upload-list ant-upload-list-picture-card">
                <AttachmentsGrid
                  attachments={item.attachments}
                  t={t}
                  loadingTask={false}
                  uploading={false}
                  handleFilesSelected={() => {}}
                  isCommentAttachment={true}
                  isGuest={isGuest}
                />
              </div>
            )}
          </>
        )}

        {/* ── Existing reaction badges ─────────────────── */}
        {existingReactions.length > 0 && !isEditing && !isDeleted && (
          <div className="reaction-badges-row">
            {existingReactions.map(reaction => (
              <Tooltip
                key={reaction.type}
                // Click-through: it opens towards the hover bar, and the pointer must stay on the comment.
                styles={{ root: { pointerEvents: 'none' } }}
                title={
                  reaction.members.length > 0 ? (
                    <div>
                      {reaction.members.map((member, i) => (
                        <div key={i}>{member}</div>
                      ))}
                    </div>
                  ) : null
                }
              >
                <button
                  type="button"
                  className={`reaction${reaction.isUserReacted ? ' reacted' : ''}`}
                  aria-pressed={reaction.isUserReacted}
                  onClick={() => handleReactionClick(item, reaction.type)}
                >
                  <span className="reaction-emoji">{reaction.emoji}</span> {reaction.count}
                </button>
              </Tooltip>
            ))}
            {renderReactionPicker(item, 'reaction-add')}
          </div>
        )}
      </div>
    );
  };

  const renderCommentItem = (
    item: ITaskCommentViewModel,
    thread: Omit<
      React.ComponentProps<typeof CommentItem>,
      'item' | 't' | 'isHighlighted' | 'hoverBar' | 'children'
    > = {}
  ) => (
    <CommentItem
      {...thread}
      key={item.id}
      item={item}
      t={t}
      isHighlighted={highlightedCommentId === item.id}
      // The hidden feed copy of the pinned root has no bar: its popups would open twice.
      hoverBar={thread.isAnchor === false ? null : renderHoverBar(item)}
    >
      {renderBody(item)}
    </CommentItem>
  );

  /** The root comment: Assign (or the assignee chip), Reply and Resolve sit in its header. */
  const renderRoot = (
    thread: ICommentThread,
    root: ITaskCommentViewModel,
    inThreadView = false
  ) => {
    const rootId = thread.threadId;
    const isResolved = thread.isResolved;
    const isDeleted = root.is_deleted === true;
    const canAct = canMutateThreads && !isDeleted;
    const canEditThread = canAct && !isResolved;
    const state = actionStates[rootId];
    const isBusy = Boolean(state?.busy);
    const isAssigning = state?.busy === 'assign';

    let assignee: React.ReactNode = null;
    if (root.assignee && canEditThread) {
      assignee = (
        <AssigneePicker
          options={assigneeOptions}
          selectedId={root.assignee.id}
          currentUserId={currentUserId}
          t={t}
          onSelect={id => assignComment(rootId, id)}
          disabled={isBusy}
        >
          <AssigneeChip
            assignee={root.assignee}
            t={t}
            isMe={root.assignee.id === currentUserId}
            onOpen={() => undefined}
            onClear={() => assignComment(rootId, null)}
            busy={isAssigning}
            tooltipBelow
          />
        </AssigneePicker>
      );
    } else if (root.assignee && (!isDeleted || isResolved)) {
      assignee = <AssigneeChip assignee={root.assignee} t={t} readOnly tooltipBelow />;
    }

    // A resolved comment keeps its check for everyone; only those who may act can press it.
    const actions = (canEditThread || isResolved) && (
      <>
        {canEditThread && !root.assignee && (
          <AssigneePicker
            options={assigneeOptions}
            currentUserId={currentUserId}
            t={t}
            onSelect={id => assignComment(rootId, id)}
            disabled={isBusy}
            placement="bottomRight"
          >
            {isOpen => (
              <CommentIconButton
                label={t('taskInfoTab.comments.assign', { defaultValue: 'Assign' })}
                icon={isAssigning ? <LoadingOutlined /> : <UserAddOutlined />}
                isUnavailable={isBusy}
                isTooltipHidden={isOpen}
                data-thread-focus="assignee"
              />
            )}
          </AssigneePicker>
        )}
        {canEditThread && !inThreadView && (
          <CommentIconButton
            label={t('taskInfoTab.comments.reply', { defaultValue: 'Reply' })}
            icon={<RollbackOutlined />}
            isUnavailable={isBusy}
            onClick={event => openThread(rootId, event.currentTarget, true)}
          />
        )}
        <ResolveCheck
          t={t}
          isResolved={isResolved}
          busy={state?.busy}
          onToggle={
            canAct ? () => (isResolved ? reopenThread(rootId) : resolveThread(rootId)) : undefined
          }
        />
      </>
    );

    const hasFeedback = isAssigning || Boolean(state?.error);

    return renderCommentItem(root, {
      isResolved,
      isAnchor: inThreadView || activeRootId !== rootId,
      isUnread: !inThreadView && (Boolean(root.is_unread) || readIds.has(root.id as string)),
      isReadPending: isReadPending(root),
      assignee,
      actions: actions || undefined,
      feedback: hasFeedback && (
        <ThreadActionFeedback
          t={t}
          actionState={state}
          onRetry={() => retryActionsRef.current[rootId]?.()}
        />
      ),
    });
  };

  // Published as design tokens on :root via a <style> element (not a style attribute or a component
  // selector), so the resolved Ant Design colours are treated as token definitions rather than
  // colour literals in component styles. The values only depend on the active theme.
  const threadCssText = useMemo(() => {
    const vars: Record<string, string> = {
      '--tc-border': 'color-mix(in srgb, var(--tc-text) 18%, transparent)',
      '--tc-border-secondary': token.colorBorderSecondary,
      '--tc-text': token.colorText,
      '--tc-text-secondary': token.colorTextSecondary,
      '--tc-text-tertiary': token.colorTextTertiary,
      '--tc-fill': token.colorFillTertiary,
      '--tc-fill-hover': token.colorFillSecondary,
      '--tc-primary': token.colorPrimary,
      '--tc-bg': token.colorBgElevated,
    };
    const body = Object.entries(vars)
      .map(([k, v]) => `${k}:${v};`)
      .join('');
    return `:root{${body}}`;
  }, [token]);
  const threads = useMemo(() => buildCommentThreads(visibleComments), [visibleComments]);

  // ─── Unread ──────────────────────────────────────────────────────────────

  const isReadPending = (item: ITaskCommentViewModel) =>
    Boolean(item.is_unread) && !readIds.has(item.id as string);

  /** The unread comments of one scope, in the order given: oldest first. */
  const pendingOf = (items: (ITaskCommentViewModel | null)[]) =>
    loading
      ? []
      : items
          .filter((item): item is ITaskCommentViewModel => Boolean(item) && isReadPending(item!))
          .map(item => ({ id: item.id as string, createdAt: item.created_at ?? '' }));

  const markRead = ({ taskId: readTaskId, threadRootId, ids, readUntil }: IReadBatch) => {
    setReadIds(previous => new Set([...previous, ...ids]));
    taskCommentsApiService
      .markRead(readTaskId, { thread_root_id: threadRootId, read_until: readUntil })
      .catch(e => logger.error('Error marking comments as read', e));
  };

  const activeThread = threads.find(thread => thread.threadId === activeRootId);

  useCommentReadMarking({
    container: feedElement,
    pinnedContainer: pinnedRootElement,
    taskId,
    threadRootId: null,
    pending: pendingOf(threads.map(thread => thread.root)),
    onSeen: markRead,
  });
  useCommentReadMarking({
    container: repliesElement,
    taskId,
    threadRootId: activeRootId,
    pending: pendingOf(activeThread?.replies ?? []),
    onSeen: markRead,
  });

  // The dots of a thread go once it is left: what was read before this visit has none.
  const visitRef = useRef<{ rootId: string | null; readBefore: ReadonlySet<string> }>({
    rootId: null,
    readBefore: new Set(),
  });
  if (visitRef.current.rootId !== activeRootId) {
    visitRef.current = { rootId: activeRootId, readBefore: readIds };
  }
  const hasThreadDot = (reply: ITaskCommentViewModel) =>
    !visitRef.current.readBefore.has(reply.id as string) &&
    (Boolean(reply.is_unread) || readIds.has(reply.id as string));

  // ─── Thread view ─────────────────────────────────────────────────────────

  const canReplyTo = (thread: ICommentThread) =>
    canMutateThreads && Boolean(thread.root) && !thread.root?.is_deleted && !thread.isResolved;

  const drawerBody = () => commentsViewRef.current?.closest<HTMLElement>('.ant-drawer-body');

  /** `opener` is the control that gets the focus back; absent for a deep link. */
  const openThread = (rootId: string, opener: HTMLElement | null, focusComposer = false) => {
    const thread = threads.find(candidate => candidate.threadId === rootId);
    if (!thread) return;
    if (!activeRootId) {
      returnRef.current = { taskId, scrollTop: drawerBody()?.scrollTop ?? 0, opener };
    }
    setEditFocusWanted(false);
    dispatch(
      setCommentThread({
        rootId,
        canReply: canReplyTo(thread),
        focusComposer: focusComposer && canReplyTo(thread),
      })
    );
  };

  const closeThread = () => {
    setEditFocusWanted(false);
    dispatch(setCommentThread(null));
  };

  // Restores the feed: its scroll position and the focus on the control that opened the thread.
  const previousRootIdRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const previous = previousRootIdRef.current;
    previousRootIdRef.current = activeRootId;
    const { taskId: openedTaskId, scrollTop, opener } = returnRef.current;
    if (!previous || activeRootId || openedTaskId !== taskId) return;
    const body = drawerBody();
    if (body) body.scrollTop = scrollTop;
    const thread = commentsViewRef.current?.querySelector<HTMLElement>(
      `[data-thread-id="${previous}"]`
    );
    let target = opener?.isConnected
      ? opener
      : thread?.querySelector<HTMLElement>('.wl-thread-pill');
    // Never Resolve or another control that changes the thread: one more key press would use it.
    if (!target && thread) {
      thread.tabIndex = -1;
      target = thread;
    }
    target?.focus({ preventScroll: true });
  }, [activeRootId, taskId]);

  // The composer follows the thread: resolved, deleted or reopened meanwhile.
  useEffect(() => {
    if (!commentThread || loading) return;
    if (!activeThread) {
      dispatch(setCommentThread(null));
    } else if (commentThread.canReply !== canReplyTo(activeThread)) {
      dispatch(setCommentThread({ ...commentThread, canReply: canReplyTo(activeThread) }));
    }
  });

  // The drawer must not stay on a thread that nothing renders.
  useEffect(
    () => () => {
      dispatch(setCommentThread(null));
    },
    [dispatch]
  );

  // Deep links (#comment-<id>, notifications, quotes) open the view that shows the comment.
  const handledTargetRef = useRef<string | null>(null);
  useEffect(() => {
    if (!targetCommentId) {
      handledTargetRef.current = null;
      return;
    }
    if (loading || handledTargetRef.current === targetCommentId) return;
    const target = visibleComments.find(c => c.id === targetCommentId);
    if (!target) return;
    handledTargetRef.current = targetCommentId;
    const rootId = target.parent_comment_id;
    if (rootId) {
      if (rootId !== activeRootId) openThread(rootId, null);
    } else if (activeRootId && activeRootId !== target.id) {
      closeThread();
    }
  }, [targetCommentId, loading, comments]);

  useCloseOnEscape(confirmingDeleteId !== null, () => setConfirmingDeleteId(null));

  const firstUnreadRootId = threads.find(
    thread => thread.root && (thread.root.is_unread || readIds.has(thread.root.id as string))
  )?.threadId;

  const renderThread = (thread: ICommentThread, separatorDate?: string) => {
    const { root, replies } = thread;
    const rootId = thread.threadId;
    const authorName = root?.member_name ?? replies[0]?.member_name ?? '';
    const isResolved = thread.isResolved && Boolean(root);

    return (
      <div
        key={thread.threadId}
        role="group"
        aria-label={t('taskInfoTab.comments.threadBy', {
          name: authorName,
          defaultValue: 'Thread by {{name}}',
        })}
        className={`comment-thread${isResolved ? ' is-resolved' : ''}`}
        data-testid="comment-thread"
        data-thread-id={rootId}
      >
        {separatorDate && renderTimeSeparator(separatorDate)}
        {rootId === firstUnreadRootId && <NewDivider t={t} />}
        {root ? renderRoot(thread, root) : <OrphanPlaceholder t={t} />}
        {replies.length > 0 && (
          <ThreadPill
            t={t}
            replies={replies}
            unreadCount={replies.filter(isReadPending).length}
            onOpen={opener => openThread(rootId, opener)}
          />
        )}
      </div>
    );
  };

  const threadNotice = (thread: ICommentThread) => {
    const { root, threadId } = thread;
    if (!root) {
      return {
        kind: 'locked' as const,
        text: t('taskInfoTab.comments.threadReadOnly', {
          defaultValue: 'This thread is read-only.',
        }),
      };
    }
    // Deleted wins over resolved: there is nothing to reopen.
    if (root.is_deleted) {
      return {
        kind: 'locked' as const,
        text: t('taskInfoTab.comments.rootDeletedReadOnly', {
          defaultValue: 'The first comment was deleted. This thread is read-only.',
        }),
      };
    }
    if (!thread.isResolved) return undefined;
    const busy = Boolean(actionStates[threadId]?.busy);
    return {
      kind: 'resolved' as const,
      text: t('taskInfoTab.comments.threadResolved', {
        defaultValue: 'This thread is resolved.',
      }),
      action: canMutateThreads && (
        <Button size="small" loading={busy} onClick={() => !busy && reopenThread(threadId)}>
          {t('taskInfoTab.comments.reopen', { defaultValue: 'Reopen' })}
        </Button>
      ),
    };
  };

  const renderThreadView = () => {
    if (loading || !activeThread) return null;
    const { root, replies, threadId } = activeThread;
    const firstUnreadReplyId = replies.find(hasThreadDot)?.id;

    const view = (
      <TaskCommentThreadView
        key={threadId}
        t={t}
        themeMode={themeMode}
        rootId={threadId}
        viewRef={threadViewRef}
        repliesRef={setRepliesElement}
        rootRef={setPinnedRootElement}
        root={root ? renderRoot(activeThread, root, true) : <OrphanPlaceholder t={t} />}
        replyCount={replies.length}
        replyCountLabel={formatCount(
          t,
          'taskInfoTab.comments.replyCount',
          replies.length,
          '{{count}} replies'
        )}
        replies={replies.map(reply => (
          <li key={reply.id}>
            {reply.id === firstUnreadReplyId && <NewDivider t={t} />}
            {renderCommentItem(reply, {
              isReply: true,
              isUnread: hasThreadDot(reply),
              isReadPending: isReadPending(reply),
            })}
          </li>
        ))}
        notice={threadNotice(activeThread)}
        isQuoteDisabled={!canReplyTo(activeThread)}
        focusComposer={Boolean(commentThread?.focusComposer)}
        // Esc cancels only an edit that this view shows.
        onEscape={() =>
          threadViewRef.current?.querySelector('.comment-edit-container')
            ? cancelEdit()
            : closeThread()
        }
        onBack={closeThread}
      />
    );
    return threadHost ? createPortal(view, threadHost) : view;
  };

  const setFeedRef = useCallback((element: HTMLDivElement | null) => {
    commentsViewRef.current = element;
    setFeedElement(element);
  }, []);

  return (
    <>
      <style>{threadCssText}</style>
      <div
        className={`task-view-comments theme-${themeMode}`}
        ref={setFeedRef}
        hidden={Boolean(activeThread) && !threadHost}
      >
        <Skeleton loading={loading}>
          {visibleComments.length > 0 ? (
            <>
              {lockedCommentsCount > 0 && (
                <div style={{ marginBottom: 12, display: 'flex', justifyContent: 'space-between' }}>
                  <p style={{ margin: 0, fontSize: 12, color: '#8c8c8c' }}>
                    {t('taskInfoTab.comments.historyLockedBoundary', {
                      defaultValue: 'Comment history is limited to the last 90 days on this plan',
                    })}
                  </p>
                  <Popover
                    trigger="click"
                    open={isHistoryPopoverOpen}
                    onOpenChange={open => {
                      setIsHistoryPopoverOpen(open);
                      if (isAppSumoUser) {
                        trackAppSumoEvent(
                          open
                            ? AppSumoUpsellEvents.UPGRADE_PROMPT_SHOWN
                            : AppSumoUpsellEvents.UPGRADE_PROMPT_DISMISSED,
                          { feature: 'comment_history' }
                        );
                      }
                    }}
                    title={t('taskInfoTab.comments.historyLockedTitle', {
                      defaultValue: 'Comment History Locked',
                    })}
                    content={
                      <div
                        style={{ maxWidth: 280, display: 'flex', flexDirection: 'column', gap: 12 }}
                      >
                        <span>
                          {t('taskInfoTab.comments.historyLockedBody', {
                            defaultValue:
                              'Comments beyond 90 days are available on the Business plan.',
                          })}
                        </span>
                        <Button
                          type="primary"
                          onClick={() => {
                            setIsHistoryPopoverOpen(false);
                            if (isAppSumoUser) {
                              trackAppSumoEvent(AppSumoUpsellEvents.LOCKED_HISTORY_VIEW_CLICKED, {
                                feature: 'comment_history',
                              });
                              trackAppSumoEvent(AppSumoUpsellEvents.UPGRADE_NOW_CLICKED, {
                                feature: 'comment_history',
                              });
                            }
                            dispatch(toggleUpgradeModal());
                          }}
                        >
                          {t('upgradeNow', { defaultValue: 'Upgrade Now' })}
                        </Button>
                      </div>
                    }
                  >
                    <Button size="small">
                      {t('taskInfoTab.comments.viewFullComments', {
                        defaultValue: 'View comment history',
                      })}
                    </Button>
                  </Popover>
                </div>
              )}
              {threads.map((thread, index) => {
                const first = thread.root ?? thread.replies[0];
                const prev = index > 0 ? threads[index - 1] : null;
                const prevFirst = prev ? (prev.root ?? prev.replies[0]) : null;
                const needsSeparator =
                  index === 0 ||
                  isDifferentDay(first?.created_at || '', prevFirst?.created_at || '');
                return renderThread(thread, needsSeparator ? first?.created_at || '' : undefined);
              })}
            </>
          ) : (
            <div className="empty-comments">
              <p
                style={{
                  textAlign: 'center',
                  color: themeWiseColor(colors.lightGray, colors.deepLightGray, themeMode),
                  padding: '16px 0',
                }}
              >
                {t('taskInfoTab.comments.noComments')}
              </p>
            </div>
          )}
        </Skeleton>
      </div>
      {renderThreadView()}
    </>
  );
};

export default TaskComments;
