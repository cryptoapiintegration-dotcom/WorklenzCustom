import { Extension } from '@tiptap/core';
import type { Editor } from '@tiptap/core';
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import { isHistoryTransaction } from '@tiptap/pm/history';
import { NodeSelection, Plugin } from '@tiptap/pm/state';
import { ReplaceAroundStep, type Step } from '@tiptap/pm/transform';
import { DOMParser as SchemaParser, Fragment, Slice } from '@tiptap/pm/model';
import type { Node, ResolvedPos, Schema } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import './details.css';

export interface DetailsToggleLabels {
  expand: string;
  collapse: string;
}

const BLOCK_ELEMENTS =
  'address,article,aside,blockquote,dd,details,div,dl,dt,figcaption,figure,footer,h1,h2,h3,h4,h5,h6,header,hr,li,main,nav,ol,p,pre,section,summary,table,tbody,td,tfoot,th,thead,tr,ul';

/** A title is one line: the editor would move a heading or a paragraph in it into the body. */
const unwrapBlocks = (summary: Element) => {
  summary.querySelectorAll(BLOCK_ELEMENTS).forEach(block => {
    const before = block.previousSibling ? [' '] : [];
    const after = block.nextSibling ? [' '] : [];
    block.replaceWith(...before, ...block.childNodes, ...after);
  });
};

/**
 * Returns a copy of a <details> element whose first child is its <summary>, adding an empty one
 * when it is missing. Without it the editor moves the body out of the block.
 */
const withLeadingSummary = (element: HTMLElement): HTMLElement => {
  const copy = element.cloneNode(true) as HTMLElement;
  const summary =
    Array.from(copy.children).find(child => child.tagName === 'SUMMARY') ??
    copy.ownerDocument.createElement('summary');
  unwrapBlocks(summary);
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

/**
 * Keys that would edit the selected text while the toggle button has focus. ProseMirror does not
 * see them, so the browser would change the page and leave the document as it was.
 */
const editsText = ({ key, ctrlKey, metaKey }: KeyboardEvent) =>
  key === 'Delete' ||
  key === 'Backspace' ||
  // Space presses the button.
  (key.length === 1 && key !== ' ' && !ctrlKey && !metaKey);

/** A change of one node's type or attributes, as the toggle button makes: the content stays. */
const isMarkupStep = (step: Step) =>
  step instanceof ReplaceAroundStep &&
  step.gapFrom === step.from + 1 &&
  step.gapTo === step.to - 1 &&
  step.insert === 1 &&
  step.slice.size === 2;

/**
 * The rule for hidden text. A step either deletes a closed block as a whole, or leaves its body as
 * it was and replaces nothing across the edges of its title. A block goes as a whole only when the
 * selection has no end inside it, or with the whole document: otherwise a selection that leaves
 * the title would delete text that does not look selected.
 */
const keepsHiddenBodies = (step: Step, before: Node, after: Node, selectionEnds: number[]) => {
  const map = step.getMap();
  const replaced: { from: number; to: number }[] = [];
  map.forEach((from, to) => replaced.push({ from, to }));
  if (!replaced.length) return true;
  const replacesAll = replaced.some(({ from, to }) => from === 0 && to === before.content.size);
  let kept = true;
  before.descendants((block, pos) => {
    if (block.type.name !== 'details' || block.attrs.open) return kept;
    const end = pos + block.nodeSize;
    if (replaced.some(({ from, to }) => from <= pos && to >= end)) {
      kept &&= replacesAll || !selectionEnds.some(at => at > pos && at < end);
      return false;
    }
    const titleFrom = pos + 2;
    const titleTo = titleFrom + block.child(0).content.size;
    const staysInTitle =
      isMarkupStep(step) ||
      replaced.every(
        ({ from, to }) => to <= pos || from >= end || (from >= titleFrom && to <= titleTo)
      );
    const now = after.nodeAt(map.map(pos));
    kept &&= staysInTitle && now?.type === block.type && now.child(1).eq(block.child(1));
    // Blocks inside the body are compared as a part of it.
    return false;
  });
  return kept;
};

/**
 * Keys, selections, drag and drop, the clipboard and the toolbar all edit through transactions,
 * so this one filter keeps every editing action from losing or moving what a closed block hides.
 */
const KeepHiddenBody = Extension.create({
  name: 'detailsKeepHiddenBody',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        filterTransaction: (tr, { selection }) =>
          // Undo and redo only bring back documents that have existed.
          isHistoryTransaction(tr) ||
          tr.steps.every((step, index) => {
            const earlier = tr.mapping.slice(0, index);
            const ends = [earlier.map(selection.from), earlier.map(selection.to)];
            return keepsHiddenBodies(step, tr.docs[index], tr.docs[index + 1] ?? tr.doc, ends);
          }),
      }),
    ];
  },
});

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

/**
 * Input rules that break a title: the divider one splits the block around it, the task list one
 * deletes the typed text.
 */
const BLOCK_SHORTCUT = /^(?:---|—-|___\s|\*\*\*\s|\s*\[[ x]?\]\s)$/;

/** Block commands such as a table or a divider would split the block around the title. */
export const isCaretInTitle = (editor: Editor) => isInTitle(editor.state.selection.$from);

/**
 * A title is one line: whatever is pasted, dropped or typed into it must not split the block.
 */
const TitleLine = Extension.create({
  name: 'detailsTitleLine',
  // After the link paste (1000), which only marks selected words, and before the other handlers:
  // they turn a numbered line, a copied paragraph or a copy from VS Code into blocks.
  priority: 999,
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handlePaste: (view, _event, slice) => {
            if (!isInTitle(view.state.selection.$from) || !slice.content.childCount) return false;
            pasteLine(view, slice);
            return true;
          },
          handleDrop: (view, event, slice, moved) => {
            const target = view.posAtCoords({ left: event.clientX, top: event.clientY });
            if (!target || !slice.content.childCount) return false;
            // A dragged block moves as a whole, next to the target.
            if (moved && view.state.selection instanceof NodeSelection) return false;
            if (!isInTitle(view.state.doc.resolve(target.pos))) return false;
            const line = toLine(slice.content, view.state.schema);
            if (!line.size) return true;
            const tr = view.state.tr;
            if (moved) tr.deleteSelection();
            const pos = tr.mapping.map(target.pos);
            view.dispatch(tr.replace(pos, pos, line).setMeta('uiEvent', 'drop'));
            view.focus();
            return true;
          },
          handleTextInput: (view, from, to, text) => {
            const $from = view.state.doc.resolve(from);
            if (!isInTitle($from)) return false;
            if (!BLOCK_SHORTCUT.test($from.parent.textBetween(0, $from.parentOffset) + text))
              return false;
            view.dispatch(view.state.tr.insertText(text, from, to));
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
      Backspace: props => {
        const { empty, $anchor } = this.editor.state.selection;
        if (empty && isInTitle($anchor)) {
          if ($anchor.parentOffset > 0) {
            // The stock handler deletes one UTF-16 unit in a summary, which splits emoji.
            // Leaf nodes such as mentions take one position each.
            const before = $anchor.parent.textBetween(0, $anchor.parentOffset, undefined, '\ufffc');
            return this.editor.commands.deleteRange({
              from: $anchor.pos - lastGraphemeLength(before),
              to: $anchor.pos,
            });
          }
          // At the start the stock handler takes the block apart, moving the hidden body out.
          // Selecting it instead shows what the next Backspace deletes.
          if (!$anchor.node(-1).attrs.open) {
            return this.editor.commands.setNodeSelection($anchor.before(-1));
          }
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
      const toggle = (view.dom as HTMLElement).querySelector<HTMLButtonElement>(':scope > button');
      toggle?.addEventListener('keydown', event => {
        if (editsText(event)) event.preventDefault();
      });
      // Without this ProseMirror takes Enter on the focused button and edits the text at the caret.
      // The browser also targets copy, cut and paste at the button when a selection starts there:
      // those must reach ProseMirror, or a native copy drops the hidden body of a closed block.
      return Object.assign(view, {
        stopEvent: (event: Event) =>
          event.target === toggle && !/^(copy|cut|paste|drag|drop)/.test(event.type),
      });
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
  TitleLine,
  KeepHiddenBody,
];
