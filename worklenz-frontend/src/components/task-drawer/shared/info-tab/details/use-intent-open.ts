import { KeyboardEvent, useRef, useState } from 'react';

const OPEN_KEYS = new Set(['Enter', ' ', 'ArrowDown']);

interface IntentOpenProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onMouseDown?: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
  onBlur?: () => void;
}

/**
 * AntD date/time pickers open when their input receives focus, so tabbing through the collapsed
 * summary bar would pop every picker open (TAS-19 §3.2). While `enabled`, the picker is controlled
 * and only opens after a pointer press or Enter / Space / ArrowDown. When disabled this returns an
 * empty object so the picker keeps its default (uncontrolled) behaviour.
 */
export const useIntentOpen = (enabled: boolean): IntentOpenProps => {
  const [open, setOpen] = useState(false);
  const hasIntentRef = useRef(false);

  if (!enabled) return {};

  return {
    open,
    onOpenChange: next => {
      if (next && !hasIntentRef.current) return;
      if (!next) hasIntentRef.current = false;
      setOpen(next);
    },
    onMouseDown: () => {
      hasIntentRef.current = true;
    },
    onKeyDown: event => {
      if (OPEN_KEYS.has(event.key)) hasIntentRef.current = true;
    },
    onBlur: () => {
      hasIntentRef.current = false;
    },
  };
};

export default useIntentOpen;
