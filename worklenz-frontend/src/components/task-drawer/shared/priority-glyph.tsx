import React from 'react';
import {
  DoubleLeftOutlined,
  ExclamationOutlined,
  MinusOutlined,
  PauseOutlined,
  StopOutlined,
} from '@/shared/antd-imports';

/** Glyph name of a task without a priority. */
export const NO_PRIORITY_GLYPH_NAME = 'None';

interface PriorityGlyphProps {
  /** Priority name as stored (Low / Medium / High / Critical). */
  name?: string;
  /** Colour from priority data (already resolved for the current theme). */
  color?: string;
  className?: string;
}

/** Priority glyph set shared by the property selector and the sub-task row. */
export const PriorityGlyph: React.FC<PriorityGlyphProps> = ({ name, color, className }) => {
  const style: React.CSSProperties = { color, fontSize: 'var(--wl-icon-size)' };
  const rotated: React.CSSProperties = { ...style, transform: 'rotate(90deg)' };
  const cls = `wl-priority-glyph${className ? ` ${className}` : ''}`;

  switch (name) {
    case 'Low':
      return <MinusOutlined className={cls} style={style} />;
    case 'Medium':
      return <PauseOutlined className={cls} style={rotated} />;
    case 'High':
      return <DoubleLeftOutlined className={cls} style={rotated} />;
    case 'Critical':
      return <ExclamationOutlined className={cls} style={style} />;
    case NO_PRIORITY_GLYPH_NAME:
      return <StopOutlined className={cls} style={style} />;
    default:
      return null;
  }
};

export default PriorityGlyph;
