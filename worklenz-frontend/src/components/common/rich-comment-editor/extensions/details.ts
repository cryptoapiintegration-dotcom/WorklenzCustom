import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import './details.css';

export interface DetailsToggleLabels {
  expand: string;
  collapse: string;
}

/**
 * Returns a copy of a <details> element whose first child is its <summary>, adding an empty one
 * when it is missing. Without it the editor moves the body out of the block.
 */
const withLeadingSummary = (element: HTMLElement): HTMLElement => {
  const copy = element.cloneNode(true) as HTMLElement;
  const summary =
    Array.from(copy.children).find(child => child.tagName === 'SUMMARY') ??
    copy.ownerDocument.createElement('summary');
  copy.prepend(summary);
  return copy;
};

/** Last user-perceived character: an emoji or an accented letter spans several UTF-16 units. */
const lastGraphemeLength = (text: string) =>
  Array.from(new Intl.Segmenter().segment(text)).pop()?.segment.length ?? 0;

const CollapsibleBlock = Details.extend({
  addKeyboardShortcuts() {
    const shortcuts = this.parent?.() ?? {};
    return {
      ...shortcuts,
      // The stock handler deletes one UTF-16 unit in a summary, which splits emoji.
      Backspace: props => {
        const { empty, $anchor } = this.editor.state.selection;
        if (empty && $anchor.parent.type.name === 'detailsSummary' && $anchor.parentOffset > 0) {
          // Leaf nodes such as mentions take one position each.
          const before = $anchor.parent.textBetween(0, $anchor.parentOffset, undefined, '\ufffc');
          return this.editor.commands.deleteRange({
            from: $anchor.pos - lastGraphemeLength(before),
            to: $anchor.pos,
          });
        }
        return shortcuts.Backspace?.(props) ?? false;
      },
    };
  },
  addNodeView() {
    const render = this.parent?.();
    if (!render) return null;
    return props => {
      const view = render(props);
      const toggle = (view.dom as HTMLElement).querySelector(':scope > button');
      // Without this ProseMirror takes Enter on the focused button and edits the text at the caret.
      return Object.assign(view, { stopEvent: (event: Event) => event.target === toggle });
    };
  },
  parseHTML() {
    return [
      {
        tag: 'details',
        contentElement: node => withLeadingSummary(node as HTMLElement),
      },
    ];
  },
});

/** The stock `text*` content pushes mentions out of the summary. */
const CollapsibleSummary = DetailsSummary.extend({ content: 'inline*' });

/**
 * `insertContent` preserves whitespace by default, which turns the newlines between the tags of a
 * block into empty paragraphs. Code blocks keep theirs: their parse rule preserves whitespace.
 */
export const pastedContentOptions = (html: string) =>
  html.includes('<details') ? { parseOptions: { preserveWhitespace: false } } : undefined;

/**
 * TipTap nodes for collapsible <details>/<summary> blocks, shared by the description and comment
 * editors. `persist` keeps the `open` state in the document.
 *
 * @param getLabels - Returns the localised accessible names of the toggle button
 */
export const createDetailsExtensions = (getLabels: () => DetailsToggleLabels) => [
  CollapsibleBlock.configure({
    persist: true,
    renderToggleButton: ({ element, isOpen }) => {
      const labels = getLabels();
      element.setAttribute('aria-label', isOpen ? labels.collapse : labels.expand);
      element.setAttribute('aria-expanded', String(isOpen));
    },
  }),
  CollapsibleSummary,
  DetailsContent,
];
