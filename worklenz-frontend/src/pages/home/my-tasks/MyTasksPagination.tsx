import React from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Dropdown, CaretDownFilled, theme } from '@/shared/antd-imports';

const PAGE_SIZES = [10, 20, 50, 100];

interface MyTasksPaginationProps {
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (size: number) => void;
}

/** The bar under a My Tasks table: rows per page, the shown range and the page buttons. */
export const MyTasksPagination: React.FC<MyTasksPaginationProps> = ({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
}) => {
  const { token } = theme.useToken();
  const { t } = useTranslation('home');
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);

  const pageNumbers: (number | '…')[] = [];
  Array.from({ length: totalPages }, (_, i) => i + 1)
    .filter(p => p === 1 || p === totalPages || Math.abs(p - safePage) <= 1)
    .forEach((p, i, pages) => {
      if (i > 0 && p - pages[i - 1] > 1) pageNumbers.push('…');
      pageNumbers.push(p);
    });

  const btnStyle = (active: boolean): React.CSSProperties => ({
    minWidth: 28,
    height: 28,
    border: `1px solid ${token.colorBorder}`,
    borderRadius: 5,
    cursor: active ? 'pointer' : 'default',
    fontSize: 12,
    fontWeight: active ? 600 : 400,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: active ? token.colorPrimary : 'transparent',
    color: active ? token.colorTextLightSolid : token.colorText,
    opacity: active ? 1 : undefined,
    transition: 'all .1s',
    padding: '0 4px',
  });

  const navBtnStyle = (enabled: boolean): React.CSSProperties => ({
    minWidth: 28,
    height: 28,
    border: `1px solid ${token.colorBorder}`,
    borderRadius: 5,
    cursor: enabled ? 'pointer' : 'not-allowed',
    fontSize: 13,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    background: 'transparent',
    color: enabled ? token.colorText : token.colorTextDisabled,
    transition: 'all .1s',
    padding: '0 4px',
  });

  return (
    // flexShrink: 0 keeps it pinned below the scrolling table instead of scrolling away with the rows.
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        flexWrap: 'wrap',
        gap: 8,
        padding: '10px 16px',
        borderTop: `1px solid ${token.colorBorderSecondary}`,
        flexShrink: 0,
      }}
    >
      {/* Left: rows per page + count */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ fontSize: 12, color: token.colorTextSecondary }}>
          {t('myTasksView.rowsPerPage', { defaultValue: 'Rows per page' })}
        </span>
        <Dropdown
          trigger={['click']}
          menu={{
            items: PAGE_SIZES.map(n => ({ key: String(n), label: String(n) })),
            selectedKeys: [String(pageSize)],
            onClick: info => onPageSizeChange(Number(info.key)),
          }}
        >
          <Button size="small">
            {pageSize} <CaretDownFilled />
          </Button>
        </Dropdown>
        <span style={{ fontSize: 12, color: token.colorTextSecondary, marginLeft: 4 }}>
          {t('myTasksView.paginationSummary', {
            range:
              total === 0
                ? '0'
                : `${(safePage - 1) * pageSize + 1} – ${Math.min(safePage * pageSize, total)}`,
            total,
            defaultValue: '{{range}} of {{total}}',
          })}
        </span>
      </div>

      {/* Right: page navigation */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 3, flexWrap: 'wrap' }}>
        <button
          style={navBtnStyle(safePage > 1)}
          disabled={safePage === 1}
          onClick={() => onPageChange(1)}
        >
          «
        </button>
        <button
          style={navBtnStyle(safePage > 1)}
          disabled={safePage === 1}
          onClick={() => onPageChange(Math.max(1, safePage - 1))}
        >
          ‹
        </button>
        {pageNumbers.map((p, i) =>
          typeof p === 'number' ? (
            <button key={i} style={btnStyle(p === safePage)} onClick={() => onPageChange(p)}>
              {p}
            </button>
          ) : (
            <span key={i} style={{ fontSize: 12, padding: '0 4px', opacity: 0.5 }}>
              …
            </span>
          )
        )}
        <button
          style={navBtnStyle(safePage < totalPages)}
          disabled={safePage === totalPages}
          onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
        >
          ›
        </button>
        <button
          style={navBtnStyle(safePage < totalPages)}
          disabled={safePage === totalPages}
          onClick={() => onPageChange(totalPages)}
        >
          »
        </button>
      </div>
    </div>
  );
};
