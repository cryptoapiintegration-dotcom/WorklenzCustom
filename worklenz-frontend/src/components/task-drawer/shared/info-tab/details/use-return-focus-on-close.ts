import { useCallback, useRef, useState } from 'react';

/**
 * Controlled open state for a `Dropdown` / `Popover` trigger. It feeds `aria-expanded` and, when
 * the popup closes while focus is still inside it (or has fallen back to `body`), returns focus to
 * the trigger so `Esc` leaves the user on the chip (TAS-19 §3.2).
 */
export const useReturnFocusOnClose = <T extends HTMLElement = HTMLButtonElement>() => {
  const [open, setOpenState] = useState(false);
  const triggerRef = useRef<T | null>(null);

  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    if (next) return;
    // Wait for the popup to unmount so `document.activeElement` reflects where focus ended up.
    window.setTimeout(() => {
      const active = document.activeElement;
      const trigger = triggerRef.current;
      if (!trigger || !trigger.isConnected) return;
      const focusLost = !active || active === document.body;
      const focusInPopup = !!active && !trigger.contains(active) && !!active.closest('.ant-dropdown, .ant-popover');
      if (focusLost || focusInPopup) trigger.focus({ preventScroll: true });
    }, 0);
  }, []);

  return { open, setOpen, triggerRef };
};

export default useReturnFocusOnClose;
