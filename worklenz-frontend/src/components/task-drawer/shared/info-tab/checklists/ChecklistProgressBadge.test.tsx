import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ChecklistProgressBadge } from './ChecklistProgressBadge';

describe('ChecklistProgressBadge', () => {
  it('renders nothing when totalCount is 0', () => {
    const { container } = render(
      <ChecklistProgressBadge resolvedCount={0} totalCount={0} tooltip="Checklist: 0/0" />
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders resolved/total count when totalCount > 0', () => {
    render(
      <ChecklistProgressBadge resolvedCount={3} totalCount={5} tooltip="Checklist: 3/5" />
    );
    expect(screen.getByTestId('checklist-progress-badge')).toHaveTextContent('3/5');
  });

  it('renders completed state when resolvedCount equals totalCount', () => {
    render(
      <ChecklistProgressBadge resolvedCount={4} totalCount={4} tooltip="Checklist: 4/4" />
    );
    expect(screen.getByTestId('checklist-progress-badge')).toHaveTextContent('4/4');
  });
});
