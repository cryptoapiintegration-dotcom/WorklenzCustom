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
