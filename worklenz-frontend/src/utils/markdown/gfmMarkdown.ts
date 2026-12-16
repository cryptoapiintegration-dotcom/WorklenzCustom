import { marked } from 'marked';
import TurndownService from 'turndown';
import { sanitizeCommentContent, sanitizeRichTextDescription } from '../sanitizeInput';

export type MarkdownTarget = 'comment' | 'description';

export interface MarkdownMentionOption {
  id: string;
  name: string;
}

export interface MarkdownToHtmlOptions {
  target?: MarkdownTarget;
  mentionOptions?: MarkdownMentionOption[];
}

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const escapeHtml = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/**
 * Преобразует стандартные чеклисты `marked` (`<ul><li><input type="checkbox">...`)
 * в структуру TipTap (`ul[data-type="taskList"] > li[data-type="taskItem"]`),
 * чтобы редактор и стили отображали их единообразно.
 */
const normalizeTaskListsInDom = (root: ParentNode): void => {
  const lists = Array.from(root.querySelectorAll('ul'));
  for (const ul of lists) {
    if (ul.getAttribute('data-type') === 'taskList') continue;

    const directItems = Array.from(ul.children).filter(child => child.tagName === 'LI');
    if (directItems.length === 0) continue;

    const hasCheckboxItem = directItems.some(li => {
      const firstInput = li.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]');
      return Boolean(firstInput);
    });
    if (!hasCheckboxItem) continue;

    ul.setAttribute('data-type', 'taskList');
    ul.classList.add('rich-task-list');

    for (const li of directItems) {
      const checkbox = li.querySelector(':scope > input[type="checkbox"], :scope > p > input[type="checkbox"]');
      if (!checkbox) continue;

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
    }
  }
};

/**
 * Восстанавливает `@Name` в HTML как TipTap mention-ноды (`span.mention`),
 * пропуская `<code>`, `<pre>`, `<a>` и уже существующие mention-теги.
 */
const restoreMentionsInDom = (root: ParentNode, mentionOptions: MarkdownMentionOption[]): void => {
  if (mentionOptions.length === 0) return;

  const sorted = [...mentionOptions]
    .filter(m => m.name?.trim())
    .sort((a, b) => b.name.length - a.name.length);
  if (sorted.length === 0) return;

  const byLowerName = new Map<string, MarkdownMentionOption>();
  for (const item of sorted) {
    byLowerName.set(item.name.toLowerCase(), item);
  }

  const pattern = new RegExp(
    `(^|[\\s(>])@(${sorted.map(m => escapeRegex(m.name)).join('|')})(?=\\s|[.,;:!?)]|$)`,
    'gi'
  );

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

  const rendered = marked.parse(trimmed, { gfm: true, breaks: true, async: false });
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

const createTurndownService = (): TurndownService => {
  const turndown = new TurndownService({
    headingStyle: 'atx',
    hr: '---',
    bulletListMarker: '-',
    codeBlockStyle: 'fenced',
    fence: '```',
    emDelimiter: '*',
    strongDelimiter: '**',
  });

  // Зачёркивание (GFM)
  turndown.addRule('strikethrough', {
    filter: node => node.nodeName === 'DEL' || node.nodeName === 'S' || node.nodeName === 'STRIKE',
    replacement: content => `~~${content}~~`,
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
      const rawLabel = el.getAttribute('data-label') || el.textContent || '';
      const cleanLabel = rawLabel.replace(/^@/, '').trim();
      return cleanLabel ? `@${cleanLabel}` : '';
    },
  });

  // Инлайновый цвет текста (в GFM нет цвета, сохраняем содержимое)
  turndown.addRule('colorSpan', {
    filter: node =>
      node.nodeName === 'SPAN' &&
      !node.classList.contains('mention') &&
      !node.classList.contains('mentions') &&
      node.getAttribute('data-type') !== 'mention',
    replacement: content => content,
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
      const checkbox = el.querySelector('input[type="checkbox"]') as HTMLInputElement | null;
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
      const rows = Array.from(table.querySelectorAll('tr'));
      if (rows.length === 0) return '';

      const matrix = rows.map(row =>
        Array.from(row.children)
          .filter(cell => cell.tagName === 'TH' || cell.tagName === 'TD')
          .map(cell => {
            const cellMd = turndown.turndown((cell as HTMLElement).innerHTML)
              .replace(/\n+/g, '<br>')
              .replace(/\|/g, '\\|')
              .trim();
            return cellMd || ' ';
          })
      ).filter(r => r.length > 0);

      if (matrix.length === 0) return '';

      const colCount = Math.max(...matrix.map(r => r.length));
      const padRow = (row: string[]) => {
        const padded = [...row];
        while (padded.length < colCount) padded.push(' ');
        return `| ${padded.join(' | ')} |`;
      };

      const header = padRow(matrix[0]);
      const separator = `| ${Array(colCount).fill('---').join(' | ')} |`;
      const body = matrix.slice(1).map(padRow);

      return `\n\n${[header, separator, ...body].join('\n')}\n\n`;
    },
  });

  return turndown;
};

const sharedTurndown = createTurndownService();

/**
 * Конвертирует HTML комментария или описания в GFM Markdown,
 * сохраняя таблицы, чекбоксы, блоки кода, ссылки и `@mentions`.
 */
export const htmlToMarkdown = (html: string | null | undefined): string => {
  if (!html || !html.trim()) return '';
  return sharedTurndown.turndown(html).replace(/\n{3,}/g, '\n\n').trim();
};

/**
 * Определяет, похож ли plain-text из буфера обмена на GFM Markdown,
 * чтобы умная вставка срабатывала без ложных срабатываний на обычном тексте и URL.
 */
export const looksLikeMarkdown = (text: string): boolean => {
  if (!text) return false;
  const trimmed = text.trim();
  if (!trimmed) return false;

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
