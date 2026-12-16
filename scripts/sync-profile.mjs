#!/usr/bin/env node
/**
 * sync-profile.mjs — rebuild auto-synced README sections from rxerium.com.
 *
 * Blocks (between <!-- NAME:START --> / <!-- NAME:END --> markers):
 *   SPEAKING  top speaking engagements, from /data/about.json (speaking.talks)
 *   RESEARCH  research and blog posts, from /data/blog-posts.js
 * Everything outside the markers is left untouched.
 *
 * Usage: node scripts/sync-profile.mjs --readme README.md [--site https://rxerium.com]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const MIRROR = 'https://rxerium.github.io/rxerium.com';

// Curated "top" list, in display order. `match` is tested against the
// engagement's event name. Entries with no match on the site are skipped.
const TOP_EVENTS = [
  { match: /DEF CON 34/i, label: 'DEF CON 34' },
  { match: /DEF CON 33/i, label: 'DEF CON 33' },
  { match: /SecTor/i, label: 'BlackHat SecTor, Toronto' },
  { match: /BSides Las Vegas/i, label: 'BSides Las Vegas' },
  { match: /OWASP London/i, label: 'OWASP London' },
  { match: /UK Government/i, label: 'UK Government' },
];

// Posts on the site that are deliberately left off the README.
const EXCLUDED_POSTS = new Set(['detection-for-cve-2025-8875-and-cve-2025-8876']);

function args() {
  const o = { site: 'https://rxerium.com' };
  for (let i = 2; i < process.argv.length; i++) {
    const a = process.argv[i];
    if (a === '--readme') o.readme = process.argv[++i];
    else if (a === '--site') o.site = process.argv[++i].replace(/\/$/, '');
    else { console.error(`Unknown argument: ${a}`); process.exit(2); }
  }
  if (!o.readme) { console.error('Usage: sync-profile.mjs --readme <path> [--site <url>]'); process.exit(2); }
  return o;
}

async function get(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  return res.text();
}

// GitHub runners egress from datacenter IPs that Cloudflare may block, so
// try each candidate URL in turn (API route, static path, github.io mirror).
async function getFirst(urls) {
  let last;
  for (const u of urls) {
    try { return await get(u); } catch (e) { last = e; console.log(`${e.message}; trying next...`); }
  }
  throw last;
}

const year = (d) => String(d ?? '').slice(0, 4);

function buildSpeaking(about) {
  const talks = about.speaking?.talks ?? [];
  const lines = [];
  for (const { match, label } of TOP_EVENTS) {
    const hits = talks.filter((t) => match.test(t.event ?? ''));
    if (!hits.length) continue;
    const yr = year(hits[0].date);
    const talkTitles = [...new Set(hits.filter((t) => t.type === 'talk').map((t) => t.title))];
    const workshops = hits.filter((t) => t.type === 'workshop').length;
    const parts = [];
    if (match.test('UK Government')) parts.push('security research briefing');
    else if (/Recon Village talk$/i.test(talkTitles[0] ?? '') || /DEF CON 34 Recon/i.test(talkTitles[0] ?? '')) {
      parts.push('Recon Village talk');
    } else if (talkTitles.length) parts.push(talkTitles.join('; '));
    if (workshops) parts.push(`${workshops === 1 ? 'a' : 'two'} Social Engineering Village workshop${workshops > 1 ? 's' : ''} (Zero Day Hire)`);
    lines.push(`- **${label}** (${yr}) — ${parts.join(' and ')}`);
  }
  return lines.join('\n');
}

function buildResearch(posts, site) {
  return posts
    .filter((p) => !p.hidden && !p.draft && !EXCLUDED_POSTS.has(p.slug))
    .map((p) => {
      const url = p.externalUrl || `${site}/posts/${p.slug}/`;
      const domain = new URL(url).hostname.replace(/^www\./, '');
      return `- (${domain}) [${p.title}](${url})`;
    })
    .join('\n');
}

function replaceBlock(text, name, inner) {
  const s = `<!-- ${name}:START -->`, e = `<!-- ${name}:END -->`;
  const a = text.indexOf(s), b = text.indexOf(e);
  if (a === -1 || b === -1 || b < a) throw new Error(`${name} markers missing in README`);
  return `${text.slice(0, a + s.length)}\n${inner}\n${text.slice(b)}`;
}

async function main() {
  const { readme, site } = args();
  const about = JSON.parse(await getFirst([`${site}/api/about`, `${site}/data/about.json`, `${MIRROR}/data/about.json`]));
  const postsJs = await getFirst([`${site}/data/blog-posts.js`, `${MIRROR}/data/blog-posts.js`]);
  const posts = JSON.parse(postsJs.slice(postsJs.indexOf('['), postsJs.lastIndexOf(']') + 1));

  const speaking = buildSpeaking(about);
  const research = buildResearch(posts, site);
  if (!speaking || !research) throw new Error('empty section generated; refusing to write');

  const path = resolve(readme);
  const cur = readFileSync(path, 'utf8');
  let next = replaceBlock(cur, 'SPEAKING', speaking);
  next = replaceBlock(next, 'RESEARCH', research);
  if (next === cur) return console.log('no-change');
  writeFileSync(path, next);
  console.log('updated');
}

main().catch((e) => { console.error(`sync-profile failed: ${e.message}`); process.exit(1); });
