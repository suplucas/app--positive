import { apiFetch } from './client';
import { searchPlaces } from './place';
import type { Review } from '../common/types';
import type { PlaceHit } from './types';
import type { UserProfile } from './types';

export type SearchResult = {
  places: PlaceHit[];
  reviews: Review[];
  users: UserProfile[];
};

// A busca de lugares vive em `api/place.ts`; reexportada aqui para as
// telas manterem um único import. Não duplicar a implementação.
export { searchPlaces };

// Busca global. Cada fonte é independente: se uma cair, ainda devolvemos
// as outras. Só rejeita quando nenhuma respondeu — senão a tela diria
// "não encontramos" mesmo com a API fora do ar.
export async function searchGlobal(
  q: string,
  baseUrl?: string,
): Promise<SearchResult> {
  const [places, reviews, users] = await Promise.allSettled([
    searchPlaces(q, undefined, baseUrl),
    searchReviews(q, baseUrl),
    searchUsers(q, baseUrl),
  ]);

  if (
    places.status === 'rejected' &&
    reviews.status === 'rejected' &&
    users.status === 'rejected'
  ) {
    throw places.reason instanceof Error
      ? places.reason
      : new Error('busca indisponível');
  }

  return {
    places: places.status === 'fulfilled' ? places.value : [],
    reviews: reviews.status === 'fulfilled' ? reviews.value : [],
    users: users.status === 'fulfilled' ? users.value : [],
  };
}

export async function searchReviews(
  q: string,
  baseUrl?: string,
): Promise<Review[]> {
  return apiFetch<{ results: Review[] }>(
    `/reviews/search?q=${encodeURIComponent(q)}`,
    { baseUrl },
  ).then((d) => (Array.isArray(d.results) ? d.results : []));
}

export async function searchUsers(
  q: string,
  baseUrl?: string,
): Promise<UserProfile[]> {
  return apiFetch<{ results: UserProfile[] }>(
    `/users/search?q=${encodeURIComponent(q)}`,
    { baseUrl },
  ).then((d) => (Array.isArray(d.results) ? d.results : []));
}
