const HELD_ATTRIBUTE = 'data-pointer-approaching';

/**
 * Keeps the hover bar of a card comment visible while the pointer, having left the comment, stays in the
 * strip between the comment and the top of the bar. That strip lies over the content above, so hover area
 * made of CSS would block that content. Following the pointer blocks nothing and does not depend on speed.
 *
 * Call it when the pointer leaves the comment.
 */
export function keepCardBarReachable(
  item: HTMLElement,
  pointer: { clientX: number; clientY: number }
) {
  const bar = item.querySelector<HTMLElement>(':scope > .comment-wrapper > .comment-hover-bar');
  // A bar that has not appeared yet is nothing to go to.
  if (!bar || bar.hasAttribute(HELD_ATTRIBUTE) || getComputedStyle(bar).visibility !== 'visible')
    return;

  const card = item.closest('.comment-card') ?? item;
  const isOnTheWay = ({ clientX, clientY }: { clientX: number; clientY: number }) => {
    const { left, right } = card.getBoundingClientRect();
    return (
      clientX >= left &&
      clientX <= right &&
      clientY >= bar.getBoundingClientRect().top &&
      clientY <= item.getBoundingClientRect().top
    );
  };
  if (!isOnTheWay(pointer)) return;

  const listening = new AbortController();
  const release = () => {
    bar.removeAttribute(HELD_ATTRIBUTE);
    listening.abort();
  };
  // Back over the comment or its bar, :hover holds the bar by itself.
  const releaseOnReturnOrDetour = (event: MouseEvent) => {
    if (!item.isConnected || item.contains(event.target as Node) || !isOnTheWay(event)) release();
  };
  const releaseOnPressElsewhere = (event: MouseEvent) => {
    if (!bar.contains(event.target as Node)) release();
  };

  const options = { capture: true, signal: listening.signal };
  bar.setAttribute(HELD_ATTRIBUTE, '');
  document.addEventListener('mousemove', releaseOnReturnOrDetour, options);
  document.addEventListener('mousedown', releaseOnPressElsewhere, options);
  document.addEventListener('scroll', release, options);
  document.documentElement.addEventListener('mouseleave', release, { signal: listening.signal });
}
