import { BASE_URL } from './api';

export async function trashRequest<T>(path = '', body?: object, method = body ? 'POST' : 'GET'): Promise<T> {
  const token = localStorage.getItem('voidbox_token');
  const response = await fetch(BASE_URL + '/mydrops/trash' + path, {
    method,
    headers: {
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Trash request failed');
  return result as T;
}
