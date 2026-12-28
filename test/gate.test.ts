import { describe, expect, it } from 'vitest';
import { type File, gate } from '../src/gate.ts';
import { type Requirement, writeRequirements } from '../src/requirements.ts';
import { RULES } from './rules.ts';

const page = (words = 'Search the shelves', more = '') => `export const Page = ({ n }: { n: number }) => <main title="Search"><h1>${words}</h1>${more}<button onClick={() => go(n)}>Go</button><p>Fines are due in a week.</p></main>;`;
const req: Requirement = { id: 'REQ-1', title: 't', need: 'n', done: ['d'], area: 'wording', fault: true, notes: { for: ['note-1'], against: [], simulated: [] }, people: { for: 1, against: 0, simulated: 0 }, status: 'new' };
const T = 'test/search.test.ts', LIST = 'feedback/requirements.json', done = { ...req, status: 'shipped' as const, tests: [T], shipped: { on: '2031-01-03', says: 'Search is easier to find.' } };
const list = (before: Requirement = req, after: Requirement = done): File => ({ path: LIST, before: writeRequirements([before]), after: writeRequirements([after]) });
const added: File = { path: T, before: "it('a', () => {});", after: "it('a', () => {});\nit('b', () => {});" };
const words = (after = page('Find a book')): File => ({ path: 'src/pages/search.tsx', before: page(), after });
const run = (files: File[], message = 'Clearer title\n\nRequirement: REQ-1\n') => gate(RULES, files, message);
const good = [words(), added, list()];

describe('what may rest on tests alone', () => {
  it('is new words between tags, with a test, for a requirement that is on main', () => { expect(run(good)).toEqual({ verdict: 'tests alone', reasons: [], requirement: 'REQ-1' }); });
  it('is a plain change of style', () => { expect(run([{ path: 'src/a.css', before: '.box { margin: 1px; }', after: '.box { margin: 2px; }' }, added, list()]).verdict).toBe('tests alone'); });
});
describe('what needs a person', () => {
  const with_ = (f: File) => [f, added, list()], css = (after: string, before = '.box { margin: 1px; }\n.notice {\n  color: red;\n}'): File[] => with_({ path: 'src/a.css', before, after });
  const cases: [string, File[], string?][] = [
    ['no requirement named', good, 'Clearer title'], ['two requirements', good, 'Requirement: REQ-1\nRequirement: REQ-2'], ['a requirement not on main', [words(), added, { path: LIST, after: writeRequirements([done]) }]],
    ['no test', [words(), list(req, { ...done, tests: [] })]], ['a test that is not part of the change', [words(), list()]],
    ['a test line taken away', [words(), { ...added, after: "it('b', () => {});" }, list()]], ['a skipped test', [words(), { ...added, after: `${added.before}\nit.skip('b', () => {});` }, list()]],
    ['a changed handler', with_(words(page('Find a book').replace('go(n)', 'go(n + 1)')))], ['an added element', with_(words(page('Find a book', '<b>new</b>')))], ['a removed element', with_(words(page('Find a book').replace(/<p>.*<\/p>/, '')))],
    ['words on a guarded subject', with_(words(page('Pay your fine')))], ['a guarded sentence reworded', with_(words(page().replace('Fines are due in a week.', 'Pay whenever you like.')))], ['words beside a guarded sentence', with_(words(page().replace('>Go<', '>Never<')))],
    ['code that cannot be read', with_(words('export const = <'))], ['a new screen', with_({ path: 'src/pages/new.tsx', after: page() })], ['any other file', with_({ path: 'src/server.ts', before: '1', after: '2' })], ['a path that only starts the same', with_({ path: 'src/pages/../server.tsx', before: page(), after: page('x') })],
    ['a deleted file', with_({ path: 'src/a.css', before: 'a{}' })], ['a style that hides', css('.box { display: none; }\n.notice {\n  color: red;\n}')], ['a style that fetches', css('.box { background: url(//x.example); }\n.notice {\n  color: red;\n}')], ['the look of a notice', css('.box { margin: 1px; }\n.notice {\n  color: white;\n}')],
    ['a requirement approved within the change', [words(), added, list({ ...req, area: 'feature' }, { ...done, area: 'feature', decision: { by: 'me', on: 'today' } })]], ['a changed area', [words(), added, list({ ...req, area: 'feature' }, done)]], ['a changed count', [words(), added, list({ ...req, fault: undefined }, { ...done, people: { for: 9, against: 0, simulated: 0 } })]],
    ['news that a person should read', [words(), added, list(req, { ...done, shipped: { on: '2031-01-03', says: 'No more fines.' } })]], ['nothing at all', []],
  ];
  it.each(cases)('%s', (_, files, message) => { const v = run(files, message); expect(v.verdict).toBe('needs a person'); expect(v.reasons.length).toBeGreaterThan(0); });
  it('says no to a requirement that too few people asked for, and to a guarded one even when it is approved', () => {
    const few = { ...req, fault: undefined }; expect(run([words(), added, list(few, { ...done, fault: undefined })]).reasons.join()).toContain('Only 1 person');
    const ok = { ...req, area: 'fines', status: 'approved' as const }; expect(run([words(), added, list(ok, { ...ok, ...done, area: 'fines' })]).reasons).toEqual(['REQ-1 is about fines, so a person reads the change itself']);
  });
});
