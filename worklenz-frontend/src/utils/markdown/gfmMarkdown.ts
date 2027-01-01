import { Marked, marked } from 'marked';
import TurndownService from 'turndown';
import {
  RICH_TEXT_URI_REGEX,
  sanitizeCommentContent,
  sanitizeRichTextDescription,
} from '../sanitizeInput';

export type MarkdownTarget = 'comment' | 'description';

export interface MarkdownMentionOption {
  id: string;
  name: string;
}

export interface MarkdownToHtmlOptions {
  target?: MarkdownTarget;
  mentionOptions?: MarkdownMentionOption[];
}

export interface HtmlToMarkdownOptions {
  mentionOptions?: MarkdownMentionOption[];
}

const SAFE_COLOR_REGEX = /^(?:#(?:[0-9a-f]{3,4}){1,2}|rgba?\([^)]+\)|hsla?\([^)]+\)|[a-z]+)$/i;

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A bare address as `marked` autolinks it. The group keeps the addresses in `split` results.
const BARE_URL_REGEX = /((?:https?:\/\/|www\.)[a-z0-9-][^\s<`]*)/i;

/** A bare address without the punctuation that ends the sentence around it. */
export const trimUrlPunctuation = (url: string): string => {
  const punctuation = url.match(/[.,;:!?)]+$/)?.[0];
  if (!punctuation) return url;
  // A last ")" that closes a "(" is a part of the address.
  const closesParen = punctuation === ')' && url.split('(').length >= url.split(')').length;
  return closesParen ? url : url.slice(0, -punctuation.length);
};

/** The line under a table header, such as "|---|:--:|". */
const TABLE_DELIMITER_ROW = /^(?=.*[|:])[\s|:-]*-[\s|:-]*$/;

/** Entities typed as text, such as "&lt;", must not be decoded when the Markdown is rendered. */
const escapeEntityStarts = (text: string): string => text.replace(/&(?=#?\w+;)/g, '&amp;');

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const convertLiToTaskItem = (li: Element, checkbox: Element): void => {
  const isChecked = checkbox.hasAttribute('checked');
  checkbox.remove();

  li.setAttribute('data-type', 'taskItem');
  li.setAttribute('data-checked', isChecked ? 'true' : 'false');
  li.classList.add('rich-task-item');
  if (isChecked) {
    li.classList.add('is-checked');
  }

  const doc = li.ownerDocument;
  const label = doc.createElement('label');
  label.setAttribute('contenteditable', 'false');
  const input = doc.createElement('input');
  input.setAttribute('type', 'checkbox');
  input.setAttribute('disabled', '');
  if (isChecked) {
    input.setAttribute('checked', 'checked');
  }
  label.appendChild(input);

  const contentDiv = doc.createElement('div');
  contentDiv.className = 'rich-task-item-content';

  const nestedLists: Element[] = [];
  const inlineNodes: Node[] = [];
  for (const child of Array.from(li.childNodes)) {
    if (child.nodeType === Node.ELEMENT_NODE && ((child as Element).tagName === 'UL' || (child as Element).tagName === 'OL')) {
      nestedLists.push(child as Element);
    } else {
      inlineNodes.push(child);
    }
  }

  if (inlineNodes.length === 1 && inlineNodes[0].nodeType === Node.ELEMENT_NODE && (inlineNodes[0] as Element).tagName === 'P') {
    const p = inlineNodes[0] as Element;
    if (p.firstChild?.nodeType === Node.TEXT_NODE) {
      p.firstChild.textContent = p.firstChild.textContent?.replace(/^\s+/, '') ?? '';
    }
    contentDiv.appendChild(p);
  } else {
    const p = doc.createElement('p');
    for (const node of inlineNodes) {
      p.appendChild(node);
    }
    if (p.firstChild?.nodeType === Node.TEXT_NODE) {
      p.firstChild.textContent = p.firstChild.textContent?.replace(/^\s+/, '') ?? '';
    }
    contentDiv.appendChild(p);
  }

  for (const nested of nestedLists) {
    contentDiv.appendChild(nested);
  }

  li.textContent = '';
  li.appendChild(label);
  li.appendChild(contentDiv);
};

/**
 * Преобразует стандартные чеклисты `marked` (`<ul><li><input type="checkbox">...`)
 * в структуру TipTap (`ul[data-type="taskList"] > li[data-type="taskItem"]`),
 * чтобы редактор и стили отображали их единообразно. Смешанные списки разделяются
 * на отдельные `taskList` и обычные `<ul>`.
 */
export const normalizeTaskListsInDom = (root: ParentNode): void => {
  const lists = Array.from(root.querySelectorAll('ul'));
  for (const ul of lists) {
    if (ul.getAttribute('data-type') === 'taskList') continue;

    const directItems = Array.from(ul.children).filter(child => child.tagName === 'LI');
    if (directItems.length === 0) continue;

    const itemEntries = directItems.map(li => ({
      li,
      checkbox: li.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]'),
    }));

    const hasCheckboxItem = itemEntries.some(entry => Boolean(entry.checkbox));
    if (!hasCheckboxItem) continue;

    const hasPlainItem = itemEntries.some(entry => !entry.checkbox);
    if (!hasPlainItem) {
      ul.setAttribute('data-type', 'taskList');
      ul.classList.add('rich-task-list');
      for (const entry of itemEntries) {
        if (entry.checkbox) {
          convertLiToTaskItem(entry.li, entry.checkbox);
        }
      }
      continue;
    }

    const doc = ul.ownerDocument;
    const replacementLists: HTMLUListElement[] = [];
    let currentGroupList: HTMLUListElement | null = null;
    let currentGroupIsTask: boolean | null = null;

    for (const entry of itemEntries) {
      const isTask = Boolean(entry.checkbox);
      if (!currentGroupList || currentGroupIsTask !== isTask) {
        currentGroupList = doc.createElement('ul');
        if (isTask) {
          currentGroupList.setAttribute('data-type', 'taskList');
          currentGroupList.classList.add('rich-task-list');
        }
        replacementLists.push(currentGroupList);
        currentGroupIsTask = isTask;
      }

      if (isTask && entry.checkbox) {
        convertLiToTaskItem(entry.li, entry.checkbox);
      }
      currentGroupList.appendChild(entry.li);
    }

    ul.replaceWith(...replacementLists);
  }
};

/** Where `@Name` in a text node means a mention of one of these members; longest names first. */
const mentionPattern = (sorted: MarkdownMentionOption[]): RegExp =>
  new RegExp(
    `(^|[\\s(>])@(${sorted.map(m => escapeRegex(m.name)).join('|')})(?=\\s|[.,;:!?)]|$)`,
    'gi'
  );

const byNameLength = (mentionOptions: MarkdownMentionOption[]): MarkdownMentionOption[] =>
  mentionOptions.filter(m => m.name?.trim()).sort((a, b) => b.name.length - a.name.length);

/**
 * Puts a word joiner after "@" wherever Markdown conversion would turn the text into a mention, so
 * that a quoted name stays text. Any other "@", as in links and package names, is left as it is.
 * Bare addresses are skipped: they become links, and link text is never turned into a mention.
 */
export const keepNamesAsText = (html: string, mentionOptions: MarkdownMentionOption[]): string => {
  const sorted = byNameLength(mentionOptions);
  if (sorted.length === 0) return html;

  const pattern = mentionPattern(sorted);
  const template = document.createElement('template');
  template.innerHTML = html;
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    node.data = node.data
      .split(BARE_URL_REGEX)
      .map((part, index) => (index % 2 ? part : part.replace(pattern, '$1@\u2060$2')))
      .join('');
  }
  return template.innerHTML;
};

/**
 * Восстанавливает `@Name` в HTML как TipTap mention-ноды (`span.mention`),
 * пропуская `<code>`, `<pre>`, `<a>` и уже существующие mention-теги.
 */
const restoreMentionsInDom = (root: ParentNode, mentionOptions: MarkdownMentionOption[]): void => {
  if (mentionOptions.length === 0) return;

  const sorted = byNameLength(mentionOptions);
  if (sorted.length === 0) return;

  const byLowerName = new Map<string, MarkdownMentionOption>();
  for (const item of sorted) {
    byLowerName.set(item.name.toLowerCase(), item);
  }

  const pattern = mentionPattern(sorted);

  const doc = root.ownerDocument || document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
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
    pattern.lastIndex = 0;
    if (!pattern.test(text)) continue;

    pattern.lastIndex = 0;
    const fragment = doc.createDocumentFragment();
    let lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = pattern.exec(text)) !== null) {
      const prefix = match[1];
      const matchedName = match[2];
      const option = byLowerName.get(matchedName.toLowerCase());
      if (!option) continue;

      const matchStart = match.index + prefix.length;
      if (matchStart > lastIndex) {
        fragment.appendChild(doc.createTextNode(text.slice(lastIndex, matchStart)));
      }

      const span = doc.createElement('span');
      span.className = 'mention';
      span.setAttribute('data-type', 'mention');
      span.setAttribute('data-id', option.id);
      span.setAttribute('data-label', option.name);
      span.textContent = `@${option.name}`;
      fragment.appendChild(span);

      lastIndex = match.index + match[0].length;
    }

    if (lastIndex < text.length) {
      fragment.appendChild(doc.createTextNode(text.slice(lastIndex)));
    }

    textNode.parentNode?.replaceChild(fragment, textNode);
  }
};

const UNSAFE_URI_REGEX = /^(?:(?:javascript|vbscript|data):|[/\\]{2})/i;

/**
 * Comments cannot hold images, and the sanitizer drops addresses it does not allow. Both would
 * lose the address, also on saving an edit: an image becomes a link, and a link or image with a
 * disallowed address stays as written. A link that would run script or leave for another host
 * without saying so (`//host`) keeps only its label.
 */
const commentMarked = new Marked({
  renderer: {
    link({ href, raw }) {
      if (RICH_TEXT_URI_REGEX.test(href) || UNSAFE_URI_REGEX.test(href)) return false;
      return this.text({ type: 'text', raw, text: raw });
    },
    image({ href, title, raw, text }) {
      if (!RICH_TEXT_URI_REGEX.test(href)) return this.text({ type: 'text', raw, text: raw });
      const label = text || href;
      const tokens = [{ type: 'text' as const, raw: label, text: label }];
      return this.link({ type: 'link', href, title, raw, text: label, tokens });
    },
  },
  walkTokens(token) {
    if (token.type !== 'link') return;
    // A linked image (a badge) keeps the link around it, so only its label is left inside.
    token.tokens = token.tokens?.map(child =>
      child.type === 'image'
        ? { type: 'text', raw: child.raw, text: child.text || child.href }
        : child
    );
  },
});

/**
 * Конвертирует GFM Markdown в санитизированный HTML для комментариев или описаний.
 */
export const markdownToHtml = (
  markdown: string | null | undefined,
  options: MarkdownToHtmlOptions = {}
): string => {
  const { target = 'comment', mentionOptions = [] } = options;
  const trimmed = typeof markdown === 'string' ? markdown.trim() : '';
  if (!trimmed) return '';

  const parser = target === 'comment' ? commentMarked : marked;
  const rendered = parser.parse(trimmed, { gfm: true, breaks: true, async: false });
  let rawHtml = typeof rendered === 'string' ? rendered.trim() : escapeHtml(trimmed);

  if (typeof document !== 'undefined') {
    const template = document.createElement('template');
    template.innerHTML = rawHtml;
    normalizeTaskListsInDom(template.content);
    if (mentionOptions.length > 0) {
      restoreMentionsInDom(template.content, mentionOptions);
    }
    rawHtml = template.innerHTML;
  }

  return target === 'comment'
    ? sanitizeCommentContent(rawHtml)
    : sanitizeRichTextDescription(rawHtml);
};

/** Raw HTML that Markdown cannot reinterpret: one line, with its syntax characters as entities. */
const toSingleLineHtml = (element: HTMLElement): string => {
  const copy = element.cloneNode(true) as HTMLElement;
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const text = walker.currentNode as Text;
    // Code is not Markdown either, but GFM would still turn the addresses in it into links.
    const special = text.parentElement?.closest('pre, code')
      ? /[\\`*_[\]~\n.:@]/g
      : /[\\`*_[\]~\n]/g;
    // Private-use delimiters survive serialization, unlike a literal `&`.
    text.data = text.data.replace(special, char => `\uE000${char.charCodeAt(0)}\uE001`);
  }
  return copy.outerHTML.replace(/\uE000(\d+)\uE001/g, '&#$1;').replace(/\n/g, ' ');
};

/** Private-use marks around a block in a table cell, so the cell cleanup cannot touch text. */
const CELL_BLOCK_START = '\uE002';
const CELL_BLOCK_END = '\uE003';

const createTurndownService = (mentionOptions?: MarkdownMentionOption[]): TurndownService => {
  const turndown = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '*',
    strongDelimiter: '**',
  });

  // Typed text such as "Array<string>" or "&lt;" must not turn into HTML when the Markdown is
  // rendered, "~~a~~" must not be struck through, and rows of "|" must not become a table. Code
  // blocks and inline code are not escaped by Turndown.
  const escapeMarkdown = turndown.escape.bind(turndown);
  turndown.escape = (text: string) => {
    let escaped = escapeEntityStarts(escapeMarkdown(text))
      .replace(/<(?=[a-z/!?])/gi, '&lt;')
      // Turndown may have escaped the first one already; a typed backslash stays as it is.
      .replace(/\\\\|\\?~/g, match => (match === '\\\\' ? match : '\\~'));
    // Table cells escape "|" themselves, so the dashes are what stops a table here.
    if (TABLE_DELIMITER_ROW.test(text)) escaped = escaped.replace(/\\?-/g, '\\-');
    return escaped;
  };

  // Зачёркивание (GFM)
  turndown.addRule('strikethrough', {
    filter: node => node.nodeName === 'DEL' || node.nodeName === 'S' || node.nodeName === 'STRIKE',
    replacement: content => `~~${content}~~`,
  });

  // Подчёркивание (безопасный inline HTML)
  turndown.addRule('underline', {
    filter: 'u',
    replacement: content => (content ? `<u>${content}</u>` : ''),
  });

  // Упоминания (@mention)
  turndown.addRule('mention', {
    filter: node =>
      node.nodeName === 'SPAN' &&
      (node.getAttribute('data-type') === 'mention' ||
        node.classList.contains('mention') ||
        node.classList.contains('mentions')),
    replacement: (_content, node) => {
      const el = node as HTMLElement;
      const id = el.getAttribute('data-id')?.trim() || '';
      const rawLabel = el.getAttribute('data-label') || el.textContent || '';
      const cleanLabel = rawLabel.replace(/^@/, '').trim();
      if (!cleanLabel) return '';

      if (mentionOptions && id) {
        const matchesByName = mentionOptions.filter(
          m => m.name.toLowerCase() === cleanLabel.toLowerCase()
        );
        if (matchesByName.length === 1 && matchesByName[0].id === id) {
          return `@${cleanLabel}`;
        }
        return `<span class="mention" data-type="mention" data-id="${escapeHtml(id)}" data-label="${escapeHtml(cleanLabel)}">@${escapeHtml(cleanLabel)}</span>`;
      }

      return `@${cleanLabel}`;
    },
  });

  // Инлайновый цвет текста (сохраняем валидированный цвет как безопасный inline HTML)
  turndown.addRule('colorSpan', {
    filter: node =>
      node.nodeName === 'SPAN' &&
      !node.classList.contains('mention') &&
      !node.classList.contains('mentions') &&
      node.getAttribute('data-type') !== 'mention',
    replacement: (content, node) => {
      if (!content) return '';
      const el = node as HTMLElement;
      const rawStyle = el.getAttribute('style') || '';
      const match = rawStyle.match(/(?:^|;)\s*color\s*:\s*([^;]+)/i);
      if (match) {
        const val = match[1].trim();
        if (SAFE_COLOR_REGEX.test(val)) {
          return `<span style="color: ${escapeHtml(val)};">${content}</span>`;
        }
      }
      return content;
    },
  });

  // Чеклисты TipTap (ul[data-type="taskList"] > li[data-type="taskItem"])
  turndown.addRule('taskList', {
    filter: node => node.nodeName === 'UL' && node.getAttribute('data-type') === 'taskList',
    replacement: content => `\n\n${content.replace(/^\n+|\n+$/g, '')}\n\n`,
  });

  turndown.addRule('taskItem', {
    filter: node => {
      if (node.nodeName !== 'LI') return false;
      if (node.getAttribute('data-type') === 'taskItem') return true;
      return Boolean((node as HTMLElement).querySelector(':scope > input[type="checkbox"], :scope > label > input[type="checkbox"]'));
    },
    replacement: (content, node) => {
      const el = node as HTMLElement;
      const checkbox = el.querySelector(':scope > input[type="checkbox"], :scope > label > input[type="checkbox"]') as HTMLInputElement | null;
      const isChecked =
        el.getAttribute('data-checked') === 'true' ||
        Boolean(checkbox?.checked || checkbox?.hasAttribute('checked'));

      const cleaned = content
        .replace(/^\n+/, '')
        .replace(/\n+$/, '')
        .replace(/\n/gm, '\n  ');

      return `- [${isChecked ? 'x' : ' '}] ${cleaned}\n`;
    },
  });

  // Игнорируем чекбокс-инпуты внутри taskItem, так как маркер формируется в правиле taskItem
  turndown.addRule('taskCheckboxInput', {
    filter: node =>
      node.nodeName === 'INPUT' &&
      node.getAttribute('type') === 'checkbox' &&
      Boolean((node as HTMLElement).closest('li[data-type="taskItem"], li')),
    replacement: () => '',
  });

  // GFM pipe-таблицы
  turndown.addRule('table', {
    filter: 'table',
    replacement: (_content, node) => {
      const table = node as HTMLTableElement;
      const rows = Array.from(table.children).flatMap(child => {
        if (child.tagName === 'TR') return [child];
        if (child.tagName === 'THEAD' || child.tagName === 'TBODY' || child.tagName === 'TFOOT') {
          return Array.from(child.children).filter(c => c.tagName === 'TR');
        }
        return [];
      });
      if (rows.length === 0) return '';

      const matrix = rows.map(row =>
        Array.from(row.children)
          .filter(cell => cell.tagName === 'TH' || cell.tagName === 'TD')
          .map(cell => {
            // The element itself, not its markup: rules below need to see that they are in a cell.
            const cellMd = turndown.turndown(cell as HTMLElement)
              .replace(/\n+/g, '<br>')
              .replace(/\|/g, '\\|')
              // A collapsible block is a block already; a break next to it would add up on every switch.
              .replace(/(?:\s*<br>)+\s*(?=\uE002)/g, '')
              .replace(/\uE003(?:\s*<br>)+\s*/g, '')
              .replace(/[\uE002\uE003]/g, '')
              .trim();
            return cellMd || ' ';
          })
      ).filter(r => r.length > 0);

      if (matrix.length === 0) return '';

      const colCount = Math.max(...matrix.map(r => r.length));
      const firstRowCells = Array.from(rows[0].children).filter(
        cell => cell.tagName === 'TH' || cell.tagName === 'TD'
      );
      const alignments = Array.from({ length: colCount }, (_, idx) => {
        const cell = firstRowCells[idx] as HTMLElement | undefined;
        const align = (cell?.getAttribute('align') || cell?.style?.textAlign || '').toLowerCase().trim();
        if (align === 'left') return ':---';
        if (align === 'center') return ':---:';
        if (align === 'right') return '---:';
        return '---';
      });

      const padRow = (row: string[]) => {
        const padded = [...row];
        while (padded.length < colCount) padded.push(' ');
        return `| ${padded.join(' | ')} |`;
      };

      const header = padRow(matrix[0]);
      const separator = `| ${alignments.join(' | ')} |`;
      const body = matrix.slice(1).map(padRow);

      return `\n\n${[header, separator, ...body].join('\n')}\n\n`;
    },
  });

  // Collapsible blocks stay raw HTML; the blank lines let GFM parse the body as Markdown.
  turndown.addRule('details', {
    filter: node => node.nodeName === 'DETAILS',
    replacement: (content, node) => {
      const el = node as HTMLElement;
      // A table row is a single line, so there the whole block stays HTML.
      if (el.closest('td, th')) {
        return `\n\n${CELL_BLOCK_START}${toSingleLineHtml(el)}${CELL_BLOCK_END}\n\n`;
      }
      const summary = Array.from(el.children).find(child => child.tagName === 'SUMMARY');
      // A blank line would end the raw HTML block of the summary.
      const summaryHtml = (summary?.innerHTML ?? '').replace(/\s*\n\s*/g, ' ').trim();
      const open = el.hasAttribute('open') ? ' open' : '';
      const body = content.replace(/^\n+|\n+$/g, '');

      return `\n\n<details${open}>\n<summary>${summaryHtml}</summary>\n\n${body}\n\n</details>\n\n`;
    },
  });

  // The summary is written by the details rule above.
  turndown.addRule('summary', {
    filter: node => node.nodeName === 'SUMMARY' && node.parentNode?.nodeName === 'DETAILS',
    replacement: () => '',
  });

  return turndown;
};

const sharedTurndown = createTurndownService();

/**
 * Takes bare addresses out of the text before Markdown escaping: GFM links an address together with
 * the backslashes inside it, which changes where the link leads. Link text and code keep the usual
 * rules, and so do table cells and summaries, whose text is not written as plain Markdown.
 */
const holdBareUrls = (html: string): { html: string; urls: string[] } => {
  const urls: string[] = [];
  if (!BARE_URL_REGEX.test(html)) return { html, urls };

  const template = document.createElement('template');
  template.innerHTML = html;
  const walker = document.createTreeWalker(template.content, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode as Text;
    if (node.parentElement?.closest('a, code, pre, td, th, summary')) continue;
    node.data = node.data
      .split(BARE_URL_REGEX)
      .map((part, index) => (index % 2 ? `\uE004${urls.push(part) - 1}\uE005` : part))
      .join('');
  }
  return { html: template.innerHTML, urls };
};

/**
 * GFM leaves a final "_", "*" or "~" out of a bare address. Such an address is written as an
 * explicit link: "<...>", or "[...](http://...)" for one without a scheme. A "www." inside a longer
 * word is not an address to GFM and stays as typed.
 */
const writeBareUrl = (
  url: string,
  preceding: string,
  escapeText: (text: string) => string
): string => {
  const address = trimUrlPunctuation(url);
  // An open "(" means the trimmed ")" was a part of the address, which GFM keeps.
  const isWhole = address.split('(').length <= address.split(')').length;
  if (isWhole && /^[^<>]*[_*~]$/.test(address)) {
    const rest = url.slice(address.length);
    if (/^http/i.test(address)) return `<${address}>${rest}`;
    if (/^$|[\s(*_~]/.test(preceding)) {
      const destination = escapeEntityStarts(address.replace(/[\\()]/g, '\\$&'));
      return `[${escapeText(address)}](http://${destination})${rest}`;
    }
  }
  return escapeEntityStarts(url);
};

/**
 * Конвертирует HTML комментария или описания в GFM Markdown,
 * сохраняя таблицы, чекбоксы, блоки кода, ссылки и `@mentions`.
 */
export const htmlToMarkdown = (
  html: string | null | undefined,
  options: HtmlToMarkdownOptions = {}
): string => {
  if (!html || !html.trim()) return '';
  const service = options.mentionOptions ? createTurndownService(options.mentionOptions) : sharedTurndown;
  const held = holdBareUrls(html);
  return service
    .turndown(held.html)
    .replace(/\uE004(\d+)\uE005/g, (_placeholder, index, offset: number, markdown: string) =>
      writeBareUrl(held.urls[Number(index)], markdown.charAt(offset - 1), text =>
        service.escape(text)
      )
    )
    .replace(/\n{3,}/g, '\n\n')
    .trim();
};

/**
 * Определяет, похож ли plain-text из буфера обмена на GFM Markdown,
 * чтобы умная вставка срабатывала без ложных срабатываний на обычном тексте и URL.
 */
export const looksLikeMarkdown = (text: string): boolean => {
  if (!text) return false;
  const trimmed = text.trim();
  if (!trimmed) return false;

  // Collapsible block
  if (/^<details[\s>]/i.test(trimmed)) return true;

  // Fenced code block
  if (/^```[\s\S]*```$/m.test(trimmed) || /^```[a-z0-9_-]*\n/im.test(trimmed)) return true;

  // Заголовок Markdown (# Title)
  if (/^#{1,6}\s+\S/m.test(trimmed)) return true;

  // Чеклист (- [ ] / - [x])
  if (/^\s*[-*+]\s+\[[ xX]\]\s+\S/m.test(trimmed)) return true;

  // Цитата (> quote)
  if (/^>\s+\S/m.test(trimmed)) return true;

  // Горизонтальная линия (---, ***, ___) отдельной строкой
  if (/^(?:---|\*\*\*|___)\s*$/m.test(trimmed)) return true;

  // GFM-таблица (строка с | и строка разделителя | --- |)
  if (/^\|.+\|\s*\n\|[\s:|-]+\|/m.test(trimmed)) return true;

  // Ссылка [label](https://...) или [label](/path)
  if (/\[[^\]]+\]\((?:https?:\/\/|mailto:|\/)[^)]+\)/i.test(trimmed)) return true;

  // Явный inline-синтаксис: **bold**, ~~strike~~, `code`
  if (/\*\*[^*\n]+\*\*|~~[^~\n]+~~|`[^`\n]+`/.test(trimmed)) return true;

  // Несколько пунктов маркированного или нумерованного списка
  const listMatches = trimmed.match(/^\s*(?:[-*+]|\d+\.)\s+\S/gm);
  if (listMatches && listMatches.length >= 2) return true;

  return false;
};
