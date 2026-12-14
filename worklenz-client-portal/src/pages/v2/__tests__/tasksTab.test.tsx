import { describe, expect, it } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPortal } from '@/test/renderPortal';
import ProjectWorkspacePage from '../ProjectWorkspacePage';

const openTasks = (search = '', extra = {}) =>
  renderPortal(<ProjectWorkspacePage />, {
    path: '/projects/:projectId/:tab?',
    route: `/projects/p1/tasks${search}`,
    scenario: { userId: 'u-alex', ...extra },
  });

describe('TasksTab Cancelled & Closed support', () => {
  it('hides cancelled tasks by default while showing done tasks', async () => {
    openTasks();
    expect(await screen.findByText('Kickoff workshop', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText('Done')).toBeInTheDocument();
    expect(screen.queryByText('Legacy redirect audit')).not.toBeInTheDocument();
  });

  it('reveals cancelled tasks when Show cancelled is toggled on', async () => {
    openTasks();
    await screen.findByText('Kickoff workshop');

    await userEvent.click(screen.getByRole('switch', { name: 'Show cancelled' }));

    expect(await screen.findByText('Legacy redirect audit')).toBeInTheDocument();
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
  });

  it('filters by status via the Filter popover and shows empty state when no tasks match', async () => {
    openTasks('', { hiddenIds: ['t108'] });
    await screen.findByText('Landing page copy');

    await userEvent.click(screen.getByRole('button', { name: /Filter/ }));
    const cancelledCheckbox = await screen.findByRole('checkbox', { name: 'Cancelled' });
    await userEvent.click(cancelledCheckbox);

    expect(await screen.findByText('Legacy redirect audit')).toBeInTheDocument();
    expect(screen.queryByText('Landing page copy')).not.toBeInTheDocument();

    const doneCheckbox = screen.getByRole('checkbox', { name: 'Done' });
    await userEvent.click(cancelledCheckbox);
    await userEvent.click(doneCheckbox);

    expect(await screen.findByText('No tasks match your filters.')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(await screen.findByText('Landing page copy')).toBeInTheDocument();
  });

  it('opens a cancelled task drawer when deep-linked with ?task=', async () => {
    openTasks('?task=t110');
    const drawer = await screen.findByRole('dialog');
    expect(within(drawer).getByText('Legacy redirect audit')).toBeInTheDocument();
    expect(within(drawer).getByText('Cancelled')).toBeInTheDocument();
  });
});
