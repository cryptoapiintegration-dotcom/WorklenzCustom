import { useEffect, useRef } from 'react';

/**
 * While `isOpen`, Escape closes only this surface: the capture phase listener on the document runs
 * before the comment thread view and the task drawer, and keeps the key from them.
 */
export const useCloseOnEscape = (isOpen: boolean, close: () => void) => {
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };
    document.addEventListener('keydown', handleEscape, true);
    return () => document.removeEventListener('keydown', handleEscape, true);
  }, [isOpen]);
};
