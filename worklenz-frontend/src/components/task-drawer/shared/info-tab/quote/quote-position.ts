export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

const GAP = 8;

/** Union of the rectangles that share the line of `anchor`. */
const lineOf = (rects: Box[], anchor: Box): Box => {
  const middle = (anchor.top + anchor.bottom) / 2;
  const line = rects.filter(rect => rect.top <= middle && rect.bottom >= middle);
  return {
    top: Math.min(...line.map(rect => rect.top)),
    bottom: Math.max(...line.map(rect => rect.bottom)),
    left: Math.min(...line.map(rect => rect.left)),
    right: Math.max(...line.map(rect => rect.right)),
  };
};

/** Rectangles of the selected text itself, in document order; element boxes are left out. */
export const getTextRects = (range: Range): DOMRect[] => {
  const root = range.commonAncestorContainer;
  const nodes: Text[] = [];
  if (root instanceof Text) {
    nodes.push(root);
  } else {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (range.intersectsNode(node)) nodes.push(node as Text);
    }
  }

  return nodes.flatMap(node => {
    const part = document.createRange();
    part.setStart(node, node === range.startContainer ? range.startOffset : 0);
    part.setEnd(node, node === range.endContainer ? range.endOffset : node.length);
    // Not implemented by every DOM (jsdom).
    return Array.from(part.getClientRects?.() ?? []).filter(
      rect => rect.width > 0 && rect.height > 0
    );
  });
};

/**
 * Places the button above the first selected line; below the last one on touch screens or when
 * there is no room above. Coordinates are those of the viewport.
 */
export const placeQuoteButton = ({
  rects,
  bounds,
  size,
  isTouch,
}: {
  rects: Box[];
  bounds: Box;
  size: { width: number; height: number };
  isTouch: boolean;
}): { top: number; left: number } => {
  let line = lineOf(rects, rects[0]);
  let top = line.top - GAP - size.height;
  if (isTouch || top < bounds.top) {
    line = lineOf(rects, rects[rects.length - 1]);
    top = line.bottom + GAP;
  }
  const centred = (line.left + line.right - size.width) / 2;
  const left = Math.max(bounds.left + GAP, Math.min(centred, bounds.right - GAP - size.width));
  return { top, left };
};
