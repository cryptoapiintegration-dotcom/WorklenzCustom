import { Extension } from '@tiptap/core';
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import { Plugin } from '@tiptap/pm/state';
import { DOMParser as SchemaParser, Fragment, Slice } from '@tiptap/pm/model';
import type { Node, ResolvedPos, Schema } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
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

/** Whether the position is in the body of a closed block, by the document rather than the DOM. */
const isInClosedBody = ($pos: ResolvedPos) => {
  for (let depth = $pos.depth; depth > 0; depth--) {
    if ($pos.node(depth).type.name === 'detailsContent' && !$pos.node(depth - 1).attrs.open) {
      return true;
    }
  }
  return false;
};

const isInTitle = ($pos: ResolvedPos) => $pos.parent.type.name === 'detailsSummary';

/** Whether the pasted content goes into a line of text without splitting the block around it. */
const isOneLine = ({ content }: Slice) =>
  content.childCount === 0 ||
  content.child(0).isInline ||
  (content.childCount === 1 && ['paragraph', 'heading'].includes(content.child(0).type.name));

/** Pasted content as one line: blocks and line breaks are joined with spaces. */
const toLine = (content: Fragment, schema: Schema) => {
  const line: Node[] = [];
  let needsSpace = false;
  content.descendants(node => {
    if (node.isBlock || node.type.name === 'hardBreak') {
      needsSpace = line.length > 0;
      return true;
    }
    if (needsSpace) line.push(schema.text(' '));
    needsSpace = false;
    line.push(node.isText ? schema.text(node.text!.replace(/[\r\n]+/g, ' '), node.marks) : node);
    return false;
  });
  return new Slice(Fragment.fromArray(line), 0, 0);
};

const pasteLine = (view: EditorView, slice: Slice) => {
  const line = toLine(slice.content, view.state.schema);
  // Content without text, such as a divider, must not delete the selected words.
  if (!line.size) return;
  const tr = view.state.tr.replaceSelection(line).scrollIntoView();
  view.dispatch(tr.setMeta('paste', true).setMeta('uiEvent', 'paste'));
};

/**
 * For the editors' own paste handlers: inserts HTML into a block title as one line. Returns false
 * when the caret is not in a title.
 */
export const pasteHtmlIntoTitle = (view: EditorView, html: string) => {
  if (!isInTitle(view.state.selection.$from)) return false;
  const { body } = new window.DOMParser().parseFromString(html, 'text/html');
  pasteLine(view, SchemaParser.fromSchema(view.state.schema).parseSlice(body));
  return true;
};

/** A title is one line: pasting or dropping several lines into it would split the block. */
const TitlePaste = Extension.create({
  name: 'detailsTitlePaste',
  // Before the other paste handlers: the code block one turns a copy from VS Code into a block.
  priority: 1001,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handlePaste: (view, event, slice) => {
            if (!isInTitle(view.state.selection.$from)) return false;
            const isFromVsCode = Boolean(event.clipboardData?.getData('vscode-editor-data'));
            if (isOneLine(slice) && !isFromVsCode) return false;
            pasteLine(view, slice);
            return true;
          },
          handleDrop: (view, event, slice, moved) => {
            const target = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (!target || !isInTitle(view.state.doc.resolve(target.pos)) || isOneLine(slice)) {
              return false;
            }
            const line = toLine(slice.content, view.state.schema);
            if (!line.size) return true;
            const tr = view.state.tr;
            if (moved) tr.deleteSelection();
            const pos = tr.mapping.map(target.pos);
            view.dispatch(tr.replace(pos, pos, line).setMeta('uiEvent', 'drop'));
            view.focus();
            return true;
          },
        },
      }),
    ];
  },
});

const CollapsibleBlock = Details.extend({
  addProseMirrorPlugins() {
    // The stock plugin moves the caret out of hidden text, but asks the view, which does not show
    // the new document yet: after a paste into a closed title the caret looks hidden and jumps.
    return (this.parent?.() ?? []).map(plugin => {
      const { appendTransaction } = plugin.spec;
      if (!appendTransaction) return plugin;
      return new Plugin({
        ...plugin.spec,
        appendTransaction: (transactions, oldState, newState) =>
          isInClosedBody(newState.selection.$from)
            ? appendTransaction.call(plugin, transactions, oldState, newState)
            : null,
      });
    });
  },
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
  TitlePaste,
];
