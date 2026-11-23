import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  signInWithPassword: vi.fn(),
  signOut: vi.fn(),
  from: vi.fn(),
  maybeSingle: vi.fn(),
}));

vi.mock('../src/services/supabase/client', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getUser: mocks.getUser,
      signInWithPassword: mocks.signInWithPassword,
      signOut: mocks.signOut,
    },
    from: mocks.from,
  },
}));

import { ReportService } from '../src/services/supabase/reportService';

describe('reviewer authentication', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.signInWithPassword.mockResolvedValue({ error: null });
    mocks.getUser.mockResolvedValue({
      data: { user: { id: 'reviewer-id' } },
      error: null,
    });
    mocks.from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: mocks.maybeSingle,
    });
    mocks.maybeSingle.mockResolvedValue({ data: { role: 'reviewer' }, error: null });
    mocks.signOut.mockResolvedValue({ error: null });
  });

  it('verifies the authenticated user and reviewer role after password sign-in', async () => {
    await ReportService.signInReviewer('reviewer@example.com', 'correct-password');

    expect(mocks.signInWithPassword).toHaveBeenCalledWith({
      email: 'reviewer@example.com',
      password: 'correct-password',
    });
    expect(mocks.getUser).toHaveBeenCalledOnce();
    expect(mocks.from).toHaveBeenCalledWith('user_roles');
    expect(mocks.signOut).not.toHaveBeenCalled();
  });

  it('signs out an authenticated account without reviewer permissions', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: { role: 'user' }, error: null });

    await expect(
      ReportService.signInReviewer('user@example.com', 'password')
    ).rejects.toThrow('This account is not authorized to review reports.');

    expect(mocks.signOut).toHaveBeenCalledOnce();
  });

  it('clears the session when reviewer permissions cannot be verified', async () => {
    mocks.maybeSingle.mockResolvedValue({
      data: null,
      error: { message: 'role lookup unavailable' },
    });

    await expect(
      ReportService.signInReviewer('reviewer@example.com', 'password')
    ).rejects.toThrow('Could not verify reviewer permissions: role lookup unavailable');

    expect(mocks.signOut).toHaveBeenCalledOnce();
  });

  it('reports when cleanup fails after reviewer verification fails', async () => {
    mocks.maybeSingle.mockResolvedValue({ data: { role: 'user' }, error: null });
    mocks.signOut.mockResolvedValue({ error: { message: 'network unavailable' } });

    await expect(
      ReportService.signInReviewer('user@example.com', 'password')
    ).rejects.toThrow(
      'This account is not authorized to review reports. Sign-out also failed: network unavailable'
    );
  });
});
