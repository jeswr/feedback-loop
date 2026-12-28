/**
 * A note: the short text someone chose to share about the app. This file runs on the device, has no dependencies and
 * uses no network. The cleaning in `tidy` is adapted from Concord (standards-concord/standards-concord, packages/shared;
 * see LICENSE).
 */
export const NOTE_FORMAT = 'feedback/1', TAKE_BACK_FORMAT = 'feedback-withdraw/1', NOTE_MAX = 500;
export const NOTICE = 'Only the words shown here, the day, the screen, the version of the app and a random code are in the note. The code is the same on all your notes, so that several notes from one person count as one person. It does not say who you are. The people who make the app read the note, and software may sort it first. If you leave private words in, only a person reads it.';

/** The kinds every project has. A project can add its own in its rules. */
export const KINDS = { problem: 'Something went wrong', confusing: 'Something was confusing', idea: 'I have an idea', good: 'Something worked well' } as const;

/** What a project decides about notes. The rest of its rules, which only the repository needs, are in `rules.ts`. */
export interface NoteRules {
  /** A short name for the project, kept with each note. */
  project: string;
  kinds: Record<string, string>;
  /** What people agree to. The version goes up whenever the wording changes, and is kept with each note. */
  notice: { version: number; text: string };
  /** Words to ask about before a note is shared. `mine` is what the person's own data calls things; it never leaves the device. */
  sensitive(text: string, mine?: Iterable<string>): string[];
  /** What takes the place of a word that is taken out. */
  removed: string;
}

export interface Note {
  format: typeof NOTE_FORMAT;
  id: string;
  /** Which project it is about. */
  project?: string;
  /** Only the day, for a real person. */
  at: string;
  /** `simulated` is a stand-in user played by software. It can point at a problem, but never counts as a person. */
  origin: 'app' | 'conversation' | 'simulated';
  /** A random code for each device, or the name of the simulated persona. */
  from: string;
  screen: string;
  kind: string;
  summary: string;
  /** For "did this change help?": the requirement it answers. */
  about?: string;
  /** The part of a conversation that the sender agreed to share with it. */
  excerpt?: { who: 'person' | 'app'; text: string }[];
  /** From a project that asks set questions: question id and answer. Read by a person only. */
  answers?: Record<string, string>;
  helped?: boolean;
  /** `left in`: the sender kept words that the project calls sensitive. Only a person may read such a note. */
  sensitive: 'none found' | 'left in';
  notice?: number;
  /** Fingerprint of the key that lets the sender take the note back. */
  takeBack?: string;
  version?: string;
  sim?: { run: string; model: string; role?: string };
}

/** What will be shared, exactly. Takes out links, email addresses and handles, and evens out look-alike characters. */
export function tidy(raw: string): string {
  return raw
    .normalize('NFKC')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, ' ')
    .replace(/[^\s@]+@[^\s@]+/g, '[email removed]')
    .replace(/\S+\s*[[(]\s*at\s*[\])]\s*\S+/gi, '[email removed]')
    .replace(/@[\p{L}\p{N}_-]+/gu, '[handle removed]')
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S*/gi, '[link removed]')
    .replace(/\b(?:www\.|(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}\/)\S*/gu, '[link removed]')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n')
    .trim().slice(0, NOTE_MAX).trim();
}

/** The longest first, so that "2 mg" is not left behind by "12 mg". */
export function takeOut(text: string, words: string[], removed: string): string {
  let out = text;
  for (const w of [...words].sort((a, z) => z.length - a.length)) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu'), () => removed);
  return out.replaceAll(`${removed} ${removed}`, removed);
}

/** Whether something said in a conversation is about the app, not about anything else. Leans towards no. */
export function aboutTheApp(text: string): boolean {
  const t = text.toLowerCase().replace(/[’']/g, '').replace(/\s+/g, ' ');
  const thing = /\b(app|screen|page|button|menu|chart|graph|website|assistant|bot|this (?:tool|thing|form|question)|your (?:answers?|questions?)|the (?:answers?|text|writing|wording|font))\b/;
  const view = /\b(confus\w*|unclear|doesnt work|not working|isnt working|broken|crash\w*|froze\w*|stuck|too (?:small|long|slow|hard|many|complicated)|hard to (?:read|use|find|follow|understand)|cant (?:find|read|see|work out)|annoying|useless|wrong answer|makes no sense|(?:love|like|hate) (?:the|this|how)|should (?:have|let|show|say)|would be (?:better|nice|good|easier)|wish (?:it|you|the))\b/;
  return (thing.test(t) && view.test(t)) || /\b(you got (?:that|it|this) wrong|(?:thats|that is) not what i (?:asked|said|meant)|you (?:didnt|dont) (?:answer|understand)|i(?:d| would)? (?:want|like) to (?:give|leave) (?:some )?feedback|i have (?:some )?feedback)\b/.test(t);
}

const HEX = [...'0123456789abcdef'];
const random = (bytes: number) => [...crypto.getRandomValues(new Uint8Array(bytes))].map((b) => HEX[b >> 4]! + HEX[b & 15]!).join('');
export const newCode = () => random(12);
export async function fingerprint(key: string): Promise<string> { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))].map((b) => HEX[b >> 4]! + HEX[b & 15]!).join(''); }

/** Everything in a note that someone wrote or was told. */
export const wordsOf = (n: Pick<Note, 'summary'> & { excerpt?: Note['excerpt'] }): string[] => [n.summary, ...(n.excerpt ?? []).map((t) => t.text)];
/** Builds a note from what the person saw and agreed to. The key stays with them, for taking it back. */
export async function makeNote(rules: NoteRules, n: { origin: 'app' | 'conversation'; from: string; screen: string; kind: string; summary: string; about?: string; helped?: boolean; version?: string; excerpt?: NonNullable<Note['excerpt']>; mine?: Iterable<string>; keepSensitive?: boolean }, now = new Date()): Promise<{ note: Note; key: string }> {
  const { mine, keepSensitive, ...rest } = n, known = [...(mine ?? [])], left = wordsOf(n).flatMap((t) => rules.sensitive(t, known));
  if (left.length && !keepSensitive) throw new Error('The note still has words that look private.');
  const key = random(24), note: Note = { format: NOTE_FORMAT, id: `note-${random(8)}`, project: rules.project, at: now.toISOString().slice(0, 10), ...rest, sensitive: left.length ? 'left in' : 'none found', notice: rules.notice.version, takeBack: await fingerprint(key) };
  const wrong = problemWith(rules, note);
  if (wrong) throw new Error(wrong);
  return { note, key };
}
export const takeBackFile = (id: string, key: string) => ({ format: TAKE_BACK_FORMAT, id, key });

const short = (v: unknown, max = 80): v is string => typeof v === 'string' && v.length > 0 && v.length <= max && /^[\w./:@ -]+$/.test(v);
/** Notes arrive as files from outside, so nothing about them is taken on trust. Says what is wrong, or nothing. */
export function problemWith(rules: Pick<NoteRules, 'kinds' | 'notice' | 'project'>, v: unknown): string | undefined {
  if (typeof v !== 'object' || v === null) return 'This is not a feedback note.';
  const n = v as Partial<Record<keyof Note, unknown>>;
  if (n.format !== NOTE_FORMAT) return 'This is not a feedback note.';
  if (n.project !== undefined && n.project !== rules.project) return 'The note is about another project.';
  if (typeof n.id !== 'string' || !/^(note|sim)-[\w-]{1,64}$/.test(n.id)) return 'The note has no usable id.';
  if (typeof n.at !== 'string' || Number.isNaN(Date.parse(n.at))) return 'The note has no date.';
  if (!short(n.from) || !short(n.screen)) return 'The note does not say where it came from.';
  if (typeof n.kind !== 'string' || !Object.hasOwn(rules.kinds, n.kind)) return 'The note has an unknown kind.';
  if (typeof n.summary !== 'string' || !n.summary.trim()) return 'The note is empty.';
  if (tidy(n.summary) !== n.summary) return 'The text has links, addresses or hidden characters, or is too long.';
  if (n.about !== undefined && !/^REQ-\d+$/.test(String(n.about))) return 'The note names something that is not a requirement.';
  if (n.helped !== undefined && typeof n.helped !== 'boolean') return 'The note does not say whether the change helped.';
  if (n.version !== undefined && !short(n.version)) return 'The version is not usable.';
  if (n.excerpt !== undefined && !(Array.isArray(n.excerpt) && n.excerpt.length > 0 && n.excerpt.length <= 6 && (n.excerpt as unknown[]).every((t) => { const x = t as { who?: unknown; text?: unknown } | null; return typeof x === 'object' && x !== null && Object.keys(x).length === 2 && (x.who === 'person' || x.who === 'app') && typeof x.text === 'string' && x.text !== '' && tidy(x.text) === x.text; }))) return 'The part of the conversation is not usable.';
  if (n.answers !== undefined && (typeof n.answers !== 'object' || n.answers === null || Object.entries(n.answers).length > 100 || !Object.entries(n.answers).every(([k, a]) => short(k) && typeof a === 'string' && tidy(a) === a))) return 'The answers are not usable.';
  if (n.origin === 'simulated') {
    const s = n.sim as Note['sim'] | undefined;
    return n.id.startsWith('sim-') && s && short(s.run) && short(s.model) && (s.role === undefined || short(s.role)) ? undefined : 'A simulated note must say which run and model it came from.';
  }
  if (n.origin !== 'app' && n.origin !== 'conversation') return 'The note does not say how it was given.';
  if (n.sim || !n.id.startsWith('note-')) return 'A simulated note must be marked as simulated.';
  if (n.notice !== rules.notice.version) return 'The person agreed to a different notice.';
  if (n.sensitive !== 'none found' && n.sensitive !== 'left in') return 'The note does not say whether private words were left in.';
  return typeof n.takeBack === 'string' && /^[0-9a-f]{64}$/.test(n.takeBack) ? undefined : 'The note cannot be taken back, so it is not accepted.';
}
