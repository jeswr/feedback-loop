import type { Note } from '../src/note.ts';
import type { Rules } from '../src/rules.ts';

/** An invented project, a library's website, to show that this package needs to know nothing about any other. */
export const RULES: Rules = {
  project: 'library', folder: 'feedback',
  kinds: { problem: 'Problem', idea: 'Idea', unsafe: 'Unsafe' }, notice: { version: 2, text: 'Only this text is shared.' },
  sensitive: (text, mine = []) => [...text.matchAll(/card \d+/g)].map((m) => m[0]).concat([...mine].filter((w) => text.includes(w))), removed: '[removed]',
  areas: { wording: { label: 'Wording', testsAlone: true }, feature: { label: 'Features' }, fines: { label: 'Fines' } },
  guarded: (t) => (/\bfines?\b/i.test(t) ? 'fines' : undefined), personReads: ['unsafe'], enough: { people: 3, simulated: 2 },
  files: { screens: /^src\/pages\/[\w-]+\.tsx$/, styles: /^src\/[\w/-]+\.css$/, tests: /^test\/[\w.-]+\.test\.tsx?$/, guardedStyles: /notice/ },
  checks: [['node', '--version']],
};
let n = 0;
export const person = (from: string, summary = 'The search button is hard to find on a phone', more: Partial<Note> = {}): Note => ({ format: 'feedback/1', id: `note-${++n}`, project: 'library', at: '2031-01-02', origin: 'app', from, screen: 'search', kind: 'problem', summary, sensitive: 'none found', notice: 2, takeBack: 'a'.repeat(64), ...more });
export const simulated = (from: string, summary = 'I could not see where to search'): Note => ({ format: 'feedback/1', id: `sim-${++n}`, at: '2031-01-02T10:00:00Z', origin: 'simulated', from, screen: 'search', kind: 'problem', summary, sensitive: 'none found', sim: { run: 'r1', model: 'a-model' } });
