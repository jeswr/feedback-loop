import { describe, expect, it } from 'vitest';
import { aboutTheApp, fingerprint, makeNote, type Note, problemWith, takeOut, tidy } from '../src/note.ts';
import { person, RULES, simulated } from './rules.ts';

const base = { origin: 'app', from: 'abc', screen: 'search', kind: 'idea' } as const;
describe('a note', () => {
  it('holds only what was agreed to, the day, and a key kept apart from it', async () => {
    const { note, key } = await makeNote(RULES, { ...base, summary: 'Bigger buttons' }, new Date('2031-01-02T13:14:15Z'));
    expect(Object.keys(note).sort()).toEqual(['at', 'format', 'from', 'id', 'kind', 'notice', 'origin', 'project', 'screen', 'sensitive', 'summary', 'takeBack']);
    expect(note.at).toBe('2031-01-02'); expect(note.takeBack).toBe(await fingerprint(key)); expect(JSON.stringify(note)).not.toContain(key); expect(problemWith(RULES, note)).toBeUndefined();
  });
  it('is not made with private words in it, unless the person says so, and then it is marked', async () => {
    await expect(makeNote(RULES, { ...base, summary: 'It lost card 123' })).rejects.toThrow('private');
    await expect(makeNote(RULES, { ...base, summary: 'Ask Rowan', mine: ['Rowan'] })).rejects.toThrow('private');
    expect((await makeNote(RULES, { ...base, summary: 'It lost card 123', keepSensitive: true })).note.sensitive).toBe('left in');
  });
  it('takes out links, addresses and hidden characters', () => {
    expect(tidy('see https://a.example/x or www.b.example, mail me@c.example\u200B or @me')).toBe('see [link removed] or [link removed] mail [email removed] or [handle removed]');
    expect(tidy('x'.repeat(900))).toHaveLength(500);
  });
  it('takes out whole words only, longest first', () => { expect(takeOut('card 12 and card 1, discard 1', ['card 1', 'card 12'], '[x]')).toBe('[x] and [x], discard 1'); });
});
describe('a file from outside', () => {
  const wrong: [string, Partial<Record<keyof Note, unknown>>][] = [['another project', { project: 'other' }], ['an unknown kind', { kind: 'constructor' }], ['a link', { summary: 'go to https://x.example' }], ['no way to take it back', { takeBack: undefined }], ['an older notice', { notice: 1 }], ['an id that is a path', { id: 'note-../../x' }], ['a simulated note posing as a person', { sim: { run: 'r', model: 'm' } }], ['an id of a simulated note', { id: 'sim-1' }], ['no word on private details', { sensitive: undefined }], ['answers that are not text', { answers: { q1: 3 } }]];
  it.each(wrong)('is refused with %s', (_, part) => { expect(problemWith(RULES, person('a'))).toBeUndefined(); expect(problemWith(RULES, { ...person('a'), ...part })).toBeTypeOf('string'); });
  it('is refused when a simulated note does not say what made it', () => { const { sim, ...n } = simulated('p'); expect(sim && problemWith(RULES, n)).toMatch(/run and model/); expect(problemWith(RULES, [])).toBeTypeOf('string'); expect(problemWith(RULES, null)).toBeTypeOf('string'); });
});
it('tells talk about the app from other talk', () => {
  for (const t of ['This screen is confusing', "The button doesn't work", 'you got that wrong', 'I wish the app would show dates', 'I have some feedback', "That's not what I asked"]) expect(aboutTheApp(t), t).toBe(true);
  for (const t of ['I am confused and dizzy', 'What books do I have?', 'My chart from the library', 'It got worse on Monday', 'I am stuck at home', 'He got it wrong']) expect(aboutTheApp(t), t).toBe(false);
});
