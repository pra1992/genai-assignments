// @vitest-environment jsdom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PersistentGenerationWorkspace from './PersistentGenerationWorkspace';
import { resetMockData } from '../../services/persistentGenerationMock';

vi.setConfig({ testTimeout: 30000 });

beforeEach(() => {
  resetMockData();
  vi.spyOn(window, 'confirm').mockReturnValue(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

async function select(user, label, option) {
  await user.click(screen.getByRole('combobox', { name: label }));
  await user.click(screen.getByRole('option', { name: option }));
}

async function createAndGenerate(user) {
  const create = screen.getByRole('button', { name: 'New mock conversation' });
  create.focus();
  await user.keyboard('{Enter}');
  await screen.findByText(/Selected conversation: [a-f0-9-]{36}/);
  await user.type(screen.getByRole('textbox', { name: 'User story or query' }), 'Synthetic form story');
  await user.click(screen.getByRole('button', { name: 'Generate mock cases' }));
  await screen.findByText(/TC_MOCK_001: Mock form scenario 1/);
}

describe('mock persistent generation', () => {
  it('validates story and custom count before generation', async () => {
    const user = userEvent.setup();
    render(<PersistentGenerationWorkspace />);
    await user.click(screen.getByRole('button', { name: 'New mock conversation' }));
    await screen.findByText(/Selected conversation: [a-f0-9-]{36}/);
    await user.click(screen.getByRole('button', { name: 'Generate mock cases' }));
    expect(screen.getByText(/Enter a story/)).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'User story or query' }), 'Synthetic');
    await select(user, 'Case count', 'Custom');
    const count = screen.getByRole('spinbutton', { name: 'Number of cases' });
    await user.clear(count);
    await user.type(count, '51');
    await user.click(screen.getByRole('button', { name: 'Generate mock cases' }));
    expect(screen.getByText(/whole number from 1 to 50/)).toBeTruthy();
  });

  it('rejects with feedback and revises without replacing the original execution', async () => {
    const user = userEvent.setup();
    const fetch = vi.spyOn(globalThis, 'fetch');
    render(<PersistentGenerationWorkspace />);
    await createAndGenerate(user);
    await user.click(screen.getAllByRole('button', { name: 'Review case' })[0]);
    await select(user, 'Decision', 'Reject');
    await user.click(screen.getByRole('button', { name: 'Save mock review' }));
    expect(screen.getByText(/A reason is required/)).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'Feedback reason (required)' }), 'Cover an invalid value');
    await user.click(screen.getByRole('button', { name: 'Save mock review' }));
    await screen.findByText(/rejected · case v1 · review v1/);
    await user.click(screen.getAllByRole('button', { name: 'Review case' })[1]);
    await user.click(screen.getByRole('button', { name: 'Save mock review' }));
    await screen.findByText(/approved · case v1 · review v1/);
    await user.click(screen.getByRole('checkbox', { name: /reject: Cover an invalid value/ }));
    await user.click(screen.getByRole('button', { name: 'Generate mock revision' }));
    expect(await screen.findByText(/TC_MOCK_001: Mock revision scenario 1/)).toBeTruthy();
    expect(screen.getByText(/Previous execution:/)).toBeTruthy();
    expect(screen.getByText(/TC_MOCK_001: Mock form scenario 1/)).toBeTruthy();
    expect(screen.getByText(/Revision 1 · 1 feedback/)).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('preserves a draft on conflict and makes an edit a new pending version', async () => {
    const user = userEvent.setup();
    render(<PersistentGenerationWorkspace />);
    await createAndGenerate(user);
    await select(user, 'Mock scenario', 'Review conflict');
    await user.click(screen.getAllByRole('button', { name: 'Review case' })[0]);
    await select(user, 'Decision', 'Edit');
    const title = screen.getByRole('textbox', { name: 'Title' });
    await user.clear(title);
    await user.type(title, 'Edited synthetic case');
    window.confirm.mockReturnValueOnce(false);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(window.confirm).toHaveBeenCalled();
    expect(title.value).toBe('Edited synthetic case');
    const steps = screen.getByRole('textbox', { name: 'Steps (one per line)' });
    await user.clear(steps);
    await user.type(steps, 'Only one step');
    await user.click(screen.getByRole('button', { name: 'Save mock review' }));
    expect(screen.getByText(/provide 5–8 nonempty steps/)).toBeTruthy();
    await user.clear(steps);
    await user.type(steps, 'Open{Enter}Enter{Enter}Check{Enter}Submit{Enter}Inspect');
    await user.click(screen.getByRole('button', { name: 'Save mock review' }));
    expect(await screen.findByText(/Mock review version conflict/)).toBeTruthy();
    expect(title.value).toBe('Edited synthetic case');
    await user.click(screen.getByRole('button', { name: 'Reload current version' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save mock review' }).disabled).toBe(false));
    expect(await screen.findByText(/Compare it with the latest saved case/)).toBeTruthy();
    expect(title.value).toBe('Edited synthetic case');
    await user.click(screen.getByRole('button', { name: 'Save mock review' }));
    expect(await screen.findByText(/pending · case v2 · review v1/)).toBeTruthy();
    expect(screen.getByText(/TC_MOCK_001: Edited synthetic case/)).toBeTruthy();
  });

  it('keeps mock history across navigation and clearly reports rate limiting', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<PersistentGenerationWorkspace />);
    await createAndGenerate(user);
    unmount();
    render(<PersistentGenerationWorkspace />);
    const history = await screen.findByRole('button', { name: /text conversation/ });
    await user.click(history);
    const executions = await screen.findByRole('button', { name: /completed · Original/ });
    await user.click(executions);
    expect(await screen.findByText(/TC_MOCK_001: Mock form scenario 1/)).toBeTruthy();
    await select(user, 'Mock scenario', 'Rate limited');
    await user.type(screen.getByRole('textbox', { name: 'User story or query' }), 'Another synthetic story');
    await user.click(screen.getByRole('button', { name: 'Generate mock cases' }));
    expect(await screen.findByText(/Mock rate limit reached/)).toBeTruthy();
  });

  it('distinguishes a simulated fallback from unavailable RAG context', async () => {
    const user = userEvent.setup();
    render(<PersistentGenerationWorkspace />);
    await user.click(screen.getByRole('button', { name: 'New mock conversation' }));
    await screen.findByText(/Selected conversation: [a-f0-9-]{36}/);
    await user.type(screen.getByRole('textbox', { name: 'User story or query' }), 'Synthetic story');
    await select(user, 'Mock scenario', 'Provider fallback');
    await user.click(screen.getByRole('button', { name: 'Generate mock cases' }));
    expect(await screen.findByText(/Mock provider fallback was used/)).toBeTruthy();
    await select(user, 'Mock scenario', 'No matching context');
    await user.click(screen.getByRole('button', { name: 'Generate mock cases' }));
    expect(await screen.findByText(/No mock references found/)).toBeTruthy();
  });
});
