import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentType,
  type CSSProperties,
} from 'react';
import { useTranslation } from 'react-i18next';
import { SmileOutlined } from '@ant-design/icons';
import { Button, Modal, Popover, Tooltip, theme } from '@/shared/antd-imports';
import { loadEmojiData } from './emoji-data';
import type { EmojiPickerPanelProps } from './emoji-picker-panel';
import './emoji-picker.css';

const SHEET_QUERY = '(max-width: 575.98px)';

const importPanel = () => import('./emoji-picker-panel');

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
 * Button that opens the emoji picker: a popover, or a bottom sheet on small screens. The picker and
 * the emoji data are loaded on first use.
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
  const [Panel, setPanel] = useState<ComponentType<EmojiPickerPanelProps> | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const escapeRef = useRef<(() => boolean) | null>(null);

  const loadPanel = useCallback(() => {
    setHasFailed(false);
    importPanel()
      .then(module => setPanel(() => module.default))
      .catch(() => setHasFailed(true));
  }, []);

  const preload = () => {
    importPanel().catch(() => undefined);
    loadEmojiData(i18n?.language).catch(() => undefined);
  };

  const changeOpen = useCallback(
    (next: boolean) => {
      if (next) {
        setIsSheet(window.matchMedia?.(SHEET_QUERY).matches ?? false);
        loadPanel();
      }
      setIsOpen(next);
      onOpenChange?.(next);
    },
    [loadPanel, onOpenChange]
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

  const choose = (emoji: string) => {
    changeOpen(false);
    if (restoreFocusOnSelect) buttonRef.current?.focus();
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
      {Panel ? (
        <Panel selected={selected} isSheet={isSheet} onSelect={choose} escapeRef={escapeRef} />
      ) : hasFailed ? (
        <div className="emoji-picker-message" role="alert">
          <span>{t('emoji.loadFailed', { defaultValue: "Couldn't load emoji." })}</span>
          <button type="button" onClick={loadPanel}>
            {t('error.retry', { defaultValue: 'Try Again' })}
          </button>
        </div>
      ) : null}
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
