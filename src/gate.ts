import { parseSync } from 'vite';
import { readRequirements, type Requirement, standing } from './requirements.ts';
import type { Rules } from './rules.ts';

/**
 * Says whether a change may rest on tests alone. It reads the change itself, not what the change says about itself, and
 * lets through only what it recognises: styles, and the words between tags on the listed screens. Everything else,
 * including any file nobody thought of, needs a person.
 */
export interface File { path: string; before?: string; after?: string }
export interface Verdict { verdict: 'tests alone' | 'needs a person'; reasons: string[]; requirement?: string }

/** Words a person reads that are not between tags. */
const SPOKEN = new Set(['title', 'label', 'aria-label', 'placeholder', 'intro', 'hint', 'alt']);

interface Node { type: string; [key: string]: unknown }
const isNode = (v: unknown): v is Node => typeof v === 'object' && v !== null && typeof (v as Node).type === 'string';
/** The code with its readable words taken out, and those words in order. */
function apart(path: string, code: string): { rest: string; words: string[] } | undefined {
  const parsed = parseSync(path, code);
  if (parsed.errors.length) return undefined;
  const words: string[] = [];
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!isNode(v)) return typeof v === 'bigint' || v instanceof RegExp ? String(v) : typeof v === 'object' && v !== null ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v;
    if (v.type === 'JSXText') { const t = String(v.value).replace(/\s+/g, ' '); if (t.trim()) { words.push(t.trim()); return 'words'; } return t === '' || /\n/.test(String(v.value)) ? 'gap' : 'space'; }
    if (v.type === 'JSXAttribute' && isNode(v.name) && isNode(v.value) && v.value.type === 'Literal' && SPOKEN.has(String(v.name.name))) { words.push(String(v.value.value)); return `said:${String(v.name.name)}`; }
    return Object.fromEntries(Object.entries(v).filter(([k]) => k !== 'start' && k !== 'end').map(([k, x]) => [k, walk(x)]));
  };
  return { rest: JSON.stringify(walk(parsed.program)), words };
}

/** Styles can hide a warning or fetch something, so those need a person too. */
const HIDES = /display\s*:\s*none|visibility\s*:|opacity\s*:|content\s*:|clip(?:-path)?\s*:|(?:font-size|height|width|max-height|max-width|scale|line-height)\s*:\s*0(?![.\d])|text-indent\s*:|z-index\s*:|position\s*:\s*(?:absolute|fixed)|transform\s*:|color\s*:\s*transparent|filter\s*:|url\s*\(|@import|expression\s*\(|\\/i;
const lines = (s = '') => s.split('\n').map((l) => l.trim()).filter(Boolean);
/** Lines that are in one and not in the other, counting repeats. */
function only(a: string[], b: string[]): string[] { const left = [...b]; return a.filter((l) => { const i = left.indexOf(l); if (i < 0) return true; left.splice(i, 1); return false; }); }

function look(rules: Rules, f: File, named: string | undefined): string | undefined {
  const { path, before, after } = f, { screens, styles, tests, guardedStyles } = rules.files, [LIST, CHANGES] = listsOf(rules);
  if (path === CHANGES) return undefined; // Written from the list, and a test compares the two.
  if (path === LIST) return listOnly(before, after, named) ? undefined : `${path}: changes more than the state of ${named ?? 'the requirement'}`;
  if (after === undefined) return `${path}: deleted`;
  if (styles.test(path)) {
    const changed = [...only(lines(after), lines(before)), ...only(lines(before), lines(after))];
    if (changed.some((l) => HIDES.test(l))) return `${path}: a style that can hide, cover or fetch something`;
    return changed.some((l) => guardedStyles.test(l)) || selectorsTouched(before, after).some((s) => guardedStyles.test(s)) ? `${path}: changes how warnings, sources or consent look` : undefined;
  }
  if (tests.test(path)) {
    if (only(lines(before), lines(after)).length) return `${path}: takes away or rewrites part of an existing test`;
    return /\.(?:skip|only|todo|fails|fixme)\b|\b(?:vi|jest)\.mock\b/.test(only(lines(after), lines(before)).join('\n')) ? `${path}: skips or fakes part of a test` : undefined;
  }
  if (!screens.test(path) || before === undefined) return `${path}: not on the list of what may change without a person`;
  const was = apart(path, before), now = apart(path, after);
  if (!was || !now) return `${path}: cannot be read as code`;
  if (was.rest !== now.rest) return `${path}: changes what the screen does, not only its words`;
  // A sentence can be split over several pieces, so what stands beside a changed piece is looked at as well.
  for (let i = 0; i < now.words.length; i++) if (now.words[i] !== was.words[i]) {
    const area = rules.guarded([was, now].flatMap((x) => x.words.slice(Math.max(0, i - 1), i + 2)).join(' '));
    if (area) return `${path}: the words are about ${rules.areas[area]?.label.toLowerCase() ?? area}`;
  }
  return undefined;
}
/** Selectors of the rules in which a line changed. */
function selectorsTouched(before = '', after = ''): string[] {
  const rules = (css: string) => new Map([...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m, i) => [`${m[1]!.trim()}#${i}`, m[2]!.trim()] as const));
  const bodies = (css: string) => [...rules(css)].map(([s, b]) => `${s.replace(/#\d+$/, '')}{${b}`);
  const a = bodies(before), b = bodies(after);
  return [...only(b, a), ...only(a, b)].map((r) => r.slice(0, r.indexOf('{')));
}
/** Within the list, the change may only say that its own requirement is finished and which tests show it. */
function listOnly(before: string | undefined, after: string | undefined, named: string | undefined): boolean {
  if (!before || !after || !named) return false;
  const strip = (text: string) => JSON.stringify(readRequirements(text).map((r) => (r.id === named ? { ...r, status: r.status === 'shipped' ? 'open' : r.status === 'new' || r.status === 'approved' ? 'open' : r.status, tests: 0, shipped: 0 } : r)));
  try { return strip(before) === strip(after); } catch { return false; }
}

/** The list of requirements, and what the app may show of it. */
export const listsOf = (rules: Rules) => [`${rules.folder}/requirements.json`, `${rules.folder}/changes.json`] as const;

/** `files` is everything the change touches; `message` holds its commit messages. Approval is read from `main`, never from the change. */
export function gate(rules: Rules, files: File[], message: string): Verdict {
  const named = [...new Set([...message.matchAll(/^Requirement: (REQ-\d+)\s*$/gm)].map((m) => m[1]!))], id = named.length === 1 ? named[0]! : undefined, reasons: string[] = [], [LIST] = listsOf(rules);
  if (!files.length) reasons.push('Nothing has changed');
  if (!id) reasons.push(named.length ? 'It names more than one requirement' : 'It does not say which requirement it is for');
  const list = files.find((f) => f.path === LIST), parse = (t: string | undefined): Requirement[] => { try { return t ? readRequirements(t) : []; } catch { return []; } };
  const onMain = parse(list?.before).find((r) => r.id === id), now = parse(list?.after).find((r) => r.id === id);
  if (id && !onMain) reasons.push(`${id} is not on main yet, or the change does not record that it is finished`);
  if (onMain) {
    const s = standing(rules, onMain);
    if (s.may === 'ask' || s.may === 'no') reasons.push(`${id}: ${s.why}`);
    if (!rules.areas[onMain.area]?.testsAlone) reasons.push(`${id} is about ${rules.areas[onMain.area]?.label.toLowerCase() ?? onMain.area}, so a person reads the change itself`);
    const tests = now?.tests ?? [];
    if (!tests.length || !tests.every((t) => rules.files.tests.test(t) && files.some((f) => f.path === t && f.after))) reasons.push('It adds no test that shows the requirement is met');
    if (now?.shipped && rules.guarded(now.shipped.says)) reasons.push('What people will be told about it has to be read by a person');
  }
  for (const f of files) { const why = look(rules, f, id); if (why) reasons.push(why); }
  return { verdict: reasons.length ? 'needs a person' : 'tests alone', reasons: [...new Set(reasons)], ...(id ? { requirement: id } : {}) };
}
