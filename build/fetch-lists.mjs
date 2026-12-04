// Downloads the public filter lists (with their !#include files) into build/.cache.
// Usage: node build/fetch-lists.mjs [--offline]
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { LISTS } from '../src/lib/lists.js';
import { expandList } from '../src/lib/preprocess.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const CACHE_DIR = path.join(here, '.cache');

async function fetchText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'AdCut-build/1.0' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const text = await res.text();
  if (text.length < 50 || /^\s*<(!doctype|html)/i.test(text)) throw new Error(`not a filter list: ${url}`);
  return text;
}

export async function getListText(list, { offline = false } = {}) {
  await mkdir(CACHE_DIR, { recursive: true });
  const file = path.join(CACHE_DIR, list.id + '.txt');
  if (offline && existsSync(file)) return readFile(file, 'utf8');
  let lastErr;
  for (const url of list.urls) {
    try {
      const raw = await fetchText(url);
      const text = await expandList(raw, url, fetchText);
      await writeFile(file, text);
      return text;
    } catch (e) { lastErr = e; }
  }
  if (existsSync(file)) {
    console.warn(`  ! ${list.id}: download failed (${lastErr?.message}); using cached copy`);
    return readFile(file, 'utf8');
  }
  throw lastErr;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const offline = process.argv.includes('--offline');
  for (const list of LISTS) {
    const t0 = Date.now();
    const text = await getListText(list, { offline });
    console.log(`${list.id.padEnd(20)} ${(text.length / 1024).toFixed(0).padStart(6)} KB  ${Date.now() - t0} ms`);
  }
}
