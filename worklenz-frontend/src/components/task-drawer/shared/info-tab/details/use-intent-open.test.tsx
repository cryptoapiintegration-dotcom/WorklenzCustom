import React from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DatePicker } from 'antd';
import { useIntentOpen } from './use-intent-open';

const keyEvent = (key: string) => ({ key }) as React.KeyboardEvent<HTMLElement>;

describe('useIntentOpen', () => {
  it('ignores an open request that comes from keyboard focus alone (Tab through the bar)', () => {
    const { result } = renderHook(() => useIntentOpen(true));
    expect(result.current.open).toBe(false);

    act(() => result.current.onOpenChange?.(true));
    expect(result.current.open).toBe(false);
  });

  it('opens after a pointer press', () => {
    const { result } = renderHook(() => useIntentOpen(true));
    act(() => result.current.onMouseDown?.());
    act(() => result.current.onOpenChange?.(true));
    expect(result.current.open).toBe(true);
  });

  it.each(['Enter', ' ', 'ArrowDown'])('opens after the %j key', key => {
    const { result } = renderHook(() => useIntentOpen(true));
    act(() => result.current.onKeyDown?.(keyEvent(key)));
    act(() => result.current.onOpenChange?.(true));
    expect(result.current.open).toBe(true);
  });

  it('does not treat other keys (Tab, letters) as intent to open', () => {
    const { result } = renderHook(() => useIntentOpen(true));
    act(() => result.current.onKeyDown?.(keyEvent('Tab')));
    act(() => result.current.onKeyDown?.(keyEvent('a')));
    act(() => result.current.onOpenChange?.(true));
    expect(result.current.open).toBe(false);
  });

  it('requires fresh intent after the picker closes or the input blurs', () => {
    const { result } = renderHook(() => useIntentOpen(true));
    act(() => result.current.onMouseDown?.());
    act(() => result.current.onOpenChange?.(true));
    act(() => result.current.onOpenChange?.(false));
    expect(result.current.open).toBe(false);

    act(() => result.current.onOpenChange?.(true));
    expect(result.current.open).toBe(false);

    act(() => result.current.onMouseDown?.());
    act(() => result.current.onBlur?.());
    act(() => result.current.onOpenChange?.(true));
    expect(result.current.open).toBe(false);
  });

  it('returns no props (uncontrolled picker) when disabled, e.g. in the expanded form', () => {
    const { result } = renderHook(() => useIntentOpen(false));
    expect(result.current).toEqual({});
  });

  it('opens a real AntD DatePicker on click when enabled', () => {
    const Picker = () => <DatePicker aria-label="Due date" {...useIntentOpen(true)} />;
    render(<Picker />);
    const input = screen.getByLabelText('Due date');
    fireEvent.mouseDown(input);
    fireEvent.focus(input);
    fireEvent.click(input);
    expect(document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)')).not.toBeNull();
  });
});
