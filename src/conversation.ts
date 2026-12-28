import { aboutTheApp, makeNote, type Note, type NoteRules, takeOut, tidy } from './note.ts';

/**
 * Feedback caught inside a conversation, spoken or typed, with a model or without one. The model may say only that
 * something looks like feedback. What would be shared comes from the turns themselves, and the project's own code, not
 * the model, reads the person's reply. Nothing is kept unless that reply is a clear yes.
 */
export interface Turn { who: 'person' | 'app'; text: string }
/** What set it off. `asked`: the person wants to give feedback. */
export type Cue = 'said' | 'model' | 'asked' | 'up' | 'down';

/** For a language model that can call tools. It cannot pass on any words, so it cannot invent or reword them. */
export const FEEDBACK_TOOL = {
  name: 'looks_like_feedback',
  description: 'Call this when the person comments on, complains about or praises this app, or how you answered. Do not call it for how they feel, for a correction to their own information, or for anything that may be urgent: deal with those first. The app then shows the person what would be shared and asks them. Do not ask them yourself, and do not say that anything has been shared.',
  input_schema: { type: 'object', properties: { kind: { type: 'string', enum: ['problem', 'confusing', 'idea', 'good'] } }, required: ['kind'], additionalProperties: false },
} as const;

const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Short remarks that are about the reply just given. Longer ones say what they are about, and `aboutTheApp` reads those. */
const REPLY = /^(?:(?:no|well|ok|okay|sorry|but|hmm|oh) )*(?:(?:thats|that is|that was|this is|it was|its) (?:just |really |so |very |completely |totally |not very |not )*(?:wrong|useless|rubbish|unhelpful|helpful|confusing|unclear|annoying|great|brilliant|too long|nonsense)|(?:that|this|it) (?:didnt|doesnt|does not|did not) (?:help|make sense|answer (?:my|the) question)(?: me| at all)*|not (?:very |at all )?helpful|you(?:re| are) not listening|(?:really |very )?(?:useless|unhelpful|helpful))(?: at all| thanks| thank you)*$/;
const GOOD = /\b(?:love|great|brilliant|like (?:this|how|the)|(?<!not |not very |not at all |isnt |wasnt |isnt very |wasnt very )helpful)\b/, CONFUSING = /\b(?:confus\w*|unclear|makes? no sense|doesnt make sense|didnt make sense|hard to (?:read|follow|understand|find))\b/, IDEA = /\b(?:should|could you add|would be (?:better|nice|good|easier)|wish)\b/;

export const looksLikeFeedback = (turns: Turn[]): boolean => {
  const last = turns.at(-1);
  return last?.who === 'person' && (aboutTheApp(last.text) || (turns.at(-2)?.who === 'app' && REPLY.test(plain(last.text))));
};
function kindOf(text: string, cue: Cue): string {
  const t = plain(text);
  return cue === 'up' ? 'good' : cue === 'down' ? 'problem' : CONFUSING.test(t) ? 'confusing' : IDEA.test(t) ? 'idea' : GOOD.test(t) ? 'good' : 'problem';
}

export interface Proposal {
  kind: string; screen: string;
  /** The person's comment, and the part of the conversation it is about: all that would be shared. */
  summary: string; excerpt: Turn[];
  /** Something private was taken out. */
  removed: boolean;
  /** Nothing was taken out, so only a person may read the note. */
  whole: boolean;
}
export const LEFT_OUT = '[This reply had private details, so it is left out]';
const THUMB = { up: 'Thumbs up for this reply.', down: 'Thumbs down for this reply.' };

/**
 * What to offer to share, or nothing if this is no moment to ask. `urgent` is the project's own safety check and there
 * is no way round it: someone who may need help is never asked for feedback first, whatever a model says.
 */
export function propose(rules: NoteRules, o: {
  turns: Turn[]; cue: Cue; screen: string;
  /** Or its answer, if it takes time and has already looked at these turns and the comment. */
  urgent: ((text: string) => boolean) | boolean;
  /** What the person added to a thumb, or asked to pass on. */
  comment?: string;
  /** From the model, if it named one. */
  kind?: string;
  /** They said no before in this conversation. */
  declined?: boolean;
  /** What the person's own data calls things. */
  mine?: Iterable<string>;
  /** They chose to leave private details in. */
  whole?: boolean;
}): Proposal | undefined {
  const { turns, cue, whole = false } = o, thumb = cue === 'up' || cue === 'down', mine = [...(o.mine ?? [])];
  const at = turns.findLastIndex((t) => t.who === 'person'), last = turns[at];
  if (!last || (cue === 'said' && !looksLikeFeedback(turns))) return undefined;
  const { urgent } = o, unsafe = typeof urgent === 'function' ? urgent : () => urgent;
  if (unsafe(o.comment ?? '')) return undefined;
  if (!thumb && turns.filter((t) => t.who === 'person').slice(-3).some((t) => unsafe(t.text))) return undefined;
  if (o.declined && (cue === 'said' || cue === 'model')) return undefined;
  let removed = false;
  const clean = (t: Turn): Turn => {
    const text = tidy(t.text), found = whole ? [] : rules.sensitive(text, mine);
    if (!found.length) return { ...t, text };
    removed = true;
    // A reply built from someone's own data gives too much away to pick words out of.
    return { ...t, text: t.who === 'app' ? LEFT_OUT : tidy(takeOut(text, found, rules.removed)) };
  };
  // A thumb is about the reply. Otherwise the person's last words are the comment, and the reply before them is what it is about.
  const comment = o.comment?.trim(), about = thumb || comment ? turns.slice(at) : turns.slice(Math.max(0, at - 1), at);
  const summary = clean({ who: 'person', text: comment || (thumb ? THUMB[cue] : last.text) }).text, excerpt = about.slice(0, 4).map(clean).filter((t) => t.text);
  if (!summary) return undefined;
  const kind = o.kind && Object.hasOwn(rules.kinds, o.kind) ? o.kind : kindOf(comment ?? (thumb ? '' : last.text), cue);
  // Taking a word out can leave something that reads as private in a new way, so what is left is looked at again.
  if (!whole && [summary, ...excerpt.map((t) => t.text)].some((t) => rules.sensitive(t, mine).length)) return undefined;
  return { kind, screen: o.screen, summary, excerpt, removed, whole };
}

/** The person can leave out any line of the conversation before agreeing. What they are asked about is then the shorter part. */
export const without = (p: Proposal, line: number): Proposal => ({ ...p, excerpt: p.excerpt.filter((_, i) => i !== line) });

/** What to say or show. The question is always the same, and always comes with every word that would be shared. */
export function ask(p: Proposal): string {
  return ['This looks like feedback for the people who develop this.', `This is all I would share: “${p.summary}”${p.excerpt.length ? `, with this part of our conversation: ${p.excerpt.map((t) => `${t.who === 'person' ? 'you said' : 'I said'} “${t.text}”`).join(', ')}` : ''}.`, ...(p.removed ? ['I have left out what looked private.'] : []), 'Do you agree to share this part of our conversation with them, to improve it?'].join(' ');
}
/** Only a clear yes is a yes. Anything else, or silence, shares nothing. */
export function answered(reply: string): 'yes' | 'no' | 'unclear' {
  const t = plain(reply);
  if (/^(?:(?:yes|yeah|yep|yup|sure|ok|okay|please|of course|go ahead|i agree|i do|yes i do|share it|thats fine|fine|do it|you can|thanks|thank you)(?: |$))+$/.test(t) && !/^(?:thanks|thank you|please)$/.test(t)) return 'yes';
  return /^(?:no|nope|nah|dont|do not|not now|never|id rather not|rather not|stop)\b/.test(t) ? 'no' : 'unclear';
}
/** Call this only after `answered` gave yes, or the person pressed the button that says so. The project keeps the result. */
export const agreed = (rules: NoteRules, p: Proposal, o: { from: string; version?: string; mine?: Iterable<string> }, now?: Date): Promise<{ note: Note; key: string }> =>
  makeNote(rules, { origin: 'conversation', from: o.from, screen: p.screen, kind: p.kind, summary: p.summary, ...(p.excerpt.length ? { excerpt: p.excerpt } : {}), ...(o.version ? { version: o.version } : {}), ...(o.mine ? { mine: o.mine } : {}), keepSensitive: p.whole }, now);
