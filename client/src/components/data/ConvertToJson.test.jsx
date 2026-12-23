// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axios from 'axios';
import ConvertToJson from './ConvertToJson';

vi.mock('notistack', () => ({ useSnackbar: () => ({ enqueueSnackbar: vi.fn() }) }));
vi.mock('axios', () => ({ default: { post: vi.fn(), get: vi.fn() } }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('explains that Jira results are not persisted and opens the selected story in the persistent workspace', async () => {
  const user = userEvent.setup();
  const openPersistent = vi.fn();
  axios.post.mockImplementation(async url => {
    if (url.endsWith('/sessions')) return { data: { sessionId: 'session' } };
    if (url.endsWith('/test')) return { data: { projectFound: true, projectKey: 'DEMO' } };
    if (url.endsWith('/stories')) return { data: { userStories: [{ key: 'DEMO-1', summary: 'Synthetic story' }], totalStories: 1 } };
    if (url.endsWith('/ingest')) return { data: { failed: 0, upserted: 1, modified: 0 } };
    throw new Error(`Unexpected POST ${url}`);
  });
  axios.get.mockResolvedValue({ data: { projects: [] } });
  render(<ConvertToJson onOpenPersistent={openPersistent} />);

  await user.click(screen.getByRole('combobox', { name: /data type/i }));
  await user.click(screen.getByRole('option', { name: /user stories/i }));
  fireEvent.change(screen.getByRole('textbox', { name: /jira base url/i }), { target: { value: 'https://example.invalid' } });
  fireEvent.change(screen.getByRole('textbox', { name: /jira account email/i }), { target: { value: 'test@example.invalid' } });
  fireEvent.change(screen.getByLabelText(/jira api token/i), { target: { value: 'synthetic-token' } });
  fireEvent.change(screen.getByRole('textbox', { name: /jira project key or name/i }), { target: { value: 'DEMO' } });
  await user.click(screen.getByRole('button', { name: /validate jira configuration/i }));
  await user.click(await screen.findByRole('button', { name: /fetch user stories/i }));
  await user.click(await screen.findByRole('button', { name: /continue to mongodb ingestion/i }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm' }));
  await user.click(await screen.findByRole('button', { name: 'Generate Test Cases' }));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Use This Story' }));

  expect(screen.getByText(/This original generator does not save conversations/)).toBeTruthy();
  expect(screen.getByText(/Existing results are not transferred/)).toBeTruthy();
  await user.click(await screen.findByRole('button', { name: 'Open Persistent Generation' }));
  expect(openPersistent).toHaveBeenCalledWith({ sourceType: 'jira', storyKey: 'DEMO-1' });
}, 30000);
