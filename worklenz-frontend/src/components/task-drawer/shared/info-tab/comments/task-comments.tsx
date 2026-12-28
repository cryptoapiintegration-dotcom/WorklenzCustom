import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  Skeleton,
  Tooltip,
  Popconfirm,
  Button,
  Space,
  Popover,
  message,
  Typography,
  Switch,
  theme,
} from '@/shared/antd-imports';
import {
  EditOutlined,
  DeleteOutlined,
  LinkOutlined,
  CheckCircleFilled,
  DownOutlined,
  UpOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import { Comment } from '@ant-design/compatible';
import dayjs from 'dayjs';

import { ITaskComment, ITaskCommentViewModel, ReactionType } from '@/types/tasks/task-comments.types';
import taskCommentsApiService from '@/api/tasks/task-comments.api.service';
import { useAuthService } from '@/hooks/useAuth';
import { fromNow } from '@/utils/dateUtils';
import logger from '@/utils/errorLogger';
import './task-comments.css';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import { getAllProjectMembers } from '@/features/projects/singleProject/members/projectMembersSlice';
import { setTargetCommentId } from '@/features/task-drawer/task-drawer.slice';

import { updateTaskCounts } from '@/features/task-management/task-management.slice';
import { themeWiseColor } from '@/utils/themeWiseColor';
import { colors } from '@/styles/colors';
import AttachmentsGrid from '../attachments/attachments-grid';
import { TFunction } from 'i18next';
import { formatDate } from '@/utils/dateUtils';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import { sanitizeCommentContent } from '@/utils/sanitizeInput';
import { linkifyUrls } from './commentContentUtils';
import { buildCommentThreads, countThreadComments, ICommentThread } from './comment-threads';
import {
  AssigneeChip,
  CommentActionKind,
  ICommentActionState,
  ICommentAssigneeOption,
  OrphanPlaceholder,
  ThreadActionRow,
} from './comment-thread-parts';
import { EMPTY_REPLY_DRAFT, IReplyDraft, ReplyComposer } from './comment-reply-composer';
import { REACTION_CONFIGS } from '@/shared/reaction-config';
import { toggleUpgradeModal } from '@/features/admin-center/admin-center.slice';
import { hasBusinessFeatureAccess } from '@/utils/subscription-utils';
import { teamMembersApiService } from '@/api/team-members/teamMembers.api.service';
import { ITeamMember } from '@/types/teamMembers/teamMember.types';
import { RichCommentEditor, RichCommentChange, MentionMemberOption, getRichCommentCssVars } from '@/components/common/rich-comment-editor';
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

/**
 * Checks whether HTML content already includes processed mention spans.
 *
 * @param content - HTML comment string to check
 * @returns True if mention spans are detected, false otherwise
 */
const hasProcessedMentions = (content: string): boolean => {
  return content.includes('<span class="mentions">');
};

/**
 * Highlights known member mention names as formatted mention spans within comment HTML.
 *
 * @param content - Raw or sanitized comment text
 * @param knownNames - List of member names known to be mentioned
 * @returns Comment HTML with mention names wrapped in mention spans
 */
export const processMentions = (content: string, knownNames?: string[]) => {
  if (!content) return '';
  if (hasProcessedMentions(content)) return content;

  if (knownNames && knownNames.length > 0) {
    const uniqueNames = Array.from(new Set(knownNames.filter(Boolean))).sort((a, b) => b.length - a.length);
    if (uniqueNames.length === 0) return content;

    const regex = new RegExp(
      `(^|[\\s(>])@(${uniqueNames.map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?=\\s|[.,;:!?)]|$)`,
      'g'
    );

    if (typeof document !== 'undefined') {
      const tpl = document.createElement('template');
      tpl.innerHTML = content;
      const walker = document.createTreeWalker(tpl.content, NodeFilter.SHOW_TEXT);
      const textNodes: Text[] = [];
      let current = walker.nextNode();
      while (current) {
        const parentEl = current.parentElement;
        const isIgnored = parentEl?.closest('code, pre, a, span.mention, span.mentions, [data-type="mention"]');
        if (!isIgnored && current.textContent?.includes('@')) {
          textNodes.push(current as Text);
        }
        current = walker.nextNode();
      }

      for (const textNode of textNodes) {
        const text = textNode.textContent || '';
        regex.lastIndex = 0;
        if (!regex.test(text)) continue;

        regex.lastIndex = 0;
        const fragment = document.createDocumentFragment();
        let lastIndex = 0;
        let match: RegExpExecArray | null;

        while ((match = regex.exec(text)) !== null) {
          const prefix = match[1];
          const matchedName = match[2];
          const matchStart = match.index + prefix.length;
          if (matchStart > lastIndex) {
            fragment.appendChild(document.createTextNode(text.slice(lastIndex, matchStart)));
          }

          const span = document.createElement('span');
          span.className = 'mentions';
          span.textContent = `@${matchedName}`;
          fragment.appendChild(span);

          lastIndex = match.index + match[0].length;
        }

        if (lastIndex < text.length) {
          fragment.appendChild(document.createTextNode(text.slice(lastIndex)));
        }

        textNode.parentNode?.replaceChild(fragment, textNode);
      }

      return tpl.innerHTML;
    }

    let result = content;
    for (const name of uniqueNames) {
      const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const fallbackRegex = new RegExp(`@${escaped}(?=\\s|[.,;:!?)]|$)`, 'g');
      result = result.replace(fallbackRegex, `<span class="mentions">@${name}</span>`);
    }
    return result;
  }

  return content;
};

/**
 * Sanitizes and formats comment content for display, resolving mentions and links.
 *
 * @param content - Stored comment content string
 * @param knownNames - Optional list of mentioned member names
 * @returns Sanitized, linkified, and mention-highlighted HTML string
 */
const processContent = (content: string, knownNames?: string[]) => {
  if (!content) return '';

  let processed = sanitizeCommentContent(content);

  if (!hasProcessedMentions(processed)) {
    processed = processMentions(processed, knownNames);
  }

  processed = linkifyUrls(processed);

  return processed;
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
const TaskComments = ({ taskId, t, isGuest = false }: { taskId?: string; t: TFunction; isGuest?: boolean }) => {
  const [loading, setLoading] = useState(true);
  const [comments, setComments] = useState<ITaskCommentViewModel[]>([]);
  const commentsViewRef = useRef<HTMLDivElement>(null);
  const auth = useAuthService();
  const { token } = theme.useToken();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const renderedCssVars = useMemo(() => getRichCommentCssVars(token, themeMode), [token, themeMode]);
  const currentSession = auth.getCurrentSession();
  const currentUserId = currentSession?.id;
  const teamMemberId = currentSession?.team_member_id;
  const hasBusinessAccess = hasBusinessFeatureAccess(currentSession);
  const { trackAppSumoEvent } = useAppSumoTracking();
  const isAppSumoUser = String(currentSession?.subscription_type || '').toLowerCase().includes('appsumo');
  const { targetCommentId } = useAppSelector(state => state.taskDrawerReducer);
  const dispatch = useAppDispatch();
  const [highlightedCommentId, setHighlightedCommentId] = useState<string | null>(null);
  const { socket } = useSocket();


  // Inline-edit state
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editLoading, setEditLoading] = useState(false);
  const isSavingEditRef = useRef(false);
  const [editSelectedMembers, setEditSelectedMembers] = useState<{ team_member_id: string; name: string }[]>([]);
  const [editingInitialMentions, setEditingInitialMentions] = useState<MentionMemberOption[]>([]);

  // Thread UI state (local only)
  const [showResolved, setShowResolved] = useState(false);
  const [expandedResolved, setExpandedResolved] = useState<Set<string>>(() => new Set());
  const [expandedReplies, setExpandedReplies] = useState<Set<string>>(() => new Set());
  const [openReplyId, setOpenReplyId] = useState<string | null>(null);
  const [replyDrafts, setReplyDrafts] = useState<Record<string, IReplyDraft>>({});
  const [actionStates, setActionStates] = useState<Record<string, ICommentActionState>>({});
  const retryActionsRef = useRef<Record<string, () => void>>({});
  const knownReplyIdsRef = useRef<Set<string> | null>(null);

  // Members for mention dropdown (shared with edit input)
  const [members, setMembers] = useState<ITeamMember[]>([]);
  const { projectId } = useAppSelector(state => state.projectReducer);
  const projectMembersList = useAppSelector(state => state.projectMemberReducer?.currentMembersList);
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
    setEditContent('');
    setEditSelectedMembers([]);
    setEditingInitialMentions([]);
    setEditLoading(false);
    isSavingEditRef.current = false;
    setOpenReplyId(null);
    setReplyDrafts({});
    setActionStates({});
    setExpandedReplies(new Set());
    setExpandedResolved(new Set());
    knownReplyIdsRef.current = null;
  }, [taskId]);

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
              byId.set(row.id!, { ...row, attachments: row.attachments ? [...row.attachments] : [] });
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
              // Primary: use the mentions array from backend
              let knownNames: string[] | undefined = (comment as any).mentions
                ?.map((m: any) => m.user_name || m.name)
                .filter(Boolean) as string[] | undefined;

              // Fallback: if mentions array is missing/empty, extract @names
              // directly from raw content to handle the post-edit case where
              // the backend may not return the mentions array populated
              if (!knownNames || knownNames.length === 0) {
                const extracted = Array.from(
                  comment.content.matchAll(/@(\w+)/g),
                  m => m[1]
                );
                if (extracted.length > 0) {
                  knownNames = extracted;
                }
              }

              comment.content = processContent(comment.content, knownNames);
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
    const handleCommentCreate = () => {
      getComments(false);
      scrollIntoView();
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
        const scrollContainer = el.closest('.ant-drawer-body') as HTMLElement | null;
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


  // Replies that arrive in real time (from other users) expand a collapsed thread.
  useEffect(() => {
    if (loading || comments.length === 0) return;
    const replies = comments.filter(c => c.parent_comment_id && c.id);
    const known = knownReplyIdsRef.current;
    knownReplyIdsRef.current = new Set(replies.map(r => r.id as string));
    if (!known) return;
    const toExpand = replies
      .filter(r => !known.has(r.id as string))
      .map(r => r.parent_comment_id as string);
    if (toExpand.length > 0) {
      setExpandedReplies(prev => {
        const next = new Set(prev);
        toExpand.forEach(id => next.add(id));
        return next;
      });
    }
  }, [comments, loading]);

  // Deep links (#comment-<id>, notifications) must reveal collapsed replies and resolved threads.
  useEffect(() => {
    if (!targetCommentId || loading) return;
    const target = comments.find(c => c.id === targetCommentId);
    if (!target) return;
    const rootId = target.parent_comment_id ?? target.id;
    if (!rootId) return;
    const root = comments.find(c => c.id === rootId);
    if (target.parent_comment_id) {
      setExpandedReplies(prev => (prev.has(rootId) ? prev : new Set(prev).add(rootId)));
    }
    if (root?.resolved_at) {
      setShowResolved(true);
      setExpandedResolved(prev => (prev.has(rootId) ? prev : new Set(prev).add(rootId)));
    }
  }, [targetCommentId, loading, comments]);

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

  const getExistingReactions = (item: ITaskCommentViewModel) => {
    if (!item.reactions) return [];
    return Object.entries(item.reactions)
      .filter(([_, details]) => details.count > 0)
      .map(([type, details]) => {
        const config = REACTION_CONFIGS.find(c => c.type === type);
        return {
          type: type as ReactionType,
          emoji: config?.emoji || '👍',
          count: details.count,
          members: details.reacted_members || [],
          isUserReacted: hasUserReacted(item, type as ReactionType),
        };
      });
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
    setEditContent(item.raw_content ?? item.content ?? '');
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
    setEditingInitialMentions(
      existingMentions.map(m => ({ id: m.team_member_id, name: m.name }))
    );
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

    const originalContent = item.raw_content ?? item.content ?? '';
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

  // Theme-aware styles
  const authorStyle = {
    color: themeWiseColor(colors.lightGray, colors.deepLightGray, themeMode),
    fontSize: '12px',
  };

  const dateStyle = {
    color: themeWiseColor(colors.deepLightGray, colors.lightGray, themeMode),
    fontSize: '11px',
  };

  const renderTimeSeparator = (date: string) => (
    <div className="comment-time-separator">
      <span
        style={{
          backgroundColor: themeWiseColor('#fff', '#1e1e1e', themeMode),
        }}
      >
        {formatDateForSeparator(date, t)}
      </span>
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

  /** Runs a PATCH action with busy/error state; failures keep the thread unchanged and offer Retry. */
  const runThreadAction = useCallback(
    async (
      commentId: string,
      kind: CommentActionKind,
      request: () => Promise<{ done: boolean; message?: string }>
    ) => {
      const execute = async () => {
        setActionState(commentId, { busy: kind });
        try {
          const res = await request();
          if (activeTaskIdRef.current !== taskId) return;
          if (res.done) {
            setActionState(commentId, null);
            delete retryActionsRef.current[commentId];
            await refreshAfterMutation();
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

  const resolveThread = (rootId: string) =>
    runThreadAction(rootId, 'resolve', () => taskCommentsApiService.resolve(rootId));
  const reopenThread = (rootId: string) =>
    runThreadAction(rootId, 'reopen', () => taskCommentsApiService.reopen(rootId));
  const assignComment = (commentId: string, assigneeId: string | null) =>
    runThreadAction(commentId, 'assign', () => taskCommentsApiService.assign(commentId, assigneeId));

  const openReplyComposer = (rootId: string) => {
    setOpenReplyId(rootId);
    setExpandedReplies(prev => new Set(prev).add(rootId));
  };

  const submitReply = useCallback(
    async (rootId: string, draft: IReplyDraft): Promise<boolean> => {
      if (!taskId) return false;
      const uniqueMentions = Array.from(
        new Map(draft.mentions.map(m => [m.team_member_id, m])).values()
      );
      const res = await taskCommentsApiService.create({
        task_id: taskId,
        parent_comment_id: rootId,
        content: draft.html || '',
        mentions: uniqueMentions,
        attachments: draft.attachments,
      });
      if (activeTaskIdRef.current !== taskId) return true;
      if (!res.done) return false;
      setReplyDrafts(prev => {
        const next = { ...prev };
        delete next[rootId];
        return next;
      });
      setOpenReplyId(current => (current === rootId ? null : current));
      setExpandedReplies(prev => new Set(prev).add(rootId));
      await refreshAfterMutation();
      return true;
    },
    [taskId, refreshAfterMutation]
  );

  const toggleInSet = (setter: React.Dispatch<React.SetStateAction<Set<string>>>, id: string) =>
    setter(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const getSnippet = (item: ITaskCommentViewModel) => {
    const html = item.raw_content ?? item.content ?? '';
    if (typeof document === 'undefined') return html;
    const tpl = document.createElement('template');
    tpl.innerHTML = sanitizeCommentContent(html);
    return (tpl.content.textContent ?? '').replace(/\s+/g, ' ').trim();
  };

  const canMutateThreads = !isGuest;

  const renderComment = (
    item: ITaskCommentViewModel,
    opts: { separatorDate?: string; isReply?: boolean } = {}
  ) => {
    const { separatorDate, isReply = false } = opts;
    const isUserComment = isCurrentUser(item.user_id);
    const existingReactions = getExistingReactions(item);
    const isEditing = editingCommentId === item.id;
    const isDeleted = item.is_deleted === true;

    return (
      <div
        key={item.id}
        id={`comment-${item.id}`}
        style={
          highlightedCommentId === item.id
            ? {
              borderRadius: 6,
              transition: 'background-color 0.4s ease',
              backgroundColor: themeMode === 'dark'
                ? 'rgba(24, 144, 255, 0.18)'
                : 'rgba(24, 144, 255, 0.12)',
              outline: themeMode === 'dark'
                ? '1.5px solid rgba(24, 144, 255, 0.45)'
                : '1.5px solid rgba(24, 144, 255, 0.35)',
            }
            : { transition: 'background-color 0.4s ease', outline: '1.5px solid transparent' }

        }
      >
        {separatorDate && renderTimeSeparator(separatorDate)}

        <Comment
          key={item.id}
          author={<span style={authorStyle}>{item.member_name}</span>}
          datetime={
            <span style={dateStyle}>
              {fromNow(item.created_at || '')}
              {/* ── Edited indicator ── */}
              {item.is_edited && (
                <span
                  style={{
                    marginLeft: 6,
                    fontSize: '10px',
                    color: themeWiseColor(colors.lightGray, colors.deepLightGray, themeMode),
                    fontStyle: 'italic',
                  }}
                >
                  {t('taskInfoTab.comments.edited', { defaultValue: '(edited)' })}
                </span>
              )}
            </span>
          }
          avatar={<SingleAvatar name={item.member_name} avatarUrl={item.avatar_url} />}
          content={
            <div className="comment-wrapper">
              {/* ── Hover action bar — hidden for deleted comments ── */}
              {!isEditing && !isDeleted && (
                <div className={`comment-hover-bar theme-${themeMode}`}>
                  {/* Quick emoji reactions */}
                  <div className="quick-reactions">
                    {REACTION_CONFIGS.slice(0, 6).map(config => (
                      <Tooltip
                        key={config.type}
                        title={t(`reactions.${config.type}`, {
                          defaultValue: config.label,
                        })}
                      >
                        <span
                          className={`quick-emoji${hasUserReacted(item, config.type) ? ' reacted-emoji' : ''}`}
                          onClick={() => handleReactionClick(item, config.type)}
                        >
                          {config.emoji}
                        </span>
                      </Tooltip>
                    ))}
                  </div>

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
                        okText={t('common.yes', { defaultValue: 'Yes' })}
                        cancelText={t('common.no', { defaultValue: 'No' })}
                        placement="topRight"
                      >
                        <Tooltip
                          title={t('taskInfoTab.comments.delete', {
                            defaultValue: 'Delete',
                          })}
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
              )}

              {/* ── Comment body ───────────────────────────────── */}
              <div className={`comment-content-${themeMode}`}>
                {isDeleted ? (
                  <p
                    style={{
                      fontStyle: 'italic',
                      color: themeWiseColor(colors.lightGray, colors.deepLightGray, themeMode),
                      margin: 0,
                    }}
                  >
                    {t('taskInfoTab.comments.messageDeleted', {
                      defaultValue: 'This message was deleted',
                    })}
                  </p>
                ) : isEditing ? (
                  <div className="comment-edit-container">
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
                        autoFocus
                        placeholder={t('taskInfoTab.comments.addCommentPlaceholder', {
                          defaultValue: 'Add a comment...',
                        })}
                        minHeight={90}
                        maxHeight={200}
                      />
                    </div>

                    <div className="comment-edit-actions">
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 11, marginRight: 'auto' }}
                      >
                        {t('taskInfoTab.comments.pressCmdEnterToSubmit', {
                          defaultValue: 'Press Ctrl+Enter (or Cmd+Enter) to submit',
                        })}
                      </Typography.Text>

                      <Button
                        size="small"
                        disabled={editLoading}
                        onClick={cancelEdit}
                      >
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
                    <div className="rich-comment-rendered" style={renderedCssVars} dangerouslySetInnerHTML={{ __html: sanitizeCommentContent(item.content || '') }} />
                    {item.attachments && item.attachments.length > 0 && (
                      <div className="ant-upload-list ant-upload-list-picture-card">
                        <AttachmentsGrid
                          attachments={item.attachments}
                          t={t}
                          loadingTask={false}
                          uploading={false}
                          handleFilesSelected={() => { }}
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
                        <span
                          className={`reaction ${reaction.isUserReacted ? 'reacted' : ''} theme-${themeMode}`}
                          onClick={() => handleReactionClick(item, reaction.type)}
                        >
                          {reaction.emoji} {reaction.count}
                        </span>
                      </Tooltip>
                    ))}
                  </div>
                )}
              </div>
            </div>
          }
          className={`${isUserComment ? 'current-user-comment' : ''} ${isEditing ? 'is-editing-comment' : ''} ${isReply ? 'comment-reply' : ''} theme-${themeMode}`}
        />
      </div>
    );
  };


  const renderReplies = (thread: ICommentThread) => {
    const rootId = thread.threadId;
    const replies = thread.replies;
    const hasMoreThanLimit = replies.length > 3;
    const isExpanded = expandedReplies.has(rootId);
    const hiddenCount = hasMoreThanLimit && !isExpanded ? replies.length - 2 : 0;
    const shown = hiddenCount > 0 ? replies.slice(-2) : replies;
    const isComposerOpen = openReplyId === rootId && canMutateThreads && !thread.isResolved && !thread.isOrphan;

    if (replies.length === 0 && !isComposerOpen) return null;

    return (
      <div
        className={`comment-replies${thread.isResolved ? ' is-resolved' : ''}`}
        data-testid="comment-replies"
      >
        {hiddenCount > 0 && (
          <Button
            type="link"
            size="small"
            className="comment-show-earlier"
            icon={<DownOutlined style={{ fontSize: 10 }} />}
            onClick={() => setExpandedReplies(prev => new Set(prev).add(rootId))}
          >
            {t('taskInfoTab.comments.showEarlierReplies', {
              count: hiddenCount,
              defaultValue: 'Show {{count}} earlier replies',
            })}
          </Button>
        )}
        {replies.length > 0 && (
          <ul
            className="comment-replies-list"
            aria-label={t('taskInfoTab.comments.replyCount', {
              count: replies.length,
              defaultValue: '{{count}} replies',
            })}
          >
            {shown.map(reply => (
              <li key={reply.id}>{renderComment(reply, { isReply: true })}</li>
            ))}
          </ul>
        )}
        {isComposerOpen && taskId && (
          <ReplyComposer
            t={t}
            taskId={taskId}
            projectId={projectId ?? undefined}
            parentName={thread.root?.member_name}
            draft={replyDrafts[rootId] ?? EMPTY_REPLY_DRAFT}
            onDraftChange={draft => setReplyDrafts(prev => ({ ...prev, [rootId]: draft }))}
            mentionOptions={mentionMemberOptions}
            themeMode={themeMode}
            canAttachLargeFiles={hasBusinessAccess}
            onSubmit={draft => submitReply(rootId, draft)}
            onClose={() => setOpenReplyId(null)}
          />
        )}
      </div>
    );
  };

  const renderThread = (thread: ICommentThread, separatorDate?: string) => {
    const { root } = thread;
    const rootId = thread.threadId;
    const authorName = root?.member_name ?? thread.replies[0]?.member_name ?? '';
    const isResolved = thread.isResolved && Boolean(root);
    const isCollapsedResolved = isResolved && !expandedResolved.has(rootId);
    const rootDeleted = root?.is_deleted === true;
    const state = actionStates[rootId];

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
      >
        {separatorDate && renderTimeSeparator(separatorDate)}

        {isResolved && root && (
          <div className="comment-resolved-summary" data-testid="resolved-summary">
            <CheckCircleFilled className="comment-resolved-summary-icon" />
            <div className="comment-resolved-summary-text">
              <div className="comment-resolved-summary-line1">
                <strong>{root.member_name}:</strong> {getSnippet(root)}
              </div>
              <div className="comment-resolved-summary-line2">
                {t('taskInfoTab.comments.resolvedBy', {
                  name: root.resolved_by?.name ?? '',
                  time: fromNow(root.resolved_at || ''),
                  count: countThreadComments(thread),
                  defaultValue: 'Resolved by {{name}} · {{time}} · {{count}} comments',
                })}
              </div>
            </div>
            {root.assignee && <AssigneeChip assignee={root.assignee} t={t} readOnly />}
            {canMutateThreads && (
              <Button
                type="text"
                size="small"
                className="comment-action-btn"
                icon={<UndoOutlined />}
                disabled={Boolean(state?.busy)}
                onClick={() => reopenThread(rootId)}
              >
                {state?.busy === 'reopen'
                  ? t('taskInfoTab.comments.reopening', { defaultValue: 'Reopening…' })
                  : t('taskInfoTab.comments.reopen', { defaultValue: 'Reopen' })}
              </Button>
            )}
            <Tooltip
              title={
                isCollapsedResolved
                  ? t('taskInfoTab.comments.expandThread', { defaultValue: 'Expand thread' })
                  : t('taskInfoTab.comments.collapseThread', { defaultValue: 'Collapse thread' })
              }
            >
              <Button
                type="text"
                size="small"
                icon={isCollapsedResolved ? <DownOutlined /> : <UpOutlined />}
                aria-expanded={!isCollapsedResolved}
                aria-label={
                  isCollapsedResolved
                    ? t('taskInfoTab.comments.expandThread', { defaultValue: 'Expand thread' })
                    : t('taskInfoTab.comments.collapseThread', { defaultValue: 'Collapse thread' })
                }
                onClick={() => toggleInSet(setExpandedResolved, rootId)}
              />
            </Tooltip>
            {state?.error && (
              <span className="comment-action-error" role="alert">
                {t('taskInfoTab.comments.reopenFailed', { defaultValue: "Couldn't reopen thread." })}{' '}
                <button
                  type="button"
                  className="comment-action-retry"
                  onClick={() => retryActionsRef.current[rootId]?.()}
                >
                  {t('taskInfoTab.comments.retry', { defaultValue: 'Retry' })}
                </button>
              </span>
            )}
          </div>
        )}

        {!isCollapsedResolved && (
          <>
            {root ? renderComment(root) : <OrphanPlaceholder t={t} />}

            {root && !rootDeleted && (canMutateThreads || root.assignee) && !isResolved && (
              <ThreadActionRow
                t={t}
                canReply={canMutateThreads}
                canResolve={canMutateThreads}
                isResolved={false}
                isOwn={isCurrentUser(root.user_id)}
                actionState={state}
                assignee={root.assignee}
                pickerOptions={assigneeOptions}
                currentUserId={currentUserId}
                onReply={() => openReplyComposer(rootId)}
                onResolve={() => resolveThread(rootId)}
                onReopen={() => reopenThread(rootId)}
                onAssign={id => assignComment(rootId, id)}
                onRetry={() => retryActionsRef.current[rootId]?.()}
              />
            )}
            {root && isResolved && canMutateThreads && (
              <ThreadActionRow
                t={t}
                canReply={false}
                canResolve
                isResolved
                isOwn={isCurrentUser(root.user_id)}
                actionState={state}
                assignee={root.assignee}
                pickerOptions={assigneeOptions}
                currentUserId={currentUserId}
                onReply={() => undefined}
                onResolve={() => undefined}
                onReopen={() => reopenThread(rootId)}
                onAssign={() => undefined}
                onRetry={() => retryActionsRef.current[rootId]?.()}
              />
            )}

            {renderReplies(thread)}
          </>
        )}
      </div>
    );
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
      '--tc-error': token.colorError,
      '--tc-success': token.colorSuccess,
      '--tc-success-bg': token.colorSuccessBg,
      '--tc-success-border': token.colorSuccessBorder,
      '--tc-bg': token.colorBgContainer,
    };
    const body = Object.entries(vars)
      .map(([k, v]) => `${k}:${v};`)
      .join('');
    return `:root{${body}}`;
  }, [token]);
  const threads = useMemo(() => buildCommentThreads(visibleComments), [visibleComments]);
  const resolvedThreadsCount = threads.filter(th => th.isResolved).length;
  const displayedThreads = threads.filter(th => showResolved || !th.isResolved);

  return (
    <div
      className={`task-view-comments theme-${themeMode}`}
      ref={commentsViewRef}
    >
      <style>{threadCssText}</style>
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
                        open ? AppSumoUpsellEvents.UPGRADE_PROMPT_SHOWN : AppSumoUpsellEvents.UPGRADE_PROMPT_DISMISSED,
                        { feature: 'comment_history' }
                      );
                    }
                  }}
                  title={t('taskInfoTab.comments.historyLockedTitle', {
                    defaultValue: 'Comment History Locked',
                  })}
                  content={
                    <div style={{ maxWidth: 280, display: 'flex', flexDirection: 'column', gap: 12 }}>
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
                            trackAppSumoEvent(AppSumoUpsellEvents.LOCKED_HISTORY_VIEW_CLICKED, { feature: 'comment_history' });
                            trackAppSumoEvent(AppSumoUpsellEvents.UPGRADE_NOW_CLICKED, { feature: 'comment_history' });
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
            {resolvedThreadsCount > 0 && (
              <div className="comment-resolved-toggle">
                <Switch
                  size="small"
                  id="comment-show-resolved"
                  checked={showResolved}
                  onChange={setShowResolved}
                />
                <label htmlFor="comment-show-resolved">
                  {t('taskInfoTab.comments.showResolved', {
                    count: resolvedThreadsCount,
                    defaultValue: 'Show resolved ({{count}})',
                  })}
                </label>
              </div>
            )}
            {displayedThreads.length === 0 && resolvedThreadsCount > 0 && (
              <div className="comment-all-resolved">
                <span>{t('taskInfoTab.comments.allResolved', { defaultValue: 'All threads are resolved.' })}</span>
                <Button type="link" size="small" onClick={() => setShowResolved(true)}>
                  {t('taskInfoTab.comments.showResolved', {
                    count: resolvedThreadsCount,
                    defaultValue: 'Show resolved ({{count}})',
                  })}
                </Button>
              </div>
            )}
            {displayedThreads.map((thread, index) => {
              const first = thread.root ?? thread.replies[0];
              const prev = index > 0 ? displayedThreads[index - 1] : null;
              const prevFirst = prev ? (prev.root ?? prev.replies[0]) : null;
              const needsSeparator =
                index === 0 || isDifferentDay(first?.created_at || '', prevFirst?.created_at || '');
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
  );
};

export default TaskComments;
