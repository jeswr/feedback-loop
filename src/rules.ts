import type { NoteRules } from './note.ts';

/** Everything a project decides for itself. The rest of this package knows nothing about what the project does. */
export interface Rules extends NoteRules {
  /** Where the list of requirements lives in the repository. */
  folder: string;
  /** What a change can be about. `testsAlone` means a change may go ahead without a person once its tests pass. */
  areas: Record<string, { label: string; testsAlone?: true }>;
  /** The area some words belong to, if a mistake there matters. Whoever sorts notes can be stricter than this, never looser. */
  guarded(text: string): string | undefined;
  /** Kinds of note that software must not sort. */
  personReads: string[];
  /** How many different people, or simulated personas, before a change is more than one voice. */
  enough: { people: number; simulated: number };
  /** Which files may change on tests alone. What none of these match needs a person. */
  files: { screens: RegExp; styles: RegExp; tests: RegExp; guardedStyles: RegExp };
  /** What has to pass before a change is ready. */
  checks: string[][];
}
