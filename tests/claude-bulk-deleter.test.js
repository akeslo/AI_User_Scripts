import { describe, it, expect, vi } from 'vitest';
import { loadClaudeApi } from './helpers/loadClaudeApi.js';

function jsonResponse(body, ok = true, status = 200) {
  return { ok, status, json: async () => body, text: async () => JSON.stringify(body) };
}

describe('Claude Bulk Deleter — /v1/code/sessions (GET)', () => {
  it('requests the sessions list with the exact URL, method, and headers the API expects', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        data: [
          { id: 's1', title: 'Web chat', tags: ['cowork-remote'] },
          { id: 's2', title: 'Code session', tags: ['remote-control-x'] },
        ],
      })
    );
    const api = loadClaudeApi({ fetch: fetchMock });

    const sessions = await api.fetchAllSessions();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('https://claude.ai/v1/code/sessions?limit=200&exclude_tags=-');
    expect(opts.method).toBeUndefined(); // fetch defaults to GET
    expect(opts.credentials).toBe('include');
    expect(opts.cache).toBe('no-store');
    expect(opts.headers).toMatchObject({
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'anthropic-client-platform': 'web_claude_ai',
      'anthropic-version': '2023-06-01',
    });

    expect(sessions).toHaveLength(2);
    expect(sessions[0]).toMatchObject({ _kind: 'code', _id: 's1', _webChat: true });
    expect(sessions[1]).toMatchObject({ _kind: 'code', _id: 's2', _webChat: false });
  });

  it('fails gracefully (returns []) when the API responds with a non-OK status', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, false, 500));
    const api = loadClaudeApi({ fetch: fetchMock });

    const sessions = await api.fetchAllSessions();
    expect(sessions).toEqual([]);
  });

  it('fails gracefully (returns []) when the response body is missing the expected `data` field', async () => {
    // Malformed/unexpected shape: API returns 200 but no `data` array.
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ unexpected: 'shape' }));
    const api = loadClaudeApi({ fetch: fetchMock });

    const sessions = await api.fetchAllSessions();
    expect(sessions).toEqual([]);
  });
});

describe('Claude Bulk Deleter — /v1/code/sessions/<id> (DELETE)', () => {
  it('sends a DELETE with the exact URL and headers, and no body, for a Claude Code session', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, true, 200));
    const api = loadClaudeApi({ fetch: fetchMock });

    const ok = await api.deleteChat({ _kind: 'code', _id: 's1', _title: 'Code session' });

    expect(ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('https://claude.ai/v1/code/sessions/s1');
    expect(opts.method).toBe('DELETE');
    expect(opts.credentials).toBe('include');
    expect(opts.body).toBeUndefined();
    expect(opts.headers).toMatchObject({
      'anthropic-client-platform': 'web_claude_ai',
      'anthropic-version': '2023-06-01',
    });
  });

  it('returns false when the delete request fails', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, false, 404));
    const api = loadClaudeApi({ fetch: fetchMock });

    const ok = await api.deleteChat({ _kind: 'code', _id: 'missing', _title: 'gone' });
    expect(ok).toBe(false);
  });

  it('uses the frame-specific headers and URL shape for artifact frames', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({}, true, 200));
    const api = loadClaudeApi({ fetch: fetchMock });

    await api.deleteChat({ _kind: 'frame', _id: 'artifact-slug', _title: 'An artifact' });

    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toBe('https://claude.ai/api/frame/artifact-slug?org=org-test-123');
    expect(opts.headers).toMatchObject({ 'x-frame-cp': 'go' });
  });
});

describe('Claude Bulk Deleter — star/pin guard on the bulk queue', () => {
  // The button promises "Delete Unstarred Chats", but the guard was applied only to
  // legacy chat_conversations; web-chat sessions were queued unconditionally. The
  // sessions endpoint omits the field today, which is exactly what makes the gap
  // invisible until the day it does not.
  const api = () => loadClaudeApi({ fetch: vi.fn() });

  it('protects a starred item', () => {
    expect(api().isProtectedFromBulkDelete({ is_starred: true })).toBe(true);
  });

  it('protects a pinned item, not just a starred one', () => {
    expect(api().isProtectedFromBulkDelete({ is_pinned: true })).toBe(true);
    expect(api().isProtectedFromBulkDelete({ pinned: true })).toBe(true);
    expect(api().isProtectedFromBulkDelete({ starred: true })).toBe(true);
  });

  it('does not protect an ordinary chat', () => {
    expect(api().isProtectedFromBulkDelete({ uuid: 'abc', name: 'hello' })).toBe(false);
    expect(api().isProtectedFromBulkDelete({ is_starred: false })).toBe(false);
  });

  it('treats a missing star field as unprotected rather than throwing', () => {
    expect(api().isProtectedFromBulkDelete({})).toBe(false);
    expect(api().isProtectedFromBulkDelete(null)).toBe(false);
    expect(api().isProtectedFromBulkDelete(undefined)).toBe(false);
  });
});

describe('Claude Bulk Deleter — live-session guard on Claude Code sessions', () => {
  // A live agent run must never be offered for deletion. `status` is the only field
  // tested, and only positively against a known-inactive set — an unknown future
  // status value must read as live, never as safe-to-offer.
  const api = () => loadClaudeApi({ fetch: vi.fn() });

  it('treats an archived session as inactive', () => {
    expect(api().isInactiveCodeSession({ status: 'archived' })).toBe(true);
    expect(api().isInactiveCodeSession({ status: 'ARCHIVED' })).toBe(true);
  });

  it('treats a live-status session as active (not inactive), even with a completed bucket', () => {
    expect(api().isInactiveCodeSession({ status: 'active', status_bucket: 'completed' })).toBe(false);
    expect(api().isInactiveCodeSession({ status: 'active', status_bucket: 'working' })).toBe(false);
  });

  it('treats an explicit archived flag as inactive regardless of status', () => {
    expect(api().isInactiveCodeSession({ is_archived: true, status: 'active' })).toBe(true);
    expect(api().isInactiveCodeSession({ archived: true, status: 'active' })).toBe(true);
  });

  it('treats an unknown/future status value as live, not inactive', () => {
    expect(api().isInactiveCodeSession({ status: 'some_future_status' })).toBe(false);
  });

  it('treats a missing or malformed session as not inactive rather than throwing', () => {
    expect(api().isInactiveCodeSession({})).toBe(false);
    expect(api().isInactiveCodeSession(null)).toBe(false);
    expect(api().isInactiveCodeSession(undefined)).toBe(false);
  });
});

describe('Claude Bulk Deleter — artifacts listing (/api/frame/artifacts)', () => {
  it('pages through, keeps the starred flag so the guard skips them, and drops artifacts shared with you', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        artifacts: [
          { id: 'a1', rel: 'mine', title: 'Starred', starred: true },
          { id: 'a2', rel: 'mine', title: 'Plain' },
          { id: 'a3', rel: 'shared', title: 'Someone else' },
        ],
        next_page_token: 'tok 2',
      }))
      .mockResolvedValueOnce(jsonResponse({ artifacts: [{ id: 'a4', rel: 'mine', title: 'Old' }] }));
    const api = loadClaudeApi({ fetch: fetchMock });

    const items = await api.fetchFrames();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [url1, opts1] = fetchMock.mock.calls[0];
    expect(url1).toBe('https://claude.ai/api/frame/artifacts?rel=all&empty=exclude&limit=48&sort=last_viewed&org=org-test-123');
    expect(opts1.headers).toMatchObject({ 'x-frame-cp': 'go' });
    expect(fetchMock.mock.calls[1][0]).toContain('&page_token=tok%202');

    expect(items.map((i) => i._id)).toEqual(['a1', 'a2', 'a4']);
    expect(items.every((i) => i._kind === 'frame')).toBe(true);
    expect(items.filter((i) => !api.isProtectedFromBulkDelete(i)).map((i) => i._id)).toEqual(['a2', 'a4']);
  });

  it('keeps what it already listed when a later page fails', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ artifacts: [{ id: 'a1', rel: 'mine' }], next_page_token: 't' }))
      .mockResolvedValueOnce(jsonResponse({}, false, 500));
    const api = loadClaudeApi({ fetch: fetchMock });

    expect((await api.fetchFrames()).map((i) => i._id)).toEqual(['a1']);
  });
});
