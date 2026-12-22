import { useCallback, useRef, useState } from 'react';

/**
 * Controlled open state for a `Dropdown` / `Popover` trigger. It feeds `aria-expanded` and, when
 * the popup closes while focus is still inside it (or has fallen back to `body`), returns focus to
 * the trigger so `Esc` leaves the user on the chip (TAS-19 §3.2). When the chip is gone by then
 * (its last value was removed from inside the popup, so the collapsed bar hides it) focus goes to
 * the Details toggle instead of falling to `<body>`.
 */
export const useReturnFocusOnClose = <T extends HTMLElement = HTMLButtonElement>() => {
  const [open, setOpenState] = useState(false);
  const triggerRef = useRef<T | null>(null);
  const sectionRef = useRef<Element | null>(null);

  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    if (next) {
      // The trigger may be unmounted or hidden by the time the popup closes; remember its section.
      sectionRef.current = triggerRef.current?.closest('.wl-details-section') ?? null;
      return;
    }
    // Wait for the popup to unmount so `document.activeElement` reflects where focus ended up.
    window.setTimeout(() => {
      const active = document.activeElement;
      const trigger = triggerRef.current;
      const focusLost = !active || active === document.body;
      const focusInPopup =
        !!active && !trigger?.contains(active) && !!active.closest('.ant-dropdown, .ant-popover');
      if (!focusLost && !focusInPopup) return;
      if (trigger?.isConnected) {
        trigger.focus({ preventScroll: true });
        if (document.activeElement === trigger) return;
      }
      // Chip hidden (display: none) or unmounted: keep focus inside Details.
      sectionRef.current
        ?.querySelector<HTMLElement>('.wl-details-toggle')
        ?.focus({ preventScroll: true });
    }, 0);
  }, []);

  return { open, setOpen, triggerRef };
};

export default useReturnFocusOnClose;
