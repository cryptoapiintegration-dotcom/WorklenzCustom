import { useEffect } from 'react';

/** Calls `refetch` when the browser tab comes back to the foreground. */
export const useRefetchOnFocus = (refetch: () => void, enabled = true) => {
  useEffect(() => {
    if (!enabled) return;

    const onReturn = () => {
      if (document.visibilityState === 'visible') refetch();
    };

    window.addEventListener('focus', onReturn);
    document.addEventListener('visibilitychange', onReturn);
    return () => {
      window.removeEventListener('focus', onReturn);
      document.removeEventListener('visibilitychange', onReturn);
    };
  }, [refetch, enabled]);
};
