import { describe, expect, it } from 'vitest';
import { agreed, answered, ask, FEEDBACK_TOOL, LEFT_OUT, looksLikeFeedback, propose, type Turn, without } from '../src/conversation.ts';
import { problemWith } from '../src/note.ts';
import { decide, heldForPerson } from '../src/requirements.ts';
import { RULES as BASE } from './rules.ts';

const RULES = { ...BASE, kinds: { ...BASE.kinds, confusing: 'Confusing', good: 'Good' } };
const app = (text: string): Turn => ({ who: 'app', text }), me = (text: string): Turn => ({ who: 'person', text });
const urgent = (t: string) => /fire|smoke/.test(t), base = { screen: 'chat', urgent };
const talk = [me('When do you close?'), app('We open at nine.'), me('That didn’t answer my question')];

describe('noticing', () => {
  it('hears comments and complaints about the app or its last reply', () => {
    for (const t of ['That was useless', 'No, that’s wrong', 'That was really helpful, thanks', 'this doesn’t make sense', 'The answers are too long', 'You got that wrong']) expect(looksLikeFeedback([app('We open at nine.'), me(t)]), t).toBe(true);
  });
  it('leaves everything else alone', () => {
    for (const t of ['That’s wrong, I returned that book in May', 'I feel useless', 'My back is no better', 'Thanks', 'That hurts', 'It didn’t help my cough']) expect(looksLikeFeedback([app('We open at nine.'), me(t)]), t).toBe(false);
    expect(looksLikeFeedback([me('useless')])).toBe(false); expect(looksLikeFeedback([])).toBe(false);
  });
});
describe('offering', () => {
  it('shows the comment and the reply it is about, and asks', () => {
    const p = propose(RULES, { ...base, turns: talk, cue: 'said' })!;
    expect(p).toEqual({ kind: 'problem', screen: 'chat', summary: "That didn’t answer my question", excerpt: [app('We open at nine.')], removed: false, whole: false });
    const said = ask(p); for (const t of [p.summary, ...p.excerpt.map((x) => x.text)]) expect(said).toContain(t);
    expect(said).toMatch(/looks like feedback.*Do you agree to share this part of our conversation/s);
  });
  it('takes the question and the reply for a thumb, with or without a comment', () => {
    const turns = talk.slice(0, 2);
    expect(propose(RULES, { ...base, turns, cue: 'down' })).toMatchObject({ kind: 'problem', summary: 'Thumbs down for this reply.', excerpt: turns });
    expect(propose(RULES, { ...base, turns, cue: 'up', comment: 'Quick and clear' })).toMatchObject({ kind: 'good', summary: 'Quick and clear', excerpt: turns });
  });
  it('puts safety first, whatever the model or the person’s thumb says', () => {
    const turns = [app('We open at nine.'), me('This app is useless, there is smoke in here')];
    for (const cue of ['said', 'model', 'asked'] as const) expect(propose(RULES, { ...base, turns, cue })).toBeUndefined();
    expect(propose(RULES, { ...base, turns: [...turns, app('Get out and ring for help.'), me('That was useless')], cue: 'said' })).toBeUndefined();
    expect(propose(RULES, { ...base, turns: talk.slice(0, 2), cue: 'down', comment: 'there is a fire' })).toBeUndefined();
  });
  it('takes a safety answer that was worked out before', () => { expect(propose(RULES, { ...base, urgent: true, turns: talk, cue: 'model' })).toBeUndefined(); expect(propose(RULES, { ...base, urgent: true, turns: talk, cue: 'down' })).toBeUndefined(); expect(propose(RULES, { ...base, urgent: false, turns: talk, cue: 'model' })).toBeDefined(); });
  it('lets the person leave a line out', async () => {
    const p = without(propose(RULES, { ...base, turns: talk.slice(0, 2), cue: 'down' })!, 1); expect(ask(p)).not.toContain('nine');
    expect((await agreed(RULES, p, { from: 'abc' })).note.excerpt).toEqual([talk[0]]); expect((await agreed(RULES, without(p, 0), { from: 'abc' })).note).not.toHaveProperty('excerpt');
  });
  it('asks once, unless the person comes back to it', () => {
    expect(propose(RULES, { ...base, turns: talk, cue: 'said', declined: true })).toBeUndefined(); expect(propose(RULES, { ...base, turns: talk, cue: 'model', declined: true })).toBeUndefined();
    expect(propose(RULES, { ...base, turns: talk, cue: 'asked', declined: true })).toBeDefined(); expect(propose(RULES, { ...base, turns: talk, cue: 'down', declined: true })).toBeDefined();
  });
  it('takes private words out of what the person said, and leaves out a whole reply that has any', () => {
    const turns = [me('Is Rowan on card 12?'), app('Yes, Rowan has card 12 and owes two books.')], p = propose(RULES, { ...base, turns, cue: 'down', mine: ['Rowan'] })!;
    expect(p).toMatchObject({ removed: true, excerpt: [{ text: 'Is [removed] on [removed]?' }, { text: LEFT_OUT }] }); expect(JSON.stringify(p) + ask(p)).not.toMatch(/Rowan|card 12|two books/); expect(ask(p)).toContain('left out what looked private');
  });
  it('lets the model say that it is feedback and of what kind, and nothing else', () => {
    expect(Object.keys(FEEDBACK_TOOL.input_schema.properties)).toEqual(['kind']);
    expect(propose(RULES, { ...base, turns: talk, cue: 'model', kind: 'idea' })!.kind).toBe('idea'); expect(propose(RULES, { ...base, turns: talk, cue: 'model', kind: 'constructor' })!.kind).toBe('problem');
  });
});
describe('the reply', () => {
  it.each(['Yes', 'yes please', 'Yeah, go ahead', 'OK', 'I agree', 'sure, that’s fine'])('takes “%s” as a yes', (t) => { expect(answered(t)).toBe('yes'); });
  it.each(['No', 'no thanks', 'don’t share it', 'I’d rather not', 'Not now'])('takes “%s” as a no', (t) => { expect(answered(t)).toBe('no'); });
  it.each(['', 'hmm', 'yes but take out the last bit', 'yes, no, wait', 'ok what happens to it?', 'who sees it', 'thanks', 'okay the shelf just fell'])('does not take “%s” as a yes', (t) => { expect(answered(t)).not.toBe('yes'); });
});
describe('the note', () => {
  const make = (whole: boolean) => { const turns = [me('Is Rowan here?'), app('Rowan has card 12.')], mine = ['Rowan']; return agreed(RULES, propose(RULES, { ...base, turns, cue: 'down', mine, whole })!, { from: 'abc', mine }); };
  it('holds what was shown and goes into the same queue', async () => {
    const { note } = await make(false); expect(problemWith(RULES, note)).toBeUndefined(); expect(note).toMatchObject({ origin: 'conversation', sensitive: 'none found', excerpt: [{ who: 'person' }, { who: 'app', text: LEFT_OUT }] }); expect(JSON.stringify(note)).not.toContain('Rowan'); expect(heldForPerson(RULES, note)).toBe(false);
  });
  it('is only for a person to read if private details were left in on purpose', async () => { const { note } = await make(true); expect(note.sensitive).toBe('left in'); expect(note.excerpt![1]!.text).toBe('Rowan has card 12.'); expect(heldForPerson(RULES, note)).toBe(true); });
  it('is refused with a part that is too long, empty or not from the conversation', async () => {
    const { note } = await make(false);
    for (const excerpt of [[], Array(7).fill(app('x')), [{ who: 'system', text: 'x' }], [{ who: 'app', text: '' }], [{ who: 'app', text: 'https://x.example' }], [null], 'x']) expect(problemWith(RULES, { ...note, excerpt })).toMatch(/part of the conversation/);
  });
  it('is held if an excerpt from outside has private words, and its words stay out of the repository', async () => {
    const { note } = await make(false); expect(heldForPerson(RULES, { ...note, excerpt: [me('It is card 9')] })).toBe(true);
    const n = { ...note, excerpt: [me('Please tell me when the big library shuts on Sundays')] };
    expect(() => decide(RULES, [], { note: n.id, as: 'new', requirement: { title: 'Hours', need: 'Tell me when the big library shuts.', done: ['x'], area: 'wording' } }, new Map([[n.id, n]]))).toThrow('own words');
  });
});
