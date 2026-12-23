import React from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DetailsField } from './details-field';
import { TaskDetailsModeContext } from './task-details-mode-context';
import { getDetailsSummaryState } from './details-summary-state';

const summary = getDetailsSummaryState({
  id: 't1',
  priority_id: 'high',
  labels: [],
  assignee_names: [],
  billable: true,
} as any, { priorities: [{ id: 'high', name: 'High', value: '2' }] });

const renderFields = () =>
  render(
    <TaskDetailsModeContext.Provider value={{ mode: 'summary', summary }}>
      <DetailsField name="priority"><span>p</span></DetailsField>
      <DetailsField name="labels"><span>l</span></DetailsField>
      <DetailsField name="billable"><span>b</span></DetailsField>
      <DetailsField id="notify"><span>n</span></DetailsField>
      <DetailsField id="taskKey"><span>k</span></DetailsField>
    </TaskDetailsModeContext.Provider>
  );

describe('DetailsField', () => {
  it('stamps data-details-field / data-details-set from the live summary state', () => {
    const { container } = renderFields();
    const attrs = Array.from(container.querySelectorAll('.wl-details-field')).map(element => [
      element.getAttribute('data-details-field'),
      element.getAttribute('data-details-set'),
    ]);
    expect(attrs).toEqual([
      ['priority', 'true'],
      ['labels', 'false'],
      ['billable', 'true'],
      ['notify', 'false'],
      ['taskKey', 'false'],
    ]);
  });

  it('keeps hidden fields mounted (they are hidden by CSS only, never unmounted)', () => {
    const { getByText } = renderFields();
    expect(getByText('l')).toBeInTheDocument();
    expect(getByText('n')).toBeInTheDocument();
    expect(getByText('k')).toBeInTheDocument();
  });

  it('marks nothing as set outside a summary provider', () => {
    const { container } = render(
      <DetailsField name="priority"><span>p</span></DetailsField>
    );
    expect(container.querySelector('[data-details-set]')?.getAttribute('data-details-set')).toBe('false');
  });
});
