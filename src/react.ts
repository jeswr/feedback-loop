import { useMemo, useState } from 'react';
import { makeNote, type Note, type NoteRules, NOTE_MAX, takeOut, tidy } from './note.ts';

export interface Draft { kind: string; text: string; screen: string; about?: string; helped?: boolean }
/**
 * Everything a feedback form does, and nothing about how it looks: each project draws it with its own buttons and
 * fields. A note is made only from text the person has seen in full and agreed to.
 */
export function useFeedback({ rules, draft, setDraft, mine, from, version, origin = 'app', save }: {
  rules: NoteRules; draft: Draft; setDraft: (d: Draft) => void; origin?: 'app' | 'conversation'; version?: string;
  /** What the person's own data calls things. Used here only. */
  mine: () => Iterable<string>;
  /** The random code for this device. */
  from: () => Promise<string>;
  save: (made: { note: Note; key: string }) => Promise<void>;
}) {
  const [agreed, setAgreed] = useState<string>(), [keep, setKeep] = useState<string>(), [state, setState] = useState<'ready' | 'saving' | 'failed'>('ready');
  const known = useMemo(() => [...mine()], [mine]), summary = tidy(draft.text), found = useMemo(() => rules.sensitive(summary, known), [rules, summary, known]);
  // Agreement belongs to the exact words, so changing them asks again.
  const said = `${draft.kind}\n${summary}`, keeps = keep === found.join('\n'), ready = Boolean(summary && rules.kinds[draft.kind] && agreed === said && (!found.length || keeps) && state !== 'saving');
  return {
    summary, found, ready, state, agreed: agreed === said, keeps, tooLong: draft.text.trim().length > NOTE_MAX,
    change: (part: Partial<Draft>) => { setState('ready'); setDraft({ ...draft, ...part }); },
    takeOut: () => setDraft({ ...draft, text: takeOut(summary, found, rules.removed) }),
    agree: (on: boolean) => setAgreed(on ? said : undefined),
    keepFound: (on: boolean) => setKeep(on ? found.join('\n') : undefined),
    send: async (): Promise<boolean> => {
      if (!ready) return false;
      setState('saving');
      try {
        const { text: _text, ...rest } = draft;
        await save(await makeNote(rules, { origin, from: await from(), ...rest, summary, ...(version ? { version } : {}), mine: known, keepSensitive: keeps }));
        setAgreed(undefined); setKeep(undefined); setState('ready');
        return true;
      } catch { setState('failed'); return false; }
    },
  };
}
