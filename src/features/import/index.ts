import type { ID } from '../../types';

/** A file from another note app, by its extension. */
export async function importForeign(file: File): Promise<ID | null | void> {
  if (/\.enex$/i.test(file.name)) return (await import('./evernote')).importEvernote([file]);
  return (await import('./onenote')).importOneNote([file]);
}
