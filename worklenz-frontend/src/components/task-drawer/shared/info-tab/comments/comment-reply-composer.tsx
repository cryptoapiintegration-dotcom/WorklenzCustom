import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Tooltip, Typography, message } from '@/shared/antd-imports';
import { CloseOutlined, PaperClipOutlined, LoadingOutlined, ExclamationCircleFilled } from '@ant-design/icons';
import { TFunction } from 'i18next';
import {
  RichCommentEditor,
  RichCommentChange,
  MentionMemberOption,
} from '@/components/common/rich-comment-editor';
import { ITaskAttachment } from '@/types/tasks/task-attachment-view-model';

const MAX_REPLY_LENGTH = 5000;
const MAX_FILES = 5;
const ATTACHMENT_SIZE_LIMIT_BYTES = 25 * 1024 * 1024;

export interface IReplyDraft {
  html: string;
  text: string;
  mentions: { team_member_id: string; name: string }[];
  attachments: ITaskAttachment[];
}

export const EMPTY_REPLY_DRAFT: IReplyDraft = {
  html: '',
  text: '',
  mentions: [],
  attachments: [],
};

const readAsDataUrl = (file: File): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = error => reject(error);
  });

interface ReplyComposerProps {
  t: TFunction;
  parentName?: string;
  taskId: string;
  projectId?: string;
  draft: IReplyDraft;
  onDraftChange: (draft: IReplyDraft) => void;
  mentionOptions: MentionMemberOption[];
  themeMode: string;
  canAttachLargeFiles: boolean;
  onSubmit: (draft: IReplyDraft) => Promise<boolean>;
  onClose: () => void;
}

/** Inline composer for a thread; always posts to the root comment. Replies cannot carry an assignee (backend rule). */
export const ReplyComposer = ({
  t,
  parentName,
  taskId,
  projectId,
  draft,
  onDraftChange,
  mentionOptions,
  themeMode,
  canAttachLargeFiles,
  onSubmit,
  onClose,
}: ReplyComposerProps) => {
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState(false);
  const sendingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef(draft);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);

  useEffect(() => {
    containerRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);

  const canSend = draft.text.trim().length > 0 || draft.attachments.length > 0;

  const send = useCallback(async () => {
    const current = draftRef.current;
    if (sendingRef.current) return;
    if (!(current.text.trim().length > 0 || current.attachments.length > 0)) return;
    sendingRef.current = true;
    setSending(true);
    setFailed(false);
    try {
      const ok = await onSubmit(current);
      if (!ok) setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }, [onSubmit]);

  const handleChange = ({ html, text, mentions }: RichCommentChange) => {
    onDraftChange({
      ...draftRef.current,
      html,
      text,
      mentions: mentions.map(m => ({ team_member_id: m.id, name: m.name })),
    });
  };

  const handleFiles = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!files.length || !projectId) return;
    if (draftRef.current.attachments.length + files.length > MAX_FILES) {
      message.error(
        t('taskInfoTab.comments.maxFilesError', {
          count: MAX_FILES,
          defaultValue: 'You can only upload a maximum of {{count}} files',
        })
      );
      return;
    }
    if (!canAttachLargeFiles && files.some(f => f.size > ATTACHMENT_SIZE_LIMIT_BYTES)) {
      message.warning(
        t('taskInfoTab.comments.fileTooLargeToSend', {
          defaultValue:
            'Files over 25MB in comments require the Business plan. Remove this file or upgrade to continue.',
        })
      );
      return;
    }
    try {
      const added: ITaskAttachment[] = [];
      for (const file of files) {
        added.push({
          file: await readAsDataUrl(file),
          file_name: file.name,
          project_id: projectId,
          task_id: taskId,
          size: file.size,
        });
      }
      onDraftChange({ ...draftRef.current, attachments: [...draftRef.current.attachments, ...added] });
    } catch {
      message.error(
        t('taskInfoTab.comments.processFilesError', { defaultValue: 'Failed to process files' })
      );
    }
  };

  const removeFile = (index: number) =>
    onDraftChange({
      ...draftRef.current,
      attachments: draftRef.current.attachments.filter((_, i) => i !== index),
    });

  return (
    <div
      className="comment-reply-composer"
      ref={containerRef}
      data-testid="reply-composer"
      onKeyDown={e => {
        if (e.key === 'Escape' && !draft.text.trim() && draft.attachments.length === 0) {
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="comment-reply-composer-header">
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          {t('taskInfoTab.comments.replyingTo', {
            name: parentName ?? '',
            defaultValue: 'Replying to {{name}}',
          })}
        </Typography.Text>
        <Tooltip title={t('taskInfoTab.comments.cancel', { defaultValue: 'Cancel' })}>
          <button
            type="button"
            className="comment-reply-composer-close"
            aria-label={t('taskInfoTab.comments.cancel', { defaultValue: 'Cancel' })}
            onClick={onClose}
          >
            <CloseOutlined style={{ fontSize: 10 }} />
          </button>
        </Tooltip>
      </div>

      <RichCommentEditor
        placeholder={t('taskInfoTab.comments.replyPlaceholder', { defaultValue: 'Write a reply…' })}
        mentionOptions={mentionOptions}
        autoFocus
        value={draft.html}
        controlled
        onChange={handleChange}
        onSubmit={send}
        themeMode={themeMode as 'light' | 'dark'}
        maxLength={MAX_REPLY_LENGTH}
        minHeight={60}
        maxHeight={160}
        disabled={sending}
      />

      {draft.attachments.length > 0 && (
        <ul className="comment-reply-files" aria-label={t('taskInfoTab.comments.attachFiles', { defaultValue: 'Attach Files' })}>
          {draft.attachments.map((file, index) => (
            <li key={`${file.file_name}-${index}`}>
              <PaperClipOutlined style={{ fontSize: 11 }} />
              <span className="comment-reply-file-name">{file.file_name}</span>
              <button
                type="button"
                aria-label={`${t('taskInfoTab.comments.delete', { defaultValue: 'Delete' })} ${file.file_name}`}
                onClick={() => removeFile(index)}
                disabled={sending}
              >
                <CloseOutlined style={{ fontSize: 9 }} />
              </button>
            </li>
          ))}
        </ul>
      )}

      {failed && (
        <div className="comment-action-error" role="alert">
          <ExclamationCircleFilled style={{ fontSize: 12 }} />{' '}
          {t('taskInfoTab.comments.replyFailed', { defaultValue: 'Failed to send reply. Try again.' })}
        </div>
      )}

      <div className="comment-reply-composer-footer">
        <input
          type="file"
          ref={fileInputRef}
          style={{ display: 'none' }}
          multiple
          onChange={handleFiles}
          data-testid="reply-file-input"
        />
        <Tooltip title={t('taskInfoTab.comments.attachFiles', { defaultValue: 'Attach Files' })}>
          <Button
            size="small"
            type="text"
            icon={<PaperClipOutlined />}
            aria-label={t('taskInfoTab.comments.attachFiles', { defaultValue: 'Attach Files' })}
            disabled={sending || draft.attachments.length >= MAX_FILES}
            onClick={() => fileInputRef.current?.click()}
          />
        </Tooltip>
        <span className="comment-reply-composer-spacer" />
        <Typography.Text type="secondary" className="comment-reply-hint">
          {t('taskInfoTab.comments.pressCmdEnterToSubmit', {
            defaultValue: 'Press Ctrl+Enter (or Cmd+Enter) to submit',
          })}
        </Typography.Text>
        <Button size="small" onClick={onClose} disabled={sending}>
          {t('taskInfoTab.comments.cancel', { defaultValue: 'Cancel' })}
        </Button>
        <Button size="small" type="primary" disabled={!canSend} loading={sending} onClick={send}
          icon={sending ? <LoadingOutlined /> : undefined}>
          {t('taskInfoTab.comments.sendReply', { defaultValue: 'Reply' })}
        </Button>
      </div>
    </div>
  );
};
