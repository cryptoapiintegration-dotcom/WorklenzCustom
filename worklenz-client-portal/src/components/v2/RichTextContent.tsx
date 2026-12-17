import { useMemo, type CSSProperties, type ReactNode } from 'react';
import { theme } from 'antd';
import { isRichHtml, sanitizeMessageHtml } from './richTextUtils';
import './rich-text.css';

interface RichTextContentProps {
  /** A message body: sanitized HTML from the composer, or plain text from before rich text existed. */
  text: string;
  /** Rendered instead of the HTML when the body is legacy plain text (keeps @Name highlighting). */
  renderPlain: (text: string) => ReactNode;
  /** CSS variable overrides, e.g. the mention chip colors that suit the bubble. */
  style?: CSSProperties;
}

const SAFE_CLASSES = new Set([
  'mention',
  'mentions',
  'rich-task-list',
  'rich-task-item',
  'is-checked',
  'rich-task-item-content',
  'rich-code-block',
  'rich-blockquote',
  'rich-table',
]);

/** Makes links open safely, enforces disabled checkboxes, and keeps only allowlisted classes. */
const keepSafeLinks = (html: string): string => {
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll('a').forEach(link => {
    link.setAttribute('target', '_blank');
    link.setAttribute('rel', 'noopener noreferrer nofollow');
  });
  template.content.querySelectorAll('input').forEach(input => {
    input.setAttribute('type', 'checkbox');
    input.setAttribute('disabled', '');
  });
  template.content.querySelectorAll('[class]').forEach(element => {
    const isCodeEl = element.tagName === 'CODE' || element.tagName === 'PRE';
    const filtered = Array.from(element.classList).filter(
      cls => SAFE_CLASSES.has(cls) || (isCodeEl && /^language-[a-z0-9_-]+$/i.test(cls))
    );
    if (filtered.length > 0) {
      element.setAttribute('class', filtered.join(' '));
    } else {
      element.removeAttribute('class');
    }
  });
  return template.innerHTML;
};

export const RichTextContent = ({ text, renderPlain, style }: RichTextContentProps) => {
  const { token } = theme.useToken();
  const html = useMemo(() => (isRichHtml(text) ? keepSafeLinks(sanitizeMessageHtml(text)) : null), [text]);

  if (html === null) return <>{renderPlain(text)}</>;
  const mergedStyle = {
    '--rich-message-border': token.colorBorder,
    '--rich-message-hover': token.colorFillTertiary,
    ...style,
  } as CSSProperties;
  return (
    <div
      className="rich-message-content"
      style={mergedStyle}
      // The HTML was sanitized above: allow-listed tags and attributes, http(s)/mailto links only.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};
