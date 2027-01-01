import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { SmileOutlined } from '@ant-design/icons';
import { Button, Modal, Popover, Tooltip, theme } from '@/shared/antd-imports';
import { loadEmojiData } from './emoji-data';
import EmojiPickerPanel from './emoji-picker-panel';
import './emoji-picker.css';

const SHEET_QUERY = '(max-width: 575.98px)';
/** The picker's own elements, in the popover or in the sheet. */
export const EMOJI_PICKER_SELECTOR = '.emoji-picker, .emoji-picker-sheet';

/**
 * A closing picker takes the focused element with it. Without this the focus would fall to the
 * page, and Escape would no longer close the task drawer.
 */
const returnFocus = (previous: HTMLElement | null) => {
  const active = document.activeElement;
  const isLeft = active && active !== document.body && !active.closest(EMOJI_PICKER_SELECTOR);
  if (!isLeft && previous?.isConnected) previous.focus({ preventScroll: true });
};

export interface EmojiPickerButtonProps {
  /** Accessible name and tooltip of the button. */
  label: string;
  onSelect: (emoji: string) => void;
  selected?: string;
  className?: string;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Off when the choice moves the focus elsewhere, e.g. into the editor. */
  restoreFocusOnSelect?: boolean;
}

/**
 * Button that opens the emoji picker: a popover, or a bottom sheet on small screens. The emoji data
 * is downloaded on first use.
 */
const EmojiPickerButton = ({
  label,
  onSelect,
  selected,
  className,
  disabled,
  onOpenChange,
  restoreFocusOnSelect = true,
}: EmojiPickerButtonProps) => {
  const { t, i18n } = useTranslation('common');
  const { token } = theme.useToken();
  const [isOpen, setIsOpen] = useState(false);
  const [isSheet, setIsSheet] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const escapeRef = useRef<(() => boolean) | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const preload = () => {
    loadEmojiData(i18n?.language).catch(() => undefined);
  };

  const changeOpen = useCallback(
    (next: boolean) => {
      if (next) {
        previousFocusRef.current = document.activeElement as HTMLElement | null;
        setIsSheet(window.matchMedia?.(SHEET_QUERY).matches ?? false);
      } else {
        returnFocus(previousFocusRef.current);
      }
      setIsOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange]
  );

  // In the capture phase, so that the task drawer stays open.
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      if (escapeRef.current?.()) return;
      changeOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener('keydown', handleEscape, true);
    return () => document.removeEventListener('keydown', handleEscape, true);
  }, [isOpen, changeOpen]);

  const choose = (emoji: string, byKeyboard: boolean) => {
    changeOpen(false);
    // Only for the keyboard: after a mouse choice a focused button would hold a comment's hover bar
    // open, so the focus stays where it was before the picker opened.
    if (restoreFocusOnSelect && byKeyboard) buttonRef.current?.focus();
    onSelect(emoji);
  };

  const picker = (
    <div
      role="dialog"
      aria-label={t('emoji.picker', { defaultValue: 'Emoji picker' })}
      className={`emoji-picker${isSheet ? ' is-sheet' : ''}`}
      style={
        {
          '--emoji-picker-bg': token.colorBgContainer,
          '--emoji-picker-border': token.colorBorderSecondary,
        } as CSSProperties
      }
    >
      <EmojiPickerPanel
        selected={selected}
        isSheet={isSheet}
        onSelect={choose}
        escapeRef={escapeRef}
      />
    </div>
  );

  const button = (
    <Button
      ref={buttonRef}
      type="text"
      size="small"
      className={className}
      disabled={disabled}
      aria-label={label}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
      icon={<SmileOutlined />}
      onMouseDown={event => event.preventDefault()}
      onMouseEnter={preload}
      onFocus={preload}
      onClick={() => {
        if (window.matchMedia?.(SHEET_QUERY).matches) changeOpen(true);
      }}
    />
  );
  const trigger = (
    <Tooltip title={label} placement="top" open={isOpen ? false : undefined}>
      {button}
    </Tooltip>
  );

  return (
    <>
      <Popover
        open={isOpen && !isSheet}
        trigger="click"
        placement="topLeft"
        arrow={false}
        destroyOnHidden
        onOpenChange={next => {
          if (!window.matchMedia?.(SHEET_QUERY).matches) changeOpen(next);
        }}
        content={picker}
        styles={{
          body: {
            padding: 0,
            overflow: 'hidden',
            border: `1px solid ${token.colorBorderSecondary}`,
            borderRadius: 8,
            boxShadow: 'var(--wl-elevation)',
          },
        }}
      >
        {trigger}
      </Popover>
      {isSheet && (
        <Modal
          open={isOpen}
          footer={null}
          closable={false}
          keyboard={false}
          destroyOnHidden
          focusTriggerAfterClose={false}
          onCancel={() => changeOpen(false)}
          rootClassName="emoji-picker-sheet"
        >
          {picker}
        </Modal>
      )}
    </>
  );
};

export default EmojiPickerButton;
