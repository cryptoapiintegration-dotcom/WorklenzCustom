import { marked } from 'marked';
import { markdownToHtml } from '@/utils/markdown';
import { sanitizeCommentContent } from '@/utils/sanitizeInput';

/**
 * Преобразует plain-text URL (`http://` / `https://`) в кликабельные ссылки,
 * не затрагивая текст внутри `<a>`, `<code>`, `<pre>` и атрибутов HTML-тегов.
 */
export const linkifyUrls = (content: string): string => {
  if (!content) return '';

  const URL_REGEX = /(https?:\/\/[^\s<>"'`]+)/gi;

  if (typeof document === 'undefined') {
    return content;
  }

  const template = document.createElement('template');
  template.innerHTML = content;

  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let node = walker.nextNode();
  while (node) {
    const parentEl = node.parentElement;
    if (!parentEl?.closest('a, code, pre') && node.textContent && /https?:\/\//i.test(node.textContent)) {
      textNodes.push(node as Text);
    }
    node = walker.nextNode();
  }

  for (const textNode of textNodes) {
    const text = textNode.textContent || '';
    URL_REGEX.lastIndex = 0;
    if (!URL_REGEX.test(text)) continue;

    URL_REGEX.lastIndex = 0;
    const fragment = document.createDocumentFragment();
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = URL_REGEX.exec(text)) !== null) {
      let rawUrl = match[0];
      // Отсекаем завершающую пунктуацию, не являющуюся частью URL
      const trailingPunct = rawUrl.match(/[.,;:!?)]+$/);
      if (trailingPunct) {
        const openParens = (rawUrl.match(/\(/g) || []).length;
        const closeParens = (rawUrl.match(/\)/g) || []).length;
        if (!(trailingPunct[0] === ')' && openParens >= closeParens)) {
          rawUrl = rawUrl.slice(0, -trailingPunct[0].length);
        }
      }

      if (match.index > lastIndex) {
        fragment.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
      }

      const anchor = document.createElement('a');
      anchor.setAttribute('href', rawUrl);
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer nofollow');
      anchor.className = 'comment-link';
      anchor.textContent = rawUrl.replace(/^https?:\/\//i, '');
      fragment.appendChild(anchor);

      lastIndex = match.index + rawUrl.length;
    }

    if (lastIndex < text.length) {
      fragment.appendChild(document.createTextNode(text.slice(lastIndex)));
    }

    textNode.parentNode?.replaceChild(fragment, textNode);
  }

  return template.innerHTML;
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

const BLOCK_SELECTOR =
  'p, div, ul, ol, li, table, thead, tbody, tfoot, tr, td, th, pre, blockquote, h1, h2, h3, h4, h5, h6, hr, details, summary';
const BLOCK_TAG_REGEX = /<(?:p|div|ul|ol|li|table|pre|blockquote|h[1-6]|hr|details|summary)\b/i;
// Elements whose direct text is comment text, so a newline there is a line break the author typed.
const FLOW_SELECTOR = 'blockquote, div, li, details';
// Elements that hold only other elements, so a newline there is source formatting.
const STRUCTURE_SELECTOR = 'ul, ol, table, thead, tbody, tfoot, tr';

/**
 * Tells stored HTML from Markdown and plain text. Tags quoted in Markdown code do not count.
 */
const hasBlockHtml = (content: string): boolean => {
  if (!BLOCK_TAG_REGEX.test(content)) return false;
  let found = false;
  marked.walkTokens(marked.lexer(content, { gfm: true, breaks: true }), token => {
    if (token.type === 'html' && BLOCK_TAG_REGEX.test(token.raw)) found = true;
  });
  return found;
};

const textNodesOf = (node: Node): Text[] => {
  if (node.nodeType === Node.TEXT_NODE) return [node as Text];
  if ((node as Element).matches?.('pre, code')) return [];
  return Array.from(node.childNodes).flatMap(textNodesOf);
};

const insertLineBreaks = (node: Text) => {
  const lines = node.data.split('\n');
  if (lines.length === 1) return;
  const nodes = lines.flatMap((line, index) =>
    index === 0 ? [line] : [document.createElement('br'), line]
  );
  node.replaceWith(...nodes);
};

/** Handles one run of inline nodes standing between block elements. */
const normalizeInlineRun = (run: ChildNode[]) => {
  const texts = run.flatMap(textNodesOf);
  const hasContent = run.some(
    node => node.nodeType === Node.ELEMENT_NODE || (node.textContent || '').trim() !== ''
  );
  if (!hasContent) {
    texts.filter(node => node.data.includes('\n')).forEach(node => node.remove());
    return;
  }
  const first = texts[0];
  const last = texts[texts.length - 1];
  if (first && first === run[0]) first.data = first.data.replace(/^\s*\n\s*/, '');
  if (last && last === run[run.length - 1]) last.data = last.data.replace(/\s*\n\s*$/, '');
  texts.forEach(insertLineBreaks);
};

const normalizeContainer = (container: Node, keepLineBreaks: boolean) => {
  let run: ChildNode[] = [];
  const flush = () => {
    if (run.length === 0) return;
    if (keepLineBreaks) normalizeInlineRun(run);
    else run.filter(node => !(node.textContent || '').trim()).forEach(node => node.remove());
    run = [];
  };
  Array.from(container.childNodes).forEach(node => {
    if (node.nodeType === Node.ELEMENT_NODE && (node as Element).matches(BLOCK_SELECTOR)) flush();
    else run.push(node);
  });
  flush();
};

/** A newline inside a paragraph is source formatting, while its runs of spaces are the author's. */
const joinSourceLines = (paragraph: Element) => {
  textNodesOf(paragraph).forEach(node => {
    if (node === paragraph.firstChild) node.data = node.data.replace(/^\s*\n\s*/, '');
    if (node === paragraph.lastChild) node.data = node.data.replace(/\s*\n\s*$/, '');
    node.data = node.data.replace(/\s*\n\s*/g, ' ');
  });
};

/**
 * A browser does not draw the newline that ends a code block, while the editor shows it as an empty
 * line. Two newlines at the end are lines of the code.
 */
const dropFinalCodeNewline = (pre: Element) => {
  const last = (pre.querySelector(':scope > code') ?? pre).lastChild;
  if (last?.nodeType === Node.TEXT_NODE) {
    (last as Text).data = (last as Text).data.replace(/(?<!\n)\n$/, '');
  }
};

/**
 * Removes newlines that only format the HTML source and keeps the ones that are part of the text.
 */
const normalizeLineBreaks = (root: DocumentFragment) => {
  // Markdown renderers write "<br>\n"; the newline would be a second break under `pre-wrap`.
  root.querySelectorAll('br').forEach(br => {
    const next = br.nextSibling;
    if (next?.nodeType === Node.TEXT_NODE && !br.closest('pre')) {
      (next as Text).data = (next as Text).data.replace(/^\n/, '');
    }
  });
  root.querySelectorAll(FLOW_SELECTOR).forEach(el => normalizeContainer(el, true));
  root.querySelectorAll(STRUCTURE_SELECTOR).forEach(el => normalizeContainer(el, false));
  normalizeContainer(root, true);
  root.querySelectorAll('p').forEach(joinSourceLines);
  root.querySelectorAll('pre').forEach(dropFinalCodeNewline);
};

/**
 * Leaves one element per mention. The API wraps the name in its own span, also inside the
 * mention span written by the editor.
 */
const flattenMentions = (root: DocumentFragment) => {
  root.querySelectorAll('.mention, .mentions').forEach(el => {
    if (el.parentElement?.closest('.mention, .mentions')) return;
    el.textContent = (el.textContent || '').trim();
    el.setAttribute('class', 'mentions');
  });
};

const decodeEntities = (text: string): string =>
  text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

const markdownCommentToHtml = (content: string): string => {
  // Text posted through the API is stored entity-encoded, which hides quote markers from Markdown.
  const source = content
    .replace(/^ {0,3}(?:&gt; ?)+/gm, marker => marker.replace(/&gt;/g, '>'))
    .replace(/(<br\s*\/?>)\n/gi, '$1');
  const template = document.createElement('template');
  template.innerHTML = markdownToHtml(source, { target: 'comment' });
  // Markdown shows code literally, so stored entities and mention spans must be resolved here.
  template.content.querySelectorAll('code').forEach(code => {
    const text = (code.textContent || '').replace(
      /<span class="mentions">\s*([^<]*?)\s*<\/span>/g,
      '$1'
    );
    code.textContent = decodeEntities(text);
  });
  return template.innerHTML;
};

export interface FormatCommentOptions {
  /** Names to highlight where the stored text has a bare `@name`. */
  mentionNames?: string[];
  /** Skips display-only decoration, so that saving an edit does not store it. */
  forEditor?: boolean;
}

/**
 * Turns stored comment content (editor HTML, Markdown or plain text) into the HTML shown in the
 * drawer, the task list and the comment editor. The result is always sanitized.
 *
 * @param content - Stored comment content
 * @param options - Mention names and editor mode
 * @returns Sanitized HTML, or an empty string for empty content
 */
export const formatCommentContent = (
  content: string,
  { mentionNames, forEditor = false }: FormatCommentOptions = {}
): string => {
  if (!content?.trim()) return '';
  const source = content.replace(/\r\n?/g, '\n');

  const template = document.createElement('template');
  template.innerHTML = hasBlockHtml(source) ? source : markdownCommentToHtml(source);
  normalizeLineBreaks(template.content);

  let html = template.innerHTML;
  if (!forEditor) {
    const names = mentionNames?.length
      ? mentionNames
      : Array.from(source.matchAll(/@(\w+)/g), match => match[1]);
    html = linkifyUrls(processMentions(html, names));
  }
  template.innerHTML = html;
  flattenMentions(template.content);

  return sanitizeCommentContent(template.innerHTML);
};
