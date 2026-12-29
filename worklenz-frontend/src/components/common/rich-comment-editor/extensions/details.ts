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

const CollapsibleBlock = Details.extend({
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
