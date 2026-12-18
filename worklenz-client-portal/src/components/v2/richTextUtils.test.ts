import { describe, expect, it } from 'vitest';
import { isRichHtml, sanitizeMessageHtml } from './richTextUtils';

describe('richTextUtils (read-only GFM)', () => {
  it('recognizes GFM tags as rich HTML', () => {
    expect(isRichHtml('<h4>Section</h4>')).toBe(true);
    expect(isRichHtml('<hr>')).toBe(true);
    expect(isRichHtml('<del>removed</del>')).toBe(true);
    expect(isRichHtml('<table><tr><th>Col</th></tr></table>')).toBe(true);
    expect(isRichHtml('plain text')).toBe(false);
  });

  it('allows GFM headings, hr, del, tables, and task lists while stripping XSS', () => {
    const input = [
      '<h4>Heading 4</h4>',
      '<hr>',
      '<del>old</del>',
      '<table><thead><tr><th align="left">H</th></tr></thead><tbody><tr><td>D</td></tr></tbody></table>',
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><input type="checkbox" checked disabled /><div>Done</div></li></ul>',
      '<input type="text" value="hack" />',
      '<div contenteditable="true">Editable</div>',
      '<label contenteditable="false"><input type="checkbox" /></label>',
      '<label contenteditable="true">BadLabel</label>',
      '<script>alert(1)</script>',
      '<a href="javascript:alert(1)">Bad</a>',
      '<a href="//evil.example/x">Proto</a>',
    ].join('');

    const output = sanitizeMessageHtml(input);
    expect(output).toContain('<h4>Heading 4</h4>');
    expect(output).toContain('<hr>');
    expect(output).toContain('<del>old</del>');
    expect(output).toContain('<table>');
    expect(output).toContain('<th align="left">H</th>');
    expect(output).toContain('data-type="taskList"');
    expect(output).toContain('data-checked="true"');
    expect(output).toContain('<label contenteditable="false"><input type="checkbox" disabled=""></label>');
    expect(output).not.toContain('type="text"');
    expect(output).not.toContain('contenteditable="true"');
    expect(output).not.toContain('<script>');
    expect(output).not.toContain('javascript:');
    expect(output).not.toContain('evil.example');
  });
});
