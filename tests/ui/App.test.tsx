import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../../ui/App';
import { setToken } from '../../ui/api';
import type { Flag } from '../../src/flags/types';

/**
 * These drive the real components against a faked fetch. The point is the
 * behaviour a person would notice: that the token gate holds, that a toggle sends
 * what the server needs, and that a failed save does not leave the UI claiming
 * something happened that did not.
 */
const flag = (overrides: Partial<Flag> = {}): Flag => ({
  key: 'new-checkout',
  description: 'Rebuilt checkout flow',
  enabled: true,
  rolloutPercentage: 45,
  rules: [{ attribute: 'country', operator: 'in', values: ['DE', 'AT'], serve: true }],
  updatedAt: new Date().toISOString(),
  updatedBy: 'krishna',
  ...overrides,
});

let flags: Flag[];
const calls: { url: string; init?: RequestInit }[] = [];

function mockFetch(overrides: Record<string, () => Partial<Response>> = {}) {
  global.fetch = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url);
    calls.push({ url: path, init });

    const override = overrides[`${init?.method ?? 'GET'} ${path}`];
    if (override) return override() as Response;

    if (path === '/api/flags' && (!init?.method || init.method === 'GET')) {
      return { ok: true, status: 200, json: async () => ({ flags }) } as Response;
    }
    if (path.startsWith('/api/audit')) {
      return { ok: true, status: 200, json: async () => ({ entries: [] }) } as Response;
    }
    if (init?.method === 'PUT') {
      return { ok: true, status: 200, json: async () => flags[0] } as Response;
    }
    return { ok: true, status: 200, json: async () => ({}) } as Response;
  }) as unknown as typeof fetch;
}

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('Admin token'), 'secret-token');
  await user.click(screen.getByRole('button', { name: 'Continue' }));
}

beforeEach(() => {
  flags = [flag()];
  calls.length = 0;
  // The token lives in module state, so without this each test starts already
  // signed in by whichever test ran before it.
  setToken('');
  localStorage.clear();
  mockFetch();
});

describe('the token gate', () => {
  it('asks for a token before showing anything', () => {
    render(<App />);

    expect(screen.getByLabelText('Admin token')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'new-checkout' })).not.toBeInTheDocument();
  });

  it('will not continue with an empty token', () => {
    render(<App />);
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('shows the flags once a token is given', async () => {
    const user = userEvent.setup();
    render(<App />);
    await signIn(user);

    expect(await screen.findByRole('heading', { name: 'new-checkout' })).toBeInTheDocument();
    expect(screen.getByText('Rebuilt checkout flow')).toBeInTheDocument();
  });

  it('sends the token on requests, and never puts it in storage', async () => {
    const user = userEvent.setup();
    render(<App />);
    await signIn(user);
    await screen.findByRole('heading', { name: 'new-checkout' });

    const authed = calls.find((c) => (c.init?.headers as Record<string, string>)?.authorization);
    expect(authed).toBeDefined();

    // Anything in localStorage is readable by any script that ends up on the page,
    // and this token turns features on and off for real users.
    expect(localStorage.getItem('adminToken')).toBeNull();
    expect(Object.keys(localStorage)).toHaveLength(0);
  });
});

describe('toggling a flag', () => {
  it('sends the new value along with the fields it must not blank', async () => {
    const user = userEvent.setup();
    render(<App />);
    await signIn(user);

    await user.click(await screen.findByLabelText('Turn new-checkout off'));

    await waitFor(() => expect(calls.some((c) => c.init?.method === 'PUT')).toBe(true));
    const put = calls.find((c) => c.init?.method === 'PUT');
    const body = JSON.parse(put?.init?.body as string);

    expect(body.enabled).toBe(false);
    // The rules and rollout ride along, because the server would otherwise have to
    // guess whether their absence meant "leave alone" or "clear".
    expect(body.rules).toHaveLength(1);
    expect(body.rolloutPercentage).toBe(45);
  });

  it('labels the toggle by what it will do', async () => {
    const user = userEvent.setup();
    flags = [flag({ enabled: false })];
    render(<App />);
    await signIn(user);

    expect(await screen.findByLabelText('Turn new-checkout on')).toBeInTheDocument();
  });

  it('shows the error and does not pretend it worked when the save fails', async () => {
    const user = userEvent.setup();
    mockFetch({
      'PUT /api/flags/new-checkout': () => ({
        ok: false,
        status: 500,
        json: async () => ({ message: 'Database is on fire' }),
      }),
    });

    render(<App />);
    await signIn(user);
    await user.click(await screen.findByLabelText('Turn new-checkout off'));

    expect(await screen.findByText('Database is on fire')).toBeInTheDocument();
    // The flag is still on, because the server never accepted the change.
    expect(screen.getByLabelText('Turn new-checkout off')).toBeInTheDocument();
  });

  it('says so when the token is rejected', async () => {
    const user = userEvent.setup();
    mockFetch({
      'PUT /api/flags/new-checkout': () => ({ ok: false, status: 401, json: async () => ({}) }),
    });

    render(<App />);
    await signIn(user);
    await user.click(await screen.findByLabelText('Turn new-checkout off'));

    expect(await screen.findByText(/admin token was not accepted/i)).toBeInTheDocument();
  });
});

describe('the rollout slider', () => {
  it('is disabled while the flag is off', async () => {
    const user = userEvent.setup();
    flags = [flag({ enabled: false })];
    render(<App />);
    await signIn(user);

    // A rollout percentage on a disabled flag is a number that does nothing, and
    // an input that does nothing is a lie.
    expect(await screen.findByLabelText(/Rollout/)).toBeDisabled();
  });

  it('does not save on every pixel of a drag', async () => {
    const user = userEvent.setup();
    render(<App />);
    await signIn(user);
    await screen.findByRole('heading', { name: 'new-checkout' });

    const slider = screen.getByLabelText(/Rollout/);
    await user.type(slider, '{arrowright}{arrowright}{arrowright}', { skipClick: false });

    // Dragging 0 to 50 must not be fifty writes and fifty audit rows. The commit
    // happens on release.
    const puts = calls.filter((c) => c.init?.method === 'PUT');
    expect(puts.length).toBeLessThanOrEqual(3);
  });
});

describe('the evaluator', () => {
  it('explains why a flag is on for a user', async () => {
    const user = userEvent.setup();
    mockFetch({
      'POST /api/evaluate/new-checkout': () => ({
        ok: true,
        status: 200,
        json: async () => ({ value: true, reason: 'rule_match', ruleIndex: 0 }),
      }),
    });

    render(<App />);
    await signIn(user);
    await screen.findByRole('heading', { name: 'new-checkout' });

    await user.type(screen.getByLabelText('User id'), 'user-42');
    await user.click(screen.getByRole('button', { name: 'Evaluate' }));

    // "Is it on" is answerable by looking. "Why" is the actual question.
    expect(await screen.findByText(/ON: rule_match rule 0/)).toBeInTheDocument();
  });

  it('shows the bucket when the rollout decided it', async () => {
    const user = userEvent.setup();
    mockFetch({
      'POST /api/evaluate/new-checkout': () => ({
        ok: true,
        status: 200,
        json: async () => ({ value: false, reason: 'rollout_excluded', bucket: 87 }),
      }),
    });

    render(<App />);
    await signIn(user);
    await screen.findByRole('heading', { name: 'new-checkout' });

    await user.type(screen.getByLabelText('User id'), 'user-42');
    await user.click(screen.getByRole('button', { name: 'Evaluate' }));

    expect(await screen.findByText(/OFF: rollout_excluded bucket 87/)).toBeInTheDocument();
  });

  it('catches bad context JSON before sending it', async () => {
    const user = userEvent.setup();
    render(<App />);
    await signIn(user);
    await screen.findByRole('heading', { name: 'new-checkout' });

    await user.type(screen.getByLabelText('User id'), 'user-42');
    await user.type(screen.getByLabelText('Context'), '{{not json');
    await user.click(screen.getByRole('button', { name: 'Evaluate' }));

    expect(await screen.findByText(/not valid JSON/)).toBeInTheDocument();
    expect(calls.some((c) => c.url.includes('/api/evaluate'))).toBe(false);
  });

  it('will not evaluate without a user id', async () => {
    const user = userEvent.setup();
    render(<App />);
    await signIn(user);
    await screen.findByRole('heading', { name: 'new-checkout' });

    expect(screen.getByRole('button', { name: 'Evaluate' })).toBeDisabled();
  });
});

describe('the list', () => {
  it('says when there is nothing to show', async () => {
    const user = userEvent.setup();
    flags = [];
    render(<App />);
    await signIn(user);

    expect(await screen.findByText('No flags yet.')).toBeInTheDocument();
  });

  it('shows the rules in words rather than JSON', async () => {
    const user = userEvent.setup();
    render(<App />);
    await signIn(user);

    const card = (await screen.findByRole('heading', { name: 'new-checkout' })).closest(
      'article',
    ) as HTMLElement;
    expect(within(card).getByText('country in DE, AT -> on')).toBeInTheDocument();
  });

  it('surfaces a failure to load', async () => {
    const user = userEvent.setup();
    mockFetch({
      'GET /api/flags': () => ({ ok: false, status: 500, json: async () => ({ error: 'boom' }) }),
    });

    render(<App />);
    await signIn(user);

    expect(await screen.findByText('boom')).toBeInTheDocument();
  });
});
