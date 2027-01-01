import { describe, expect, it } from 'vitest';
import { formatCommentContent, linkifyUrls } from './commentContentUtils';

describe('linkifyUrls', () => {
  it('converts plain-text URLs into safe anchor tags', () => {
    const input = '<p>Visit https://example.com/docs?a=1&amp;b=2 for details.</p>';
    const output = linkifyUrls(input);

    expect(output).toContain('href="https://example.com/docs?a=1&amp;b=2"');
    expect(output).toContain('target="_blank"');
    expect(output).toContain('rel="noopener noreferrer nofollow"');
    expect(output).toContain('class="comment-link"');
    expect(output).toContain('>example.com/docs?a=1&amp;b=2</a>');
  });

  it('does not touch URLs inside <code>, <pre>, <a>, or HTML attributes', () => {
    const input = [
      '<p>Inline: <code>https://inline.example.com/path</code></p>',
      '<pre><code>curl https://pre.example.com/api</code></pre>',
      '<p>Link: <a href="https://existing.example.com" data-url="https://attr.example.com">https://existing.example.com</a></p>',
    ].join('');

    const output = linkifyUrls(input);

    expect(output).toContain('<code>https://inline.example.com/path</code>');
    expect(output).toContain('<pre><code>curl https://pre.example.com/api</code></pre>');
    expect(output).toContain('href="https://existing.example.com"');
    expect(output).toContain('>https://existing.example.com</a>');
    expect((output.match(/<a /g) || []).length).toBe(1);
  });
});

/** Parses formatted output, so that assertions do not depend on serialization details. */
const render = (content: string, options?: Parameters<typeof formatCommentContent>[1]) => {
  const root = document.createElement('div');
  root.innerHTML = formatCommentContent(content, options);
  return root;
};

const texts = (root: Element, selector: string) =>
  Array.from(root.querySelectorAll(selector), el => el.textContent);

describe('formatCommentContent', () => {
  it('keeps the line breaks of legacy plain text', () => {
    const root = render('first line\nsecond line\r\n\r\nnew paragraph');

    expect(root.querySelectorAll('p')).toHaveLength(2);
    expect(root.querySelectorAll('br')).toHaveLength(1);
  });

  it('renders raw Markdown', () => {
    const root = render('## Title\n\n**bold**\n\n- one\n- two');

    expect(texts(root, 'h2')).toEqual(['Title']);
    expect(texts(root, 'strong')).toEqual(['bold']);
    expect(texts(root, 'li')).toEqual(['one', 'two']);
  });

  it('renders a quote and literal characters of entity-encoded API text', () => {
    const root = render(
      '&gt; quoted\n\na &lt; b &amp;&amp; c `x &lt; y &amp;&amp; z`\n\n```\nif (a &gt; b) {}\n```'
    );

    expect(texts(root, 'blockquote p')).toEqual(['quoted']);
    expect(root.textContent).toContain('a < b && c');
    expect(texts(root, 'code')).toEqual(['x < y && z', 'if (a > b) {}']);
  });

  it.each([
    [
      'editor',
      '<p>a</p><ul><li><p>one</p></li></ul><blockquote><p>q</p></blockquote><pre><code>x\ny</code></pre>',
    ],
    [
      'Markdown mode',
      '<p>a</p>\n<ul>\n<li>one</li>\n</ul>\n<blockquote>\n<p>q</p>\n</blockquote>\n<pre><code>x\ny\n</code></pre>\n',
    ],
  ])('adds no line breaks to %s HTML', (_source, html) => {
    const root = render(html);

    expect(root.querySelectorAll('br')).toHaveLength(0);
    expect(texts(root, 'li')).toEqual(['one']);
    expect(root.querySelector('pre')?.textContent).toContain('x\ny');
    Array.from(root.childNodes).forEach(node => expect(node.nodeType).toBe(Node.ELEMENT_NODE));
  });

  it('does not break twice after a Markdown renderer line break', () => {
    const root = render('<p>a<br>\nb</p>');

    expect(root.innerHTML).toBe('<p>a<br>b</p>');
  });

  it('keeps the line breaks of text written next to a quote block', () => {
    const root = render('<blockquote>quoted</blockquote>Line one\nLine two');

    expect(root.innerHTML).toBe('<blockquote>quoted</blockquote>Line one<br>Line two');
  });

  it('treats tags quoted in Markdown code as text', () => {
    const root = render('use `<div>` here\nand **bold**');

    expect(texts(root, 'code')).toEqual(['<div>']);
    expect(texts(root, 'strong')).toEqual(['bold']);
    expect(root.querySelector('div')).toBeNull();
  });

  it.each([
    [
      'editor',
      '<p>Hi <span class="mention" data-type="mention" data-id="m1" data-label="Ann Lee"><span class="mentions"> @Ann Lee </span></span>!</p>',
    ],
    ['API text', 'Hi <span class="mentions"> @Ann Lee </span>!'],
    ['bare name', 'Hi @Ann Lee!'],
  ])('renders a mention from %s once', (_source, content) => {
    const root = render(content, { mentionNames: ['Ann Lee'] });

    expect(texts(root, '.mention, .mentions')).toEqual(['@Ann Lee']);
    expect(root.textContent?.trim()).toBe('Hi @Ann Lee!');
  });

  it('shows a mention written inside code by name', () => {
    const root = render('run `<span class="mentions"> @Ann </span>`');

    expect(texts(root, 'code')).toEqual(['@Ann']);
  });

  it('gives the editor the same HTML without link decoration', () => {
    const root = render('see https://example.com/a', { forEditor: true });

    expect(texts(root, 'a')).toEqual(['https://example.com/a']);
    expect(root.querySelector('.comment-link')).toBeNull();
  });

  it.each([
    ['HTML', '<p onclick="x()">a<img src=x onerror="x()"><script>x()</script></p>'],
    ['Markdown', '[a](javascript:x()) <img src=x onerror="x()"> <script>x()</script>'],
    ['code', '```\n</code><img src=x onerror="x()">\n```'],
    ['encoded code', '`&lt;img src=x onerror="x()"&gt;`'],
  ])('keeps script payloads inert in %s', (_source, content) => {
    const root = render(content);

    expect(root.querySelector('script, img, [onclick], [onerror]')).toBeNull();
    expect(root.querySelector('a[href^="javascript"]')).toBeNull();
  });

  it.each([false, true])('keeps a Markdown image as a link (forEditor: %s)', forEditor => {
    const html = formatCommentContent(
      'Screenshot:\n\n![failing chart](https://example.com/c.png?a=1&amp;b=2)\n\n![](/files/x.png)',
      { forEditor }
    );
    const root = document.createElement('div');
    root.innerHTML = html;

    const links = Array.from(root.querySelectorAll('a'));
    expect(links.map(a => a.getAttribute('href'))).toEqual([
      'https://example.com/c.png?a=1&b=2',
      '/files/x.png',
    ]);
    expect(links.map(a => a.textContent)).toEqual(['failing chart', '/files/x.png']);
    expect(texts(root, 'p').every(text => text !== '')).toBe(true);
  });

  it('keeps the outer address of a linked image', () => {
    const root = render('[![build](https://example.com/b.svg)](https://example.com/ci)');

    expect(root.querySelectorAll('a')).toHaveLength(1);
    expect(root.querySelector('a')?.getAttribute('href')).toBe('https://example.com/ci');
    expect(root.textContent?.trim()).toBe('build');
  });

  it.each(['[docs](www.example.com)', '![chart](./chart.png)', '![x](data:image/png;base64,AAAA)'])(
    'shows %s as written because its address is not allowed',
    content => {
      const root = render(content);

      expect(root.querySelector('a[href], img')).toBeNull();
      expect(root.textContent?.trim()).toBe(content);
    }
  );

  it('keeps runs of spaces and drops source newlines inside a paragraph', () => {
    expect(render('<p>col1      col2</p>').textContent).toBe('col1      col2');
    expect(render('<p>\n  one\n  <code>x</code>\n  two\n</p>').innerHTML).toBe(
      '<p>one <code>x</code> two</p>'
    );
  });

  it.each([
    [
      'Markdown mode HTML',
      '<details>\n<summary>More</summary>\n<p>one<br>\ntwo</p>\n<pre><code>a\nb\n</code></pre>\n</details>\n',
      '<details><summary>More</summary><p>one<br>two</p><pre><code>a\nb</code></pre></details>',
    ],
    [
      'plain newlines sent through the API',
      '<details>\n<summary>More</summary>\none\ntwo\n</details>',
      '<details><summary>More</summary>one<br>two</details>',
    ],
  ])('keeps the lines of a closed collapsible block: %s', (_source, content, html) => {
    expect(render(content).innerHTML).toBe(html);
  });

  it('keeps the empty lines that end a code block', () => {
    expect(render('<pre><code>a\n\n</code></pre>').querySelector('code')?.textContent).toBe('a\n\n');
  });

  it('returns nothing for empty content', () => {
    expect(formatCommentContent('  \n ')).toBe('');
  });
});
