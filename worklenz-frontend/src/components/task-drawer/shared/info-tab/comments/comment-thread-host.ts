import { createContext } from 'react';

/**
 * Where the drawer puts the thread view, in place of its own body. Without a host the view renders
 * next to the feed.
 */
export const CommentThreadHostContext = createContext<HTMLElement | null>(null);
