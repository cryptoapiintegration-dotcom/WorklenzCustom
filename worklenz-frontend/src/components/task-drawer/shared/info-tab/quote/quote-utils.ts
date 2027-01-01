export const QUOTE_EVENT = 'task-comment-quote';
export interface QuoteEventDetail {
  taskId: string;
  html: string;
}

export const COMMENT_LINK_PREFIX = '/worklenz/c/';
/**
 * The author line of a quote taken from a comment: the link that opens the quoted comment. Not
 * `:first-child`: the API sends the line breaks of a quote posted from Markdown as `<br>` elements.
 */
export const QUOTE_AUTHOR_SELECTOR = `blockquote > p:first-of-type > a:first-child[href^="${COMMENT_LINK_PREFIX}"]`;
export const MAX_EXCERPT_LENGTH = 500;

const BLOCK_SELECTOR =
  'address,article,details,div,h1,h2,h3,h4,h5,h6,li,ol,p,pre,section,summary,table,tr,ul';
const CLOSED_DETAILS_SELECTOR = 'details:not([open])';

const escapeHtml = (value: string): string =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const toElement = (node: Node): Element | null =>
  node instanceof Element ? node : node.parentElement;

/**
 * Returns the selection when it lies inside one quotable text: an element marked with
 * `data-quote-source`.
 */
export const readQuoteSelection = (
  selection: Selection | null
): { source: HTMLElement; range: Range } | null => {
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const source = toElement(range.startContainer)?.closest<HTMLElement>('[data-quote-source]');
  if (!source) return null;
  if (!source.contains(range.endContainer)) {
    // A triple click ends the range at the start of a later element; the buttons of the comment
    // footer in between are not selected text.
    const overflow = range.cloneRange();
    overflow.setStart(source, source.childNodes.length);
    const beyond = overflow.cloneContents();
    beyond.querySelectorAll('button').forEach(button => button.remove());
    if (beyond.textContent?.trim()) return null;
    range.setEnd(source, source.childNodes.length);
  }
  // Words of a quote inside a comment belong to someone else and must not be signed by its author.
  if (source.dataset.quoteSource === 'comment') {
    const quote = toElement(range.commonAncestorContainer)?.closest('blockquote');
    if (quote && source.contains(quote)) return null;
  }
  return { source, range };
};

/**
 * A copy of the selected nodes without what the page does not show: a range that crosses a closed
 * collapsible block also holds its hidden body.
 */
const cloneShownContents = (range: Range): DocumentFragment => {
  const fragment = range.cloneContents();
  const closed: ParentNode[] = Array.from(fragment.querySelectorAll(CLOSED_DETAILS_SELECTOR));
  // A range inside one block holds its title and body without the <details> element itself.
  if (toElement(range.commonAncestorContainer)?.matches(CLOSED_DETAILS_SELECTOR)) {
    closed.push(fragment);
  }
  closed.forEach(block => {
    Array.from(block.childNodes).forEach(child => {
      if (!(child instanceof Element && child.tagName === 'SUMMARY')) child.remove();
    });
  });
  return fragment;
};

/**
 * Posted comments show a bare address without its scheme. Such a link selected as a whole is quoted
 * by its address, or the quote would not be a link.
 */
const isShortenedLink = (link: Element, text: string): boolean =>
  text !== '' &&
  link.textContent === text &&
  (link.getAttribute('href') ?? '').replace(/^https?:\/\//i, '') === text;

/** An address that the text ends with. */
const ENDING_ADDRESS = /(?:https?:\/\/|www\.)\S*$/i;

/**
 * Cuts long text. A part of an address would lead elsewhere, so an address that does not fit is left
 * out, unless the text starts with it. "…" is kept apart from an address, or it would join it.
 */
const cutExcerpt = (text: string): string => {
  // Array.from keeps surrogate pairs (emoji) whole.
  const characters = Array.from(text);
  if (characters.length <= MAX_EXCERPT_LENGTH) return text;
  const cut = characters.slice(0, MAX_EXCERPT_LENGTH).join('');
  const address = ENDING_ADDRESS.exec(cut);
  if (!address) return `${cut}…`;
  const whole = address[0] + /^\S*/.exec(text.slice(cut.length))![0];
  const before = cut.slice(0, address.index).trimEnd();
  if (whole === address[0]) return `${cut} …`;
  if (before) return ENDING_ADDRESS.test(before) ? `${before} …` : `${before}…`;
  return whole === text ? text : `${whole} …`;
};

/** Selected text as plain lines: nested quotes and hidden text are dropped, long text is cut. */
export const getExcerpt = (range: Range): string => {
  const fragment = cloneShownContents(range);
  fragment.querySelectorAll('blockquote').forEach(quote => quote.remove());

  let text = '';
  const walk = (node: Node, isPreformatted: boolean) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.textContent ?? '';
      text += isPreformatted ? value : value.replace(/\s+/g, ' ');
      return;
    }
    if (!(node instanceof Element)) return;
    if (node.tagName === 'A' && isShortenedLink(node, node.textContent ?? '')) {
      text += node.getAttribute('href');
      return;
    }
    if (node.tagName === 'BR') {
      text += '\n';
      return;
    }
    const isBlock = node.matches(BLOCK_SELECTOR);
    if (isBlock) text += '\n';
    else if (node.tagName === 'TD' || node.tagName === 'TH') text += ' ';
    node.childNodes.forEach(child => walk(child, isPreformatted || node.tagName === 'PRE'));
    if (isBlock) text += '\n';
  };
  const ancestor = toElement(range.commonAncestorContainer);
  const isPreformatted = Boolean(ancestor?.closest('pre'));
  // A selection inside one link clones only its text.
  const link = ancestor?.closest('a');
  if (link && isShortenedLink(link, range.toString())) text = link.getAttribute('href')!;
  else fragment.childNodes.forEach(node => walk(node, isPreformatted));

  const lines = text
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .join('\n');
  return cutExcerpt(lines);
};

export type QuoteOrigin = { commentId: string; author: string } | { descriptionLabel: string };

export const buildQuoteHtml = (origin: QuoteOrigin, excerpt: string): string => {
  const title =
    'commentId' in origin
      ? `<a href="${COMMENT_LINK_PREFIX}${escapeHtml(origin.commentId)}">${escapeHtml(origin.author)}</a>`
      : `<strong>${escapeHtml(origin.descriptionLabel)}</strong>`;
  const body = excerpt.split('\n').map(escapeHtml).join('<br>');
  return `<blockquote><p>${title}</p><p>${body}</p></blockquote>`;
};

export const quotedCommentId = (link: Element): string =>
  (link.getAttribute('href') ?? '').slice(COMMENT_LINK_PREFIX.length);

/** Replaces the excerpt of quotes whose comment has been deleted. Display only. */
export const markDeletedQuotes = (
  html: string,
  deletedIds: ReadonlySet<string>,
  deletedLabel: string
): string => {
  if (deletedIds.size === 0 || !html.includes(COMMENT_LINK_PREFIX)) return html;
  const template = document.createElement('template');
  template.innerHTML = html;
  template.content.querySelectorAll(QUOTE_AUTHOR_SELECTOR).forEach(link => {
    if (!deletedIds.has(quotedCommentId(link))) return;
    const title = link.parentElement!;
    const quote = title.parentElement!;
    const notice = document.createElement('p');
    const emphasis = document.createElement('em');
    emphasis.textContent = deletedLabel;
    notice.appendChild(emphasis);
    title.replaceChildren(link);
    quote.replaceChildren(title, notice);
  });
  return template.innerHTML;
};
