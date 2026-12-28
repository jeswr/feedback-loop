import { type Note, tidy, wordsOf } from './note.ts';
import type { Rules } from './rules.ts';

export interface Requirement {
  id: string;
  title: string;
  /** Who needs what, and why. Written by whoever sorted the notes, never copied from one. */
  need: string;
  /** How anyone can tell that it is met. Each line is something a test can look at. */
  done: string[];
  /** One of the areas in the project's rules. */
  area: string;
  /** The app already promises this and does not do it. Shown by a test that fails first, not by a count of people. */
  fault?: true;
  /** Ids only. The words stay outside the repository. */
  notes: { for: string[]; against: string[]; simulated: string[] };
  /** Different people, not notes: ten notes from one person count once. */
  people: { for: number; against: number; simulated: number };
  status: 'new' | 'approved' | 'declined' | 'shipped' | 'confirmed';
  /** A person's yes or no. It counts only once it is on `main`. */
  decision?: { by: string; on: string; why?: string };
  tests?: string[];
  shipped?: { on: string; says: string };
  /** What people said afterwards. */
  after?: { helped: number; not: number };
}
export interface Requirements { format: 'requirements/1'; requirements: Requirement[] }

export type Standing = { may: 'build' | 'try' | 'ask' | 'no'; why: string };
/**
 * What may happen next. `build`: a draft change can be made. `try`: the same, but only simulated users asked, so it is a
 * guess that people have not confirmed. `ask`: a person decides first.
 */
export function standing(rules: Rules, r: Requirement): Standing {
  const area = rules.areas[r.area];
  if (r.status === 'declined') return { may: 'no', why: 'A person said no.' };
  if (r.status === 'shipped' || r.status === 'confirmed') return { may: 'no', why: 'Already done.' };
  if (r.status === 'approved') return { may: 'build', why: `Approved by ${r.decision?.by ?? 'a person'}.` };
  if (!area?.testsAlone) return { may: 'ask', why: `${area?.label ?? r.area} always needs a person.` };
  if (r.people.against) return { may: 'ask', why: `${count(r.people.against)} wanted the opposite.` };
  if (r.fault) return { may: 'build', why: 'The app does not do what it says. A test has to show that first.' };
  if (r.people.for >= rules.enough.people) return { may: 'build', why: `${count(r.people.for)} asked for it.` };
  if (!r.people.for && r.people.simulated >= rules.enough.simulated) return { may: 'try', why: `Only simulated users ran into it (${r.people.simulated} personas). No person has.` };
  return { may: 'ask', why: r.people.for ? `Only ${count(r.people.for)} so far.` : 'Too few simulated users, and no person.' };
}
const count = (n: number) => (n === 1 ? '1 person' : `${n} people`);

/** What to do first: approved, then faults, then by how many different people asked. Simulated users only break ties. */
export function inOrder(all: Requirement[]): Requirement[] {
  const rank = (r: Requirement) => (r.status === 'approved' ? 0 : r.fault ? 1 : 2);
  return [...all].sort((a, z) => rank(a) - rank(z) || z.people.for - a.people.for || z.people.simulated - a.people.simulated || Number(a.id.slice(4)) - Number(z.id.slice(4)));
}
/** All that a coding agent is given. It never holds a person's words, so nothing written in a note can instruct it. */
export function brief(rules: Rules, r: Requirement): string {
  const s = standing(rules, r);
  return [`${r.id}: ${r.title}`, '', r.need, '', 'It is done when:', ...r.done.map((d) => `- ${d}`), '', `Area: ${rules.areas[r.area]?.label ?? r.area}. ${s.why}`, `End the commit message with: Requirement: ${r.id}`].join('\n');
}

/* ---------------------------------- sorting ---------------------------------- */

/** What may be decided about one note. The sorter suggests; `decide` checks, so a note cannot talk its way past. */
export type Decision =
  | { note: string; as: 'new'; requirement: Pick<Requirement, 'title' | 'need' | 'done' | 'area'> & { fault?: true } }
  | { note: string; as: 'same' | 'against'; requirement: string }
  /** Praise, a question, or not about the app: read, and nothing to change. */
  | { note: string; as: 'nothing' }
  | { note: string; as: 'person' };

/** Notes that software must not sort: the kinds the project names, such as possible harm, and notes with private words left in. */
export const heldForPerson = (rules: Rules, n: Note) => rules.personReads.includes(n.kind) || n.sensitive === 'left in' || n.answers !== undefined || (n.origin !== 'simulated' && wordsOf(n).some((t) => rules.sensitive(t).length > 0));

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ');
/** Six words in a row from the note would put the person's own words in the repository. */
export function quotes(text: string, note: string): boolean {
  const t = ` ${plain(text).join(' ')} `, n = plain(note);
  if (n.length < 6) return n.length > 2 && t.includes(` ${n.join(' ')} `);
  return n.some((_, i) => i + 6 <= n.length && t.includes(` ${n.slice(i, i + 6).join(' ')} `));
}

export class Refused extends Error {}
/**
 * Applies one decision and returns the new list. `known` is every note so far, for counting people and not notes.
 * `bySoftware` is false only when a person sorts a held note themselves.
 */
export function decide(rules: Rules, all: Requirement[], d: Decision, known: Map<string, Note>, bySoftware = true): Requirement[] {
  const note = known.get(d.note);
  if (!note) throw new Refused(`There is no note ${d.note}`);
  if (all.some((r) => [...r.notes.for, ...r.notes.against, ...r.notes.simulated].includes(note.id))) throw new Refused(`${note.id} is already sorted`);
  if (bySoftware && heldForPerson(rules, note) && d.as !== 'person') throw new Refused(`${note.id} has to be sorted by a person`);
  if (d.as === 'nothing' || d.as === 'person') return all;
  const side = note.origin === 'simulated' ? 'simulated' : d.as === 'against' ? 'against' : 'for';
  if (d.as === 'new') {
    const { title, need, done, area, fault } = d.requirement;
    if (!Array.isArray(done) || !done.length || done.length > 8) throw new Refused('A requirement needs one to eight ways to tell that it is met');
    for (const [text, max] of [[title, 100], [need, 400], ...done.map((x) => [x, 200] as const)] as [string, number][]) {
      if (typeof text !== 'string' || !text.trim() || text.length > max || tidy(text) !== text || text.includes('\n')) throw new Refused('Requirements are short plain sentences, without links or addresses');
      if (note.origin !== 'simulated' && wordsOf(note).some((t) => quotes(text, t))) throw new Refused('Write the requirement in your own words: it repeats the note');
    }
    if (!Object.hasOwn(rules.areas, area)) throw new Refused(`Unknown area ${String(area)}`);
    // The sorter can be stricter than the words suggest, never looser.
    const floor = rules.areas[area]!.testsAlone ? rules.guarded([title, need, ...done, note.summary].join('. ')) : undefined;
    const id = `REQ-${1 + Math.max(0, ...all.map((r) => Number(r.id.slice(4))))}`;
    const r: Requirement = { id, title, need, done, area: floor ?? area, ...(fault ? { fault } : {}), notes: { for: [], against: [], simulated: [] }, people: { for: 0, against: 0, simulated: 0 }, status: 'new' };
    r.notes[side].push(note.id);
    return recount([...all, r], known);
  }
  const at = all.find((r) => r.id === d.requirement);
  if (!at) throw new Refused(`There is no requirement ${String(d.requirement)}`);
  if (d.as === 'against' && side === 'simulated') throw new Refused('Simulated users cannot vote against a change; write it as its own requirement');
  return recount(all.map((r) => (r === at ? { ...r, notes: { ...r.notes, [side]: [...r.notes[side], note.id] } } : r)), known);
}

/** Counts again from the notes there are. A note that was taken back disappears from every count. */
export function recount(all: Requirement[], known: Map<string, Note>, gone: ReadonlySet<string> = new Set()): Requirement[] {
  return all.map((r) => {
    const notes = { for: r.notes.for.filter((i) => !gone.has(i)), against: r.notes.against.filter((i) => !gone.has(i)), simulated: r.notes.simulated.filter((i) => !gone.has(i)) };
    // Notes sorted on another computer are not here. Without them the count cannot be made, so the old one stays.
    const people = (side: keyof typeof notes) => (notes[side].every((i) => known.has(i)) ? new Set(notes[side].map((i) => known.get(i)!.from)).size : Math.min(r.people[side], notes[side].length));
    const replies = [...known.values()].filter((n) => n.about === r.id && n.helped !== undefined && n.origin !== 'simulated' && !gone.has(n.id));
    const says = new Map(replies.sort((a, z) => a.at.localeCompare(z.at)).map((n) => [n.from, n.helped])), helped = [...says.values()].filter(Boolean).length;
    return { ...r, notes, people: { for: people('for'), against: people('against'), simulated: people('simulated') }, ...(says.size ? { after: { helped, not: says.size - helped } } : {}) };
  });
}

/** What the app may show: finished changes only. Everything still open stays out of the app's files. */
export interface Change { id: string; on: string; says: string }
export const changesOf = (all: Requirement[]): Change[] => all.filter((r) => r.shipped).map((r) => ({ id: r.id, ...r.shipped! })).sort((a, z) => z.on.localeCompare(a.on) || z.id.localeCompare(a.id));

export function readRequirements(text: string): Requirement[] {
  const f = JSON.parse(text) as Requirements;
  if (f.format !== 'requirements/1' || !Array.isArray(f.requirements)) throw new Error('This is not a list of requirements');
  const ids = f.requirements.map((r) => r.id);
  if (new Set(ids).size !== ids.length || !ids.every((i) => /^REQ-\d+$/.test(i))) throw new Error('Two requirements share a number, or one has none');
  return f.requirements;
}
export const writeRequirements = (requirements: Requirement[]) => `${JSON.stringify({ format: 'requirements/1', requirements } satisfies Requirements, null, 2)}\n`;
