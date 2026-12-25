#!/usr/bin/env node
/**
 * Stage exactly the files GitHub Pages should serve into one directory.
 *
 * Used by the Pages workflow before actions/upload-pages-artifact: the repo
 * root also holds sources, tools, node_modules and working notes, so the
 * artifact must be an explicit list, not the whole checkout.
 *
 *   node tools/stage-site.mjs [target]      # default target: _site
 *
 * Published: the six root pages, zh/, assets/, docs/*.html (the markdown
 * notes under docs/ are not part of the site) and the root metadata files
 * (sitemap, robots, llms.txt, manifest, .nojekyll).
 */
import { cpSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

export const ROOT_PAGES = ['index.html', '404.html', 'access.html', 'docs.html', 'download.html', 'privacy.html'];
export const ROOT_FILES = ['sitemap.xml', 'robots.txt', 'llms.txt', 'site.webmanifest', '.nojekyll'];
export const DIRS = ['assets', 'zh'];

function copyDir(src, dst) {
  mkdirSync(dst, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    const from = join(src, entry.name);
    const to = join(dst, entry.name);
    if (entry.isDirectory()) copyDir(from, to);
    else cpSync(from, to);
  }
}

export function stageSite(target = join(ROOT, '_site')) {
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  let files = 0;
  for (const name of ROOT_PAGES) {
    cpSync(join(ROOT, name), join(target, name));
    files++;
  }
  for (const name of ROOT_FILES) {
    cpSync(join(ROOT, name), join(target, name));
    files++;
  }
  for (const name of DIRS) {
    copyDir(join(ROOT, name), join(target, name));
  }
  /* docs/ mixes the published help pages (html) with markdown working notes
   * and local evidence folders; only its top-level .html files are published. */
  mkdirSync(join(target, 'docs'), { recursive: true });
  for (const entry of readdirSync(join(ROOT, 'docs'), { withFileTypes: true })) {
    if (entry.isFile() && extname(entry.name) === '.html') {
      cpSync(join(ROOT, 'docs', entry.name), join(target, 'docs', entry.name));
    }
  }
  return target;
}

function count(dir) {
  let files = 0;
  let bytes = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) {
      const sub = count(p);
      files += sub.files;
      bytes += sub.bytes;
    } else {
      files++;
      bytes += statSync(p).size;
    }
  }
  return { files, bytes };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const target = stageSite(process.argv[2] ? resolve(process.argv[2]) : undefined);
  const total = count(target);
  console.log(`staged ${total.files} files (${(total.bytes / 1024 / 1024).toFixed(2)} MB) into ${target}`);
}