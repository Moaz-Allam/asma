import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Spec 0006 AC-8: `removeOld` compares what it asked to delete with what Storage says it deleted. A hidden
 * or kept object is simply missing from Storage's answer, never an error, so only the comparison catches it.
 */

const m = vi.hoisted(() => ({ remove: vi.fn(), from: vi.fn(), sign: vi.fn() }));

vi.mock('@/lib/db/server', () => ({
  createSupabaseServer: vi.fn(async () => ({ storage: { from: m.from } })),
}));

import { firstBytes, removeOld } from '@/lib/storage/server';

beforeEach(() => {
  vi.clearAllMocks();
  m.from.mockReturnValue({ remove: m.remove, createSignedUrl: m.sign });
});

describe('removeOld', () => {
  it('reports nothing failed when every path was deleted', async () => {
    m.remove.mockResolvedValue({ data: [{ name: 'a.jpg' }, { name: 'b.jpg' }], error: null });
    await expect(removeOld('provider-documents', ['a.jpg', 'b.jpg'])).resolves.toEqual({ failed: [] });
    expect(m.from).toHaveBeenCalledWith('provider-documents');
  });

  it('reports the paths missing from a partial answer', async () => {
    m.remove.mockResolvedValue({ data: [{ name: 'a.jpg' }], error: null });
    await expect(removeOld('provider-documents', ['a.jpg', 'b.jpg'])).resolves.toEqual({ failed: ['b.jpg'] });
  });

  it('reports every path when Storage deleted none (the policy hid them): an empty list, no error', async () => {
    m.remove.mockResolvedValue({ data: [], error: null });
    await expect(removeOld('provider-photos', ['a.jpg'])).resolves.toEqual({ failed: ['a.jpg'] });
  });

  it('reports every path on an error or a throw', async () => {
    m.remove.mockResolvedValueOnce({ data: null, error: { message: 'boom' } });
    await expect(removeOld('provider-documents', ['a.jpg'])).resolves.toEqual({ failed: ['a.jpg'] });
    m.remove.mockRejectedValueOnce(new Error('network'));
    await expect(removeOld('provider-documents', ['a.jpg'])).resolves.toEqual({ failed: ['a.jpg'] });
  });

  it('asks once per path and makes no call for an empty list', async () => {
    m.remove.mockResolvedValue({ data: [{ name: 'a.jpg' }], error: null });
    await removeOld('provider-documents', ['a.jpg', 'a.jpg', '']);
    expect(m.remove).toHaveBeenCalledWith(['a.jpg']);
    m.remove.mockClear();
    await expect(removeOld('provider-documents', [])).resolves.toEqual({ failed: [] });
    expect(m.remove).not.toHaveBeenCalled();
  });
});

describe('firstBytes (R19)', () => {
  it('reads only the asked bytes through a signed link with a Range header', async () => {
    m.sign.mockResolvedValue({ data: { signedUrl: 'https://storage.test/sign/x' }, error: null });
    const fetchMock = vi.fn(
      async () => new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), { status: 206 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    try {
      await expect(firstBytes('report-photos', 'TR/a/b.jpg', 3)).resolves.toEqual(
        new Uint8Array([0xff, 0xd8, 0xff]),
      );
      expect(m.from).toHaveBeenCalledWith('report-photos');
      expect(m.sign).toHaveBeenCalledWith('TR/a/b.jpg', 60, undefined);
      const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
      expect(init.headers).toEqual({ Range: 'bytes=0-2' });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('reads only the first bytes when Storage ignores the Range header and sends the whole object', async () => {
    m.sign.mockResolvedValue({ data: { signedUrl: 'https://storage.test/sign/x' }, error: null });
    let pulled = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        if (pulled > 50) return controller.close();
        controller.enqueue(new Uint8Array(1024).fill(pulled === 1 ? 0xff : 0));
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body, { status: 200 })),
    );
    try {
      await expect(firstBytes('report-photos', 'TR/a/b.jpg', 3)).resolves.toEqual(
        new Uint8Array([0xff, 0xff, 0xff]),
      );
      expect(pulled).toBeLessThan(5);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('answers refused for an unsigned link or a 4xx, failed for a 5xx or a throw', async () => {
    m.sign.mockResolvedValueOnce({ data: null, error: { message: 'Object not found' } });
    await expect(firstBytes('report-photos', 'TR/a/b.jpg', 3)).resolves.toBe('refused');
    m.sign.mockResolvedValue({ data: { signedUrl: 'https://storage.test/sign/x' }, error: null });
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('no', { status: 400 })),
      );
      await expect(firstBytes('report-photos', 'TR/a/b.jpg', 3)).resolves.toBe('refused');
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('down', { status: 503 })),
      );
      await expect(firstBytes('report-photos', 'TR/a/b.jpg', 3)).resolves.toBe('failed');
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => Promise.reject(new Error('network'))),
      );
      await expect(firstBytes('report-photos', 'TR/a/b.jpg', 3)).resolves.toBe('failed');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
