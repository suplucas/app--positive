import { ApiError, apiBaseUrl, apiFetch, getAuthToken } from './client';
import type { FeedResponse, Review } from '../common/types';

export async function getFeed(
  userId: string,
  page: number,
  limit: number,
  baseUrl?: string,
): Promise<FeedResponse> {
  const data = await apiFetch<FeedResponse>(
    `/feed?page=${page}&limit=${limit}`,
    { userId, baseUrl },
  );
  if (
    typeof data !== 'object' ||
    data === null ||
    !Array.isArray(data.results)
  ) {
    throw new Error('GET /feed: invalid payload');
  }
  return data;
}

// Detalhe de um post (spec 6.3): usado pela tela do post (hero, likes,
// comentários). Sem userId — o endpoint é público no v1.
export async function getReview(
  id: string | number,
  baseUrl?: string,
): Promise<Review> {
  const data = await apiFetch<Review>(
    `/reviews/${encodeURIComponent(String(id))}`,
    { baseUrl },
  );
  if (typeof data !== 'object' || data === null || data.id === undefined) {
    throw new Error('GET /reviews/:id: invalid payload');
  }
  return data;
}

export type NewReview = {
  restaurantId: string;
  // escala da API 0-5; a UI v2 envia float (nota 0-10 / 2).
  rating: number;
  // Título obrigatório no compose v1 (spec 6.2: 1–60 chars no backend).
  title: string;
  comment: string | null;
  photoUrl?: string | null;
  flairs?: string[];
};

export async function postReview(
  userId: string,
  review: NewReview,
  baseUrl?: string,
): Promise<Review> {
  const data = await apiFetch<Review>('/reviews', {
    method: 'POST',
    userId,
    baseUrl,
    body: review,
  });
  if (typeof data !== 'object' || data === null || data.id === undefined) {
    throw new Error('POST /reviews: invalid payload');
  }
  return data;
}

// Incrementa o like da review no backend. O otimismo (+1) fica no hook.
export async function likeReview(
  userId: string,
  id: string | number,
  baseUrl?: string,
): Promise<{ id: number; likes: number }> {
  return apiFetch<{ id: number; likes: number }>(`/reviews/${id}/like`, {
    method: 'POST',
    userId,
    baseUrl,
  });
}

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
  '.heif': 'image/heif',
};

function fileInfo(uri: string): { name: string; mime: string } {
  const clean = uri.split('?')[0] ?? uri;
  const dot = clean.lastIndexOf('.');
  const ext = dot >= 0 ? clean.slice(dot).toLowerCase() : '.jpg';
  return { name: `photo${ext}`, mime: MIME_BY_EXT[ext] ?? 'image/jpeg' };
}

export async function uploadReviewPhoto(
  userId: string,
  uri: string,
  baseUrl?: string,
): Promise<string> {
  return uploadPhoto(userId, uri, '/uploads/review-photo', baseUrl);
}

export async function uploadAvatarPhoto(
  userId: string,
  uri: string,
  baseUrl?: string,
): Promise<string> {
  return uploadPhoto(userId, uri, '/uploads/avatar', baseUrl);
}

async function uploadPhoto(
  userId: string,
  uri: string,
  path: string,
  baseUrl?: string,
): Promise<string> {
  const { name, mime } = fileInfo(uri);

  // O fetch do Expo 58 substitui o global e não aceita a parte
  // {uri, name, type} do FormData ("Unsupported FormDataPart
  // implementation"). Lemos o arquivo local como Blob antes de anexar.
  // No iOS o Blob pode vir sem type; nesse caso forçamos pela extensão,
  // senão o multipart sai como application/octet-stream.
  const raw = await (await fetch(uri)).blob();
  const type = raw.type || mime;
  const blob = raw.type ? raw : raw.slice(0, raw.size, type);
  const form = new FormData();
  form.append('file', blob, name);

  const bearer = getAuthToken();
  const res = await fetch(`${baseUrl ?? apiBaseUrl()}${path}`, {
    method: 'POST',
    headers: {
      'x-user-id': userId,
      ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
    },
    body: form,
  });
  if (!res.ok) {
    // Mesmo padrão do apiFetch: a message do Nest vira copy de produto.
    let detail: string | undefined;
    try {
      const body = (await res.json()) as { message?: unknown };
      const msg = body?.message;
      detail = Array.isArray(msg)
        ? typeof msg[0] === 'string'
          ? msg[0]
          : undefined
        : typeof msg === 'string'
          ? msg
          : undefined;
    } catch {
      // sem body JSON
    }
    throw new ApiError(res.status, path, detail);
  }
  const data = (await res.json()) as { url?: unknown };
  if (typeof data?.url !== 'string')
    throw new Error(`POST ${path}: invalid payload`);
  return data.url;
}
