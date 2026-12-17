import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { RichTextContent } from '../RichTextContent';

describe('RichTextContent', () => {
  it('sets base --rich-message-border and --rich-message-hover from theme tokens and lets style override them', () => {
    const { rerender } = render(
      <ConfigProvider theme={{ token: { colorBorder: '#123456', colorFillTertiary: '#abcdef' } }}>
        <RichTextContent
          text="<p>Hello <strong>Client</strong></p>"
          renderPlain={text => <span>{text}</span>}
        />
      </ConfigProvider>
    );

    const container = screen.getByText('Client').closest('.rich-message-content') as HTMLElement;
    expect(container).toBeInTheDocument();
    expect(container.style.getPropertyValue('--rich-message-border')).toBe('#123456');
    expect(container.style.getPropertyValue('--rich-message-hover')).toBe('#abcdef');

    rerender(
      <ConfigProvider theme={{ token: { colorBorder: '#123456', colorFillTertiary: '#abcdef' } }}>
        <RichTextContent
          text="<p>Hello <strong>Client</strong></p>"
          renderPlain={text => <span>{text}</span>}
          style={{ '--rich-message-border': '#654321' } as React.CSSProperties}
        />
      </ConfigProvider>
    );

    expect(container.style.getPropertyValue('--rich-message-border')).toBe('#654321');
    expect(container.style.getPropertyValue('--rich-message-hover')).toBe('#abcdef');
  });
});
