import React from 'react';
import type { DetailsChipField } from './details-summary-state';
import { useTaskDetailsMode } from './task-details-mode-context';

interface DetailsFieldProps {
  /** Chip field this wrapper represents. Omit for fields that never get a chip. */
  name?: DetailsChipField;
  /** Name stamped on `data-details-field` for fields without a chip (e.g. `taskKey`, `notify`). */
  id?: string;
  children: React.ReactNode;
}

/**
 * Thin wrapper (`display: contents` when expanded) that stamps the data attributes the summary-bar
 * CSS keys on. The wrapped field stays mounted in both modes: only CSS hides it while collapsed.
 */
export const DetailsField = ({ name, id, children }: DetailsFieldProps) => {
  const { summary } = useTaskDetailsMode();
  const isSet = name ? !!summary?.[name] : false;
  return (
    <div
      className="wl-details-field"
      data-details-field={name ?? id}
      data-details-set={isSet ? 'true' : 'false'}
    >
      {children}
    </div>
  );
};

export default DetailsField;
