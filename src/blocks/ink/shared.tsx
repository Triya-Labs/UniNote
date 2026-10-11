// Small pieces shared by the sketch, diagram and image blocks.
import { useEffect, useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { fileUrl, getFile } from '../../store';
import { RichText } from '../../editor/RichText';
import { Inline } from '../../editor/inline';
import type { FocusWhere } from '../../editor/types';

/** Object URL for a stored file id. */
export function useFileUrl(id?: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    if (!id) { setUrl(null); return; }
    fileUrl(id).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [id]);
  return url;
}

export async function fileDataUrl(id: string): Promise<string | null> {
  const f = await getFile(id);
  if (!f) return null;
  return await new Promise((res) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => res(null);
    r.readAsDataURL(f.blob);
  });
}

/** The caption line under every sketch, diagram and image: this is what search finds. */
export function Caption({ value, onChange, editable, pageId, focus, onFocused, placeholder = 'Caption — this is what search finds', print }: {
  value: string;
  onChange: (v: string) => void;
  editable: boolean;
  pageId: string;
  focus?: FocusWhere | null;
  onFocused?: () => void;
  placeholder?: string;
  print?: boolean;
}) {
  if (print) return value ? <figcaption className="ink-caption"><Inline text={value} pageId={pageId} /></figcaption> : null;
  return (
    <figcaption className="ink-caption">
      <RichText
        value={value}
        onChange={onChange}
        editable={editable}
        pageId={pageId}
        placeholder={placeholder}
        showPlaceholder={editable}
        singleLine
        focus={focus}
        onFocused={onFocused}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); (e.currentTarget as HTMLTextAreaElement).blur(); return true; } }}
      />
    </figcaption>
  );
}

/** Static SVG markup of a React SVG element, with theme variables resolved to the light paper palette. */
export function staticSvg(el: ReactElement): string {
  const html = renderToStaticMarkup(el);
  return resolveVars(html);
}

/** Replace theme variables with the light paper palette (exports do not follow the screen theme). */
export function resolveVars(s: string): string {
  return s.replace(/var\(--([\w-]+)\)/g, (_, n: string) => EXPORT_FALLBACK[n] ?? '#1c2230');
}

export const EXPORT_FALLBACK: Record<string, string> = {
  'pen-ink': '#1c2230', 'pen-blue': '#2a59a3', 'pen-red': '#b83a28', 'pen-green': '#2c7a4b', 'pen-amber': '#d39a1c',
  'pen-violet': '#6b4fb3', 'pen-teal': '#1d7c7a', ink: '#1c2230', 'ink-2': '#464e5f', 'ink-3': '#7a8191', 'ink-4': '#a8adb8',
  paper: '#fffdf8', 'paper-2': '#faf7f0', raised: '#ffffff', accent: '#2a59a3', 'accent-soft': 'rgba(42,89,163,0.09)',
  amber: '#b77b12', red: '#b83a28', green: '#2c7a4b', line: '#e4dfd3', 'line-2': '#d6cfbf', 'line-strong': '#bdb4a1',
  grid: 'rgba(42,89,163,0.10)', 'grid-strong': 'rgba(42,89,163,0.2)',
  'amber-soft': 'rgba(201,138,27,0.13)', 'accent-soft-2': 'rgba(42,89,163,0.16)', 'red-soft': 'rgba(184,58,40,0.09)', 'green-soft': 'rgba(44,122,75,0.1)',
  violet: '#6b4fb3', teal: '#1d7c7a'
};

/** Trigger a download of text / blob content. */
export function saveAs(name: string, data: Blob | string, mime = 'image/svg+xml') {
  const blob = typeof data === 'string' ? new Blob([data], { type: mime }) : data;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

export const fileSlug = (s: string, fallback: string) =>
  (s || fallback).replace(/[*_`$[\]()#]/g, '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || fallback;
