// Checks every logo under brands/ follows CONTENT.md. Runs on pull requests and pushes.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { ROOT, checkLogo, taxonomy } from './lib.mjs';

const errors = [];
const dirs = (p) => readdirSync(p, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('.')).map((d) => d.name);
const ids = (list) => list.map((x) => x.id);
// A logo type (icon), the same with a name or number (icon-alternate, icon-2), or other-<name>
const variantOk = (v) =>
  /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) &&
  (/^other-./.test(v) || ids(taxonomy.variants).some((id) => id !== 'other' && (v === id || v.startsWith(`${id}-`))));
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const HANDLE = /^[a-z0-9](?:[a-z0-9-]{0,38})$/;
// A day, or the exact UTC time the bot approved it
const DATE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}Z)?$/;

// The About article (brands/<brand>/about.md): known facts fields, plain Markdown, no HTML
const FACTS = ['industry', 'founded', 'headquarters', 'parent', 'slogan', 'first_appearance', 'website'];
const ARTICLE_KEYS = [...FACTS, 'games', 'draft', 'contributors', 'updated'];
function checkArticle(where) {
  const file = join(ROOT, where, 'about.md');
  if (!existsSync(file)) return;
  const at = `${where}/about.md`;
  const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const match = text.match(/^---\n([\s\S]*?)\n---\n?/);
  let front = {};
  try {
    front = match ? YAML.parse(match[1]) ?? {} : {};
  } catch (e) {
    errors.push(`${at}: the facts at the top aren't valid YAML (${e.message.split('\n')[0]})`);
    return;
  }
  const body = match ? text.slice(match[0].length) : text;

  for (const key of Object.keys(front)) {
    if (!ARTICLE_KEYS.includes(key)) errors.push(`${at}: unknown field "${key}" (allowed: ${ARTICLE_KEYS.join(', ')})`);
  }
  for (const key of FACTS) {
    const v = front[key];
    if (v !== undefined && v !== null && (typeof v === 'object' || String(v).length > 150)) errors.push(`${at}: ${key} must be a short line of text`);
  }
  if (front.games !== undefined && (!Array.isArray(front.games) || front.games.some((g) => !ids(taxonomy.games).includes(g)))) {
    errors.push(`${at}: games must be a list of ${ids(taxonomy.games).join(', ')}`);
  }
  if (front.contributors !== undefined && (!Array.isArray(front.contributors) || front.contributors.some((h) => !HANDLE.test(String(h).toLowerCase())))) {
    errors.push(`${at}: contributors must be a list of GitHub handles`);
  }
  if (front.updated !== undefined && !DATE.test(String(front.updated))) errors.push(`${at}: updated must be a YYYY-MM-DD date`);
  if (front.draft !== undefined && typeof front.draft !== 'boolean') errors.push(`${at}: draft must be true or false`);

  if (!body.trim()) errors.push(`${at}: the article is empty`);
  if (body.length > 30000) errors.push(`${at}: the article is too long (keep it under 30,000 characters)`);
  // HTML is stripped by the site anyway; refusing it keeps articles plain Markdown
  if (/<\/?[a-z!][^>]*>/i.test(body.replace(/`[^`]*`/g, ''))) errors.push(`${at}: use Markdown, not HTML tags`);
  if (/!\[[^\]]*\]\(/.test(body)) errors.push(`${at}: images aren't supported in articles yet`);
}

let count = 0;
for (const brand of dirs(join(ROOT, 'brands'))) {
  const where = `brands/${brand}`;
  if (!SLUG.test(brand)) errors.push(`${where}: folder name must be lowercase-with-dashes`);
  const brandFile = join(ROOT, where, 'brand.yml');
  if (!existsSync(brandFile)) { errors.push(`${where}: missing brand.yml`); continue; }
  const info = YAML.parse(readFileSync(brandFile, 'utf8')) ?? {};
  if (!info.name) errors.push(`${where}/brand.yml: missing name`);
  if (!ids(taxonomy.games).includes(info.game)) errors.push(`${where}/brand.yml: game "${info.game}" isn't one of ${ids(taxonomy.games).join(', ')}`);
  if (info.description !== undefined && (typeof info.description !== 'string' || info.description.length > 300)) errors.push(`${where}/brand.yml: description must be text under 300 characters`);
  if (!ids(taxonomy.categories).includes(info.category)) errors.push(`${where}/brand.yml: category "${info.category}" isn't one of ${ids(taxonomy.categories).join(', ')}`);

  checkArticle(where);

  for (const variant of dirs(join(ROOT, where))) {
    if (!variantOk(variant)) errors.push(`${where}/${variant}: unknown logo type (see CONTENT.md)`);
    const artists = dirs(join(ROOT, where, variant));
    const featured = [];
    for (const artist of artists) {
      const dir = join(ROOT, where, variant, artist);
      const at = `${where}/${variant}/${artist}`;
      if (!HANDLE.test(artist)) errors.push(`${at}: folder must be the artist's lowercase GitHub handle`);
      const meta = existsSync(join(dir, 'meta.yml')) ? YAML.parse(readFileSync(join(dir, 'meta.yml'), 'utf8')) ?? {} : null;
      if (!meta) { errors.push(`${at}: missing meta.yml`); continue; }
      if (meta.artist !== artist) errors.push(`${at}/meta.yml: artist must be "${artist}"`);
      if (!DATE.test(String(meta.added))) errors.push(`${at}/meta.yml: added must be a YYYY-MM-DD date or UTC time (2026-11-03T21:05:00Z)`);
      if (meta.updated !== undefined && !DATE.test(String(meta.updated))) errors.push(`${at}/meta.yml: updated must be a YYYY-MM-DD date or UTC time (2026-11-03T21:05:00Z)`);
      if (meta.lore !== undefined && !ids(taxonomy.lore).includes(meta.lore)) errors.push(`${at}/meta.yml: lore must be canon or fanon`);
      if (meta.featured) featured.push(artist);

      const src = ['logo.svg', 'logo.png'].find((f) => existsSync(join(dir, f)));
      if (!src) { errors.push(`${at}: needs logo.svg or logo.png`); continue; }
      const result = await checkLogo(readFileSync(join(dir, src)));
      errors.push(...result.errors.map((e) => `${at}/${src}: ${e}`));
      count++;
    }
    // Approvals that race can leave two featured versions; the site picks the earliest, so just flag it
    if (artists.length > 1 && featured.length !== 1) {
      console.warn(`! ${where}/${variant}: ${featured.length} versions marked featured; the earliest added is shown. Set exactly one to tidy up.`);
    }
  }
}

if (errors.length) {
  console.error(errors.map((e) => `✗ ${e}`).join('\n'));
  process.exit(1);
}
console.log(`✓ ${count} logos OK`);
