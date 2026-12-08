import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { searchGlobal } from './search';

function ok(body: unknown): Response {
  return {
    ok: true,
    status: 200,
    json: async () => body,
  } as Response;
}

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => vi.unstubAllGlobals());

describe('searchGlobal', () => {
  it('todas as fontes falharam: rejeita em vez de fingir lista vazia', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));

    await expect(searchGlobal('pizza')).rejects.toThrow('offline');
  });

  it('uma fonte falhou: devolve o que as outras responderam', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/reviews/search')) throw new Error('500');
      if (url.includes('/users/search')) {
        return ok({ results: [{ id: 'u1' }] });
      }
      return ok({ results: [{ id: '1' }] });
    });

    await expect(searchGlobal('pizza')).resolves.toEqual({
      places: [{ id: '1' }],
      reviews: [],
      users: [{ id: 'u1' }],
    });
  });

  it('todas responderam sem resultados: resolve com listas vazias', async () => {
    fetchMock.mockResolvedValue(ok({ results: [] }));

    await expect(searchGlobal('pizza')).resolves.toEqual({
      places: [],
      reviews: [],
      users: [],
    });
  });
});
