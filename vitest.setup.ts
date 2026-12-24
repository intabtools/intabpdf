// Node-only Vitest setup: serve local public/fonts/editor/*.ttf files to fetch()
// so src/core/editor/bundledFonts.ts stays pure browser/worker code with zero Node branches.
import { readFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';

const FONT_DIR = resolve(process.cwd(), 'public/fonts/editor');
const realFetch = globalThis.fetch;

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const match = /\/fonts\/editor\/([^/?#]+\.ttf)$/.exec(url);
  if (match) {
    const file = basename(match[1]);
    const data = await readFile(resolve(FONT_DIR, file));
    return new Response(new Uint8Array(data), {
      status: 200,
      headers: { 'Content-Type': 'font/ttf' },
    });
  }
  return realFetch(input, init);
}) as typeof fetch;
