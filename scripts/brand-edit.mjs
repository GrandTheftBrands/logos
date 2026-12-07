// Reads an "Edit Brand Info" issue (label brand-edit) into the brand's new about.md.
// Blank fields keep what's there; "none" removes a fact. Used when the issue is opened/edited
// and again on approval, so it always builds on the latest about.md.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { ROOT, articleErrors, parseIssueForm, splitArticle } from './lib.mjs';

// Form label → about.md field
const FACT_FIELDS = [
  ['Industry', 'industry'],
  ['Founded', 'founded'],
  ['Headquarters', 'headquarters'],
  ['Parent Company', 'parent'],
  ['Slogan', 'slogan'],
  ['First Appearance', 'first_appearance'],
  ['Website', 'website'],
];

export function validateBrandEdit(issue) {
  const fields = parseIssueForm(issue.body);
  const errors = [];
  const notes = [];
  const editor = issue.user.login.toLowerCase();

  const brand = (fields['Brand Page'] ?? '').match(/\/brands\/([a-z0-9-]+)/i)?.[1]?.toLowerCase() ?? '';
  const brandFile = join(ROOT, 'brands', brand, 'brand.yml');
  if (!brand || !existsSync(brandFile)) {
    errors.push('**Brand Page** should be a link to a brand on the site, like `…/brands/vice-city-manatees`.');
    return { isArticle: true, errors, notes, brand, artist: editor };
  }
  const brandName = YAML.parse(readFileSync(brandFile, 'utf8'))?.name ?? brand;

  const file = join(ROOT, 'brands', brand, 'about.md');
  const isNew = !existsSync(file);
  let current = { front: {}, body: '' };
  if (!isNew) {
    try {
      current = splitArticle(readFileSync(file, 'utf8'));
    } catch {
      // A broken file on main gets replaced by this edit
    }
  }

  const front = { ...current.front };
  const changed = [];
  for (const [label, key] of FACT_FIELDS) {
    const value = (fields[label] ?? '').replace(/\s+/g, ' ').trim();
    if (!value) continue;
    if (/^(none|-)$/i.test(value)) {
      if (key in front) changed.push(label);
      delete front[key];
    } else if (value !== String(front[key] ?? '')) {
      front[key] = value;
      changed.push(label);
    }
  }

  const article = (fields['Article'] ?? '').replace(/\r\n/g, '\n').trim();
  const body = article || current.body.trim();
  if (article && article !== current.body.trim()) changed.push('Article');
  if (!body) errors.push('This brand has no About page yet, so write one in **Article**.');
  // A draft is a template full of placeholders: publishing it needs the article itself written
  if (current.front.draft && !article) errors.push('This About page is still a template. Write it in **Article** (starting from the current text) to publish it.');
  if (changed.length === 0 && body) errors.push('Nothing would change. Edit a fact or the **Article**, then save the issue.');

  const confirmed = (fields['Confirm'] ?? '').match(/- \[x\]/gi)?.length ?? 0;
  if (confirmed < 2) errors.push('Tick both boxes under **Confirm**.');

  // Credit the editor, date it, and publish a draft
  const contributors = Array.isArray(front.contributors) ? front.contributors.map(String) : [];
  if (!contributors.map((h) => h.toLowerCase()).includes(editor)) contributors.push(editor);
  front.contributors = contributors;
  front.updated = new Date().toISOString().slice(0, 10);
  if (front.draft) notes.push('The page is a draft at the moment. Approving this publishes it.');
  delete front.draft;

  const text = `---\n${YAML.stringify(front)}---\n${body}\n`;
  if (body) errors.push(...articleErrors(text).map((e) => `${e[0].toUpperCase()}${e.slice(1)}.`));

  return {
    isArticle: true,
    isNew,
    errors,
    notes,
    brand,
    brandName,
    text,
    body,
    front,
    changes: changed.join(', '),
    artist: editor,
  };
}
