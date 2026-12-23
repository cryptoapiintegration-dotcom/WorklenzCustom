import React from 'react';
import { render, screen, act } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useReturnFocusOnClose } from './use-return-focus-on-close';

let controls: { setOpen: (open: boolean) => void } | null = null;

const Harness = ({ chipHidden }: { chipHidden: boolean }) => {
  const { setOpen, triggerRef } = useReturnFocusOnClose<HTMLButtonElement>();
  controls = { setOpen };
  return (
    <section className="wl-details-section">
      <button type="button" className="wl-details-toggle">
        Details
      </button>
      <div style={{ display: chipHidden ? 'none' : undefined }}>
        <button type="button" ref={triggerRef}>
          chip
        </button>
      </div>
    </section>
  );
};

const closeFromBody = async () => {
  act(() => controls?.setOpen(true));
  (document.activeElement as HTMLElement | null)?.blur();
  act(() => controls?.setOpen(false));
  await act(async () => {
    await new Promise(resolve => window.setTimeout(resolve, 10));
  });
};

describe('useReturnFocusOnClose', () => {
  it('returns focus to the chip when the popup closes and focus fell to <body>', async () => {
    render(<Harness chipHidden={false} />);
    await closeFromBody();
    expect(screen.getByText('chip')).toHaveFocus();
  });

  it('falls back to the Details toggle when the chip cannot take focus (hidden or removed)', async () => {
    const { rerender, container } = render(<Harness chipHidden={false} />);
    act(() => controls?.setOpen(true));
    // The collapsed bar hides the chip once its value is gone; a hidden chip refuses focus.
    const chip = screen.getByText('chip');
    chip.focus = () => undefined;
    rerender(<Harness chipHidden />);
    (document.activeElement as HTMLElement | null)?.blur();
    act(() => controls?.setOpen(false));
    await act(async () => {
      await new Promise(resolve => window.setTimeout(resolve, 10));
    });
    expect(container.querySelector('.wl-details-toggle')).toHaveFocus();
  });
});
