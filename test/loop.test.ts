import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { makeNote, takeBackFile } from '../src/note.ts';
import { RULES } from './rules.ts';

/** The whole way round, with the real commands, in a repository made for the test. */
const top = mkdtempSync(join(tmpdir(), 'feedback-')), repo = join(top, 'repo'), box = join(top, 'box'), src = join(import.meta.dirname, '../src');
const TSX = join(import.meta.dirname, '../node_modules/.bin/tsx');
const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, encoding: 'utf8' });
const run = (...a: string[]) => { const r = spawnSync(TSX, [join(src, 'cli.ts'), ...a], { cwd: repo, encoding: 'utf8', env: { ...process.env, FEEDBACK_FOLDER: box } }); return { out: r.stdout + r.stderr, code: r.status }; };
const put = (name: string, v: unknown, at = repo) => { writeFileSync(join(at, name), typeof v === 'string' ? v : JSON.stringify(v)); return join(at, name); };
const commit = (m: string) => { git('add', '-A'); git('commit', '-qm', m); };

beforeAll(() => {
  for (const d of ['feedback', 'src/pages', 'test']) mkdirSync(join(repo, d), { recursive: true });
  put('feedback.config.ts', `export { RULES as default } from ${JSON.stringify(join(import.meta.dirname, 'rules.ts'))};`);
  put('feedback/requirements.json', { format: 'requirements/1', requirements: [] }); put('feedback/changes.json', []);
  put('src/pages/search.tsx', 'export const P = () => <h1>Catalogue interrogation</h1>;'); put('test/search.test.ts', "it('a', () => {});\n");
  git('init', '-qb', 'main'); commit('start');
}, 30_000);
afterAll(() => rmSync(top, { recursive: true, force: true }));

it('goes from what people said to a checked change, and back out again', async () => {
  const say = 'What on earth does interrogation mean when I only want a book';
  const made = await Promise.all(['a', 'b', 'c'].map((from) => makeNote(RULES, { origin: 'app', from, screen: 'search', kind: 'problem', summary: say })));
  const harm = await makeNote(RULES, { origin: 'app', from: 'd', screen: 'search', kind: 'unsafe', summary: 'The shelf fell over' });
  expect(run('add', put('notes.json', [...made, harm].map((m) => m.note), top), put('bad.json', { ...harm.note, id: 'note-bad', summary: 'see https://x.example' }, top))).toMatchObject({ code: 1, out: expect.stringMatching(/taken in, held for a person[^]*note-bad: Not taken in/) });
  const queue = run('queue'); expect(JSON.parse(queue.out)).toMatchObject({ held: 1, notes: [{ simulated: false }, {}, {}] }); expect(queue.out).not.toContain('shelf');
  const ids = made.map((m) => m.note.id), requirement = { title: 'The search page has a plain title', need: 'Visitors need to see that this page finds books.', done: ['The heading says what the page does'], area: 'wording' };
  expect(run('decide', put('d.json', [{ note: ids[0], as: 'new', requirement }, ...ids.slice(1).map((note) => ({ note, as: 'same', requirement: 'REQ-1' })), { note: harm.note.id, as: 'nothing' }], top))).toMatchObject({ code: 1, out: expect.stringMatching(/3 people asked for it[^]*sorted by a person/) });
  const kept = readFileSync(join(repo, 'feedback/requirements.json'), 'utf8'); expect(kept).not.toMatch(/interrogation|on earth/); expect(kept).not.toContain('"from"');
  commit('sort'); expect(run('next').out).toContain('REQ-1');

  git('checkout', '-qb', 'change'); put('src/pages/search.tsx', 'export const P = () => <h1>Find a book</h1>;'); put('test/search.test.ts', "it('a', () => {});\nit('b', () => {});\n");
  run('ship', 'REQ-1', 'The search page has a clearer title.', 'test/search.test.ts'); commit('Clearer title\n\nRequirement: REQ-1');
  expect(run('check', 'main', '--run')).toMatchObject({ code: 0, out: expect.stringContaining('REQ-1: may rest on tests alone.') });
  expect(JSON.parse(readFileSync(join(repo, 'feedback/changes.json'), 'utf8'))).toMatchObject([{ id: 'REQ-1' }]);

  // A change that loosens the rules is not judged by the looser rules.
  put('feedback.config.ts', `${readFileSync(join(repo, 'feedback.config.ts'), 'utf8')}\n`); commit('Loosen'); expect(run('check', 'main')).toMatchObject({ code: 3, out: expect.stringContaining('changes the rules') });

  const m = made[2]!; expect(run('add', put('back.json', takeBackFile(m.note.id, 'wrong'), top)).out).toContain('does not match');
  expect(run('add', put('back.json', takeBackFile(m.note.id, m.key), top)).out).toContain('taken back and deleted');
  expect(readdirSync(join(box, 'notes'))).not.toContain(`${m.note.id}.json`); expect(readFileSync(join(repo, 'feedback/requirements.json'), 'utf8')).not.toContain(m.note.id);
  expect(run('add', put('again.json', m.note, top)).out).toContain('not taken in again');
}, 60_000);
it('refuses to keep notes inside the repository', () => { const r = spawnSync(TSX, [join(src, 'cli.ts'), 'queue'], { cwd: repo, encoding: 'utf8', env: { ...process.env, FEEDBACK_FOLDER: join(repo, 'notes') } }); expect(r.status).toBe(1); expect(r.stderr).toContain('outside the repository'); }, 20_000);
