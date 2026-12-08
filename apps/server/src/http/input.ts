import { HttpError } from './error.js';

export function fields<const Names extends readonly string[]>(body: unknown, names: Names): Record<Names[number], string> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'invalid_input', 'Send a JSON object.');
  const object = body as Record<string, unknown>;
  if (Object.keys(object).length !== names.length || names.some((name) =>
    !Object.hasOwn(object, name) || typeof object[name] !== 'string' || !object[name] || object[name].length > 2_000)) {
    throw new HttpError(400, 'invalid_input', `Expected exactly these string fields: ${names.join(', ')}.`);
  }
  return object as Record<Names[number], string>;
}

export function idParam(params: unknown): string {
  const { id } = fields(params, ['id']);
  if (!/^[A-Za-z0-9_-]{24}$/.test(id)) throw new HttpError(404, 'not_found', 'This link was not found.');
  return id;
}
