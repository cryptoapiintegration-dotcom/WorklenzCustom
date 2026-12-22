import React from 'react';

export type StatusCategory = 'todo' | 'doing' | 'done' | 'cancelled';

interface StatusIconProps {
  category: StatusCategory;
  /** Status colour from data. Applied only via inline `color`. */
  color?: string;
  /** Accessible name (the status name). */
  label?: string;
  className?: string;
}

const SIZE = 14;
const CENTER = SIZE / 2;

/** 14px status glyph: ring (todo), ring + half fill (doing), disc + check (done). */
export const StatusIcon: React.FC<StatusIconProps> = ({ category, color, label, className }) => {
  const cls = `wl-status-icon${className ? ` ${className}` : ''}`;
  return (
    <span
      role="img"
      aria-label={label}
      className={cls}
      style={{ color, display: 'inline-flex', width: SIZE, height: SIZE, flex: 'none' }}
    >
      <svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`} aria-hidden="true" focusable="false">
        {category === 'done' ? (
          <>
            <circle cx={CENTER} cy={CENTER} r={CENTER} fill="currentColor" />
            <path
              d="M4 7.2 6.1 9.2 10 5"
              fill="none"
              stroke="var(--wl-rail-bg)"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </>
        ) : (
          <>
            <circle
              cx={CENTER}
              cy={CENTER}
              r={CENTER - 1}
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
            />
            {category === 'doing' && (
              <path d={`M${CENTER} 3.5 A3.5 3.5 0 0 1 ${CENTER} 10.5 Z`} fill="currentColor" />
            )}
            {category === 'cancelled' && (
              <path d="M4.8 4.8 9.2 9.2M9.2 4.8 4.8 9.2" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
            )}
          </>
        )}
      </svg>
    </span>
  );
};

/** Maps optional `status_category` flags (when the API provides them), falling back to
 *  `completed_at` (done) vs. ring (todo). */
export const resolveStatusCategory = (input: {
  status_category?: {
    is_todo?: boolean;
    is_doing?: boolean;
    is_done?: boolean;
    is_cancelled?: boolean;
  };
  completed_at?: string | null;
}): StatusCategory => {
  const category = input.status_category;
  if (category?.is_done) return 'done';
  if (category?.is_cancelled) return 'cancelled';
  if (category?.is_doing) return 'doing';
  if (category?.is_todo) return 'todo';
  return input.completed_at ? 'done' : 'todo';
};

export default StatusIcon;
