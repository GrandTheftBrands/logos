// Reads an "Edit Brand Info" issue (label brand-edit) into changes to the brand's brand.yml
// (description, real-life counterpart) and about.md (facts, article).
// Blank fields keep what's there; "none" removes one. Used when the issue is opened/edited
// and again on approval, so it always builds on the latest files.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import YAML from 'yaml';
import { BRAND_LIMITS, ROOT, articleErrors, parseIssueForm, plainText, splitArticle } from './lib.mjs';

// Form label → brand.yml field
const BRAND_FIELDS = [
  ['Description', 'description'],
  ['Real-Life Counterpart', 'counterpart'],
];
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
const FORM_LABELS = [
  'Brand Page',
  ...BRAND_FIELDS.map(([label]) => label),
  ...FACT_FIELDS.map(([label]) => label),
  'Article',
  'Sources or Notes (Optional)',
  'Confirm',
];

const isNone = (value) => /^(none|-)$/i.test(value);

/** The Article field, without the code fence older versions of the form put around it */
function articleText(value = '') {
  const text = value.replace(/\r\n/g, '\n').trim();
  return (text.match(/^```markdown\n([\s\S]*?)\n?```$/)?.[1] ?? text).trim();
}

export function validateBrandEdit(issue) {
  const fields = parseIssueForm(issue.body, FORM_LABELS);
  const errors = [];
  const notes = [];
  const editor = issue.user.login.toLowerCase();

  const brand = (fields['Brand Page'] ?? '').match(/\/brands\/([a-z0-9-]+)/i)?.[1]?.toLowerCase() ?? '';
  const brandFile = join(ROOT, 'brands', brand, 'brand.yml');
  if (!brand || !existsSync(brandFile)) {
    errors.push('**Brand Page** should be a link to a brand on the site, like `…/brands/vice-city-manatees`.');
    return { isArticle: true, errors, notes, brand, artist: editor };
  }
  const info = YAML.parse(readFileSync(brandFile, 'utf8')) ?? {};
  const brandName = info.name ?? brand;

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

  const changed = [];

  // brand.yml: only the fields that change, applied on top of the file when it's written
  const infoPatch = {};
  for (const [label, key] of BRAND_FIELDS) {
    const value = plainText(fields[label]);
    if (!value) continue;
    if (isNone(value)) {
      if (key in info) infoPatch[key] = null;
    } else if (value.length > BRAND_LIMITS[key]) {
      errors.push(`**${label}** is too long. Keep it under ${BRAND_LIMITS[key]} characters.`);
    } else if (value !== info[key]) {
      infoPatch[key] = value;
    }
    if (key in infoPatch) changed.push(label);
  }

  // about.md: facts and article
  const front = { ...current.front };
  let aboutChanged = false;
  for (const [label, key] of FACT_FIELDS) {
    const value = (fields[label] ?? '').replace(/\s+/g, ' ').trim();
    if (!value) continue;
    if (isNone(value) ? !(key in front) : value === String(front[key] ?? '')) continue;
    if (isNone(value)) delete front[key];
    else front[key] = value;
    changed.push(label);
    aboutChanged = true;
  }

  // The form comes filled in with the current article or a starting template ("Eris is …"),
  // so it only counts as written if it's different from those
  const article = articleText(fields['Article']);
  const written = article !== '' && article !== current.body.trim() && !/^.* is …\s*$/.test(article.split('\n')[0]);
  if (written) {
    changed.push('Article');
    aboutChanged = true;
  }
  const body = written ? article : current.body.trim();

  if (changed.length === 0 && errors.length === 0) errors.push('Nothing would change. Edit one of the fields, then save the issue.');
  if (aboutChanged && !written) {
    if (!body) errors.push('This brand has no About page yet, and the facts are shown there. Write one in **Article** too.');
    else if (current.front.draft) errors.push('This About page is still a template. Write it in **Article** to publish it.');
  }

  const confirmed = (fields['Confirm'] ?? '').match(/- \[x\]/gi)?.length ?? 0;
  if (confirmed < 2) errors.push('Tick both boxes under **Confirm**.');

  // Credit the editor, date it, and publish a draft
  let text = null;
  if (aboutChanged && body) {
    const contributors = Array.isArray(front.contributors) ? front.contributors.map(String) : [];
    if (!contributors.map((h) => h.toLowerCase()).includes(editor)) contributors.push(editor);
    front.contributors = contributors;
    front.updated = new Date().toISOString().slice(0, 10);
    if (front.draft) notes.push('The page is a draft at the moment. Approving this publishes it.');
    delete front.draft;
    text = `---\n${YAML.stringify(front)}---\n${body}\n`;
    errors.push(...articleErrors(text).map((e) => `${e[0].toUpperCase()}${e.slice(1)}.`));
  }

  return {
    isArticle: true,
    isNew,
    errors,
    notes,
    brand,
    brandName,
    infoPatch,
    text, // the new about.md, or null when only brand.yml changes
    body,
    front,
    changes: changed.join(', '),
    artist: editor,
  };
}
