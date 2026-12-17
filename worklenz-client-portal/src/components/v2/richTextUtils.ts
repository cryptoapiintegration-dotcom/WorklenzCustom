import DOMPurify from 'dompurify';

const TAG = /<[^>]*>/g;

/** Visible text of a stored value (HTML or legacy plain text), for length and emptiness checks. */
export const richTextToPlain = (value: string | null | undefined): string => {
  if (!value) return '';
  if (!/<\/?[a-z][^>]*>/i.test(value)) return value.trim();
  const template = document.createElement('template');
  template.innerHTML = value.replace(/<\/(p|li|h[1-6]|blockquote|pre)>|<br\s*\/?>/gi, ' ');
  return (template.content.textContent ?? value.replace(TAG, ' ')).replace(/\s+/g, ' ').trim();
};

/** True when the value has no visible text. */
export const isRichTextEmpty = (value: string | null | undefined): boolean => richTextToPlain(value) === '';

const ALLOWED_TAGS = [
  'p', 'br', 'hr',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'strong', 'b', 'em', 'i', 'u', 's', 'del', 'strike',
  'ul', 'ol', 'li',
  'a', 'blockquote', 'code', 'pre',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
  'span', 'label', 'input', 'div',
];
const ALLOWED_ATTR = [
  'href', 'target', 'rel', 'class',
  'start', 'data-type', 'data-id', 'data-label', 'data-checked',
  'type', 'checked', 'disabled', 'aria-label', 'contenteditable',
  'colspan', 'rowspan', 'align',
];
const HTML_PATTERN = /<\/?(?:p|br|hr|h[1-6]|strong|b|em|i|u|s|del|strike|ul|ol|li|a|blockquote|code|pre|table|thead|tbody|tr|th|td|span|div)\b[^>]*>/i;

/** True when the body carries composer markup rather than being a plain-text message. */
export const isRichHtml = (text: string): boolean => HTML_PATTERN.test(text);

const CLIENT_PORTAL_SANITIZE_MARKER = '__worklenzClientPortalSanitize';
let clientPortalHookInstalled = false;

const installClientPortalSanitizeHook = (): void => {
  if (clientPortalHookInstalled || typeof DOMPurify.addHook !== 'function') return;
  clientPortalHookInstalled = true;

  DOMPurify.addHook('afterSanitizeAttributes', (node, _data, config) => {
    if (!(config as Record<string, unknown> | undefined)?.[CLIENT_PORTAL_SANITIZE_MARKER]) return;

    if (node.tagName === 'INPUT') {
      node.setAttribute('type', 'checkbox');
      node.setAttribute('disabled', '');
    }

    if (node.hasAttribute('contenteditable')) {
      if (node.tagName === 'LABEL' && node.getAttribute('contenteditable') === 'false') {
        node.setAttribute('contenteditable', 'false');
      } else {
        node.removeAttribute('contenteditable');
      }
    }
  });
};

/** Sanitizes at render time too, since the table can be written by other paths than the composer. */
export const sanitizeMessageHtml = (html: string): string => {
  installClientPortalSanitizeHook();
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    ADD_URI_SAFE_ATTR: ['colspan', 'rowspan', 'align', 'start', 'type', 'checked', 'disabled', 'aria-label', 'contenteditable', 'target', 'rel'],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto):|\/(?![/\\]))/i,
    [CLIENT_PORTAL_SANITIZE_MARKER]: true,
  } as Parameters<typeof DOMPurify.sanitize>[1]);
};
