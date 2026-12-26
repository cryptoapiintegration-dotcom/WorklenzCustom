import { ReactNode } from 'react';
import { Tooltip } from '@/shared/antd-imports';
import { ArrowRightOutlined } from '@/shared/antd-imports';
import SingleAvatar from '@/components/common/single-avatar/single-avatar';
import { calculateTimeGap } from '@/utils/calculate-time-gap';
import { formatDateTimeWithLocale } from '@/utils/format-date-time-with-locale';
import { stripHtmlTags } from '@/utils/sanitizeInput';

// Presentational pieces of the compact, single-line Task Drawer Activity Log (TAS-119 / TAS-121).
// Styling lives in `styles/activity-log.css`; every color comes from `--wl-*` tokens or from the
// status / priority / phase / label data the API returns.

const MAX_VALUE_LENGTH = 28;

/** Strips markup (never assign untrusted text to innerHTML) and truncates to 28 characters. */
export const truncateActivityText = (text?: string | null): string | undefined => {
  if (!text) return undefined;
  const plainText = stripHtmlTags(text);
  return plainText.length > MAX_VALUE_LENGTH ? `${plainText.slice(0, MAX_VALUE_LENGTH - 1)}...` : plainText;
};

interface ActivityRowProps {
  actorName?: string;
  actorAvatarUrl?: string;
  /** Action text, e.g. "updated the status". */
  action: ReactNode;
  createdAt?: string;
  language: string;
  /** Value segments (`ActivityValue`, `ActivityChange`, ...). */
  children?: ReactNode;
}

const toIsoDate = (value?: string): string | undefined => {
  if (!value) return undefined;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
};

/** One timeline row: avatar in the rail and a single inline text flow "Actor action value · time". */
export const ActivityRow = ({
  actorName,
  actorAvatarUrl,
  action,
  createdAt,
  language,
  children,
}: ActivityRowProps) => {
  const fullDate = createdAt ? formatDateTimeWithLocale(createdAt, language) : '';
  return (
    <li className="wl-activity-row">
      <span className="wl-activity-rail" aria-hidden="true">
        <SingleAvatar avatarUrl={actorAvatarUrl} name={actorName} size={18} fontSize={10} marginRight={0} />
      </span>
      <span className="wl-activity-text">
        <span className="wl-activity-actor">{actorName}</span>{' '}
        <span className="wl-activity-action">{action}</span>
        {children}
        {createdAt && (
          <>
            {' '}
            <span className="wl-activity-meta">
              <span className="wl-activity-time" aria-hidden="true">
                ·
              </span>{' '}
              <Tooltip title={fullDate}>
                <time
                  className="wl-activity-time"
                  dateTime={toIsoDate(createdAt)}
                  aria-label={fullDate || undefined}
                >
                  {calculateTimeGap(createdAt, language)}
                </time>
              </Tooltip>
            </span>
          </>
        )}
      </span>
    </li>
  );
};

interface ActivityValueProps {
  label: ReactNode;
  /** Colored dot before the label (status, priority, phase, label colors). */
  dotColor?: string;
  /** Full text. The value becomes keyboard-focusable and gets a tooltip when it is set. */
  fullText?: string;
  /** Small avatar before the label (assignee). */
  avatar?: { url?: string; name?: string };
}

/** A value: optional dot or avatar plus a medium-weight label, with a tooltip for the full text. */
export const ActivityValue = ({ label, dotColor, fullText, avatar }: ActivityValueProps) => {
  const content = (
    <span className="wl-activity-value" tabIndex={fullText ? 0 : undefined}>
      {dotColor && <span className="wl-activity-dot" style={{ backgroundColor: dotColor }} aria-hidden="true" />}
      {avatar && (
        <span className="wl-activity-value-avatar" aria-hidden="true">
          <SingleAvatar avatarUrl={avatar.url} name={avatar.name} size={14} fontSize={8} marginRight={0} />
        </span>
      )}
      {label}
    </span>
  );
  return fullText ? <Tooltip title={fullText} trigger={['hover', 'focus']}>{content}</Tooltip> : content;
};

interface ActivityChangeProps {
  previous: ReactNode;
  next: ReactNode;
}

/** `previous -> next` with a muted 12px arrow. */
export const ActivityChange = ({ previous, next }: ActivityChangeProps) => (
  <>
    {' '}
    {previous} <ArrowRightOutlined className="wl-activity-arrow" aria-hidden="true" /> {next}
  </>
);

interface ActivityMarkerProps {
  kind: 'add' | 'remove';
  label: string;
}

/** `+` / `−` glyph; the text label (Added / Removed) is exposed through `aria-label`. */
export const ActivityMarker = ({ kind, label }: ActivityMarkerProps) => (
  <span
    className={`wl-activity-marker wl-activity-marker--${kind}`}
    role="img"
    aria-label={label}
    title={label}
  >
    {kind === 'add' ? '+' : '\u2212'}
  </span>
);

/** Muted suffix for automated changes (e.g. the pull request that moved the task). */
export const ActivitySource = ({ source }: { source: string }) => (
  <>
    {' '}
    <Tooltip title={source} trigger={['hover', 'focus']}>
      <span className="wl-activity-source" tabIndex={0}>
        {source}
      </span>
    </Tooltip>
  </>
);

/** Six placeholder rows with the same 26px geometry as the real rows. */
export const ActivityLogSkeleton = () => (
  <ol className="wl-activity wl-activity--loading" aria-hidden="true">
    {Array.from({ length: 6 }, (_, index) => (
      <li className="wl-activity-row" key={index}>
        <span className="wl-activity-rail">
          <span className="wl-activity-skeleton-avatar" />
        </span>
        <span className="wl-activity-text">
          <span className="wl-activity-skeleton-bar" style={{ width: `${70 - (index % 3) * 10}%` }} />
        </span>
      </li>
    ))}
  </ol>
);
