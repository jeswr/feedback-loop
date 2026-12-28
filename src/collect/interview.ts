import { z } from "zod";
import type { FeedbackEnv } from "./security.ts";

export type Answer = string | number | string[];
export type Answers = Record<string, Answer>;
export interface Question {
  id: string;
  stage: number;
  text: string;
  type: "text" | "scale" | "choice" | "multi";
  options?: readonly { value: string; label: string }[];
  /** The top of a scale (7 unless given), or the most options that may be picked. */
  max?: number;
  minLabel?: string;
  maxLabel?: string;
  optional?: boolean;
}
/** What a project decides for itself. Nothing here has a default that points at any one project. */
export interface InterviewSpec<Q extends Question = Question> {
  /** Kept the same for good: it separates this project's recording receipts from any other's. */
  name: string;
  /** Must include a choice question with the id `confirmed`, which only the person's own yes can answer. */
  questions: readonly Q[];
  /** The ways in, and the heading each gives the written record. */
  pathways: Readonly<Record<string, string>>;
  /** Facts about the client that are kept with the answers. Nothing else is accepted. */
  metadata: Readonly<Record<string, { label: string; schema: z.ZodType }>>;
  /** Answers shown on one line near the top of the written record. */
  headline?: readonly { label: string; id: string }[];
  sections: readonly { title: string; ids: readonly string[] | ((id: string) => boolean) }[];
  /** Used as the title when there is no summary, and in commit messages: "Pilot feedback". */
  title: string;
  labels?: (submission: Submission) => string[];
  /** Pages that may send feedback, besides the server's own. FEEDBACK_ALLOWED_ORIGINS replaces them. */
  origins?: (env: FeedbackEnv) => (string | undefined)[];
  /** Shown to a page that may not. */
  wrongOrigin?: string;
}
export interface Message {
  role: "user" | "assistant";
  content: string;
}
export interface Submission {
  pathway: string;
  answers: Answers;
  transcript: (Message & { audio?: number[] })[];
  contact: { name: string; email: string };
  metadata: Record<string, unknown>;
}
export const SKIPPED = "(skipped)";
export const MAX_TURN_CHARACTERS = 24_000;
const skipped = z.literal(SKIPPED);
function field(q: Question): z.ZodType {
  const values = (q.options ?? []).map((o) => o.value);
  if (q.type === "scale")
    return z.union([
      z
        .number()
        .int()
        .min(1)
        .max(q.max ?? 7),
      skipped,
    ]);
  if (q.type === "multi")
    return z.union([z.array(z.enum(values)).max(q.max ?? 30), skipped]);
  if (q.type === "choice") return z.union([z.enum(values), skipped]);
  return z.string().max(4000);
}

export function defineInterview<Q extends Question>(spec: InterviewSpec<Q>) {
  const byId = new Map(spec.questions.map((q) => [q.id, q]));
  if (byId.size !== spec.questions.length) throw new Error("Two questions have the same id.");
  if (byId.get("confirmed")?.type !== "choice")
    throw new Error('An interview needs a choice question with the id "confirmed".');
  if (byId.has("summary")) throw new Error('"summary" is kept for the read-back.');
  if (!/^[a-z0-9-]+$/.test(spec.name)) throw new Error("The name may use a-z, 0-9 and hyphens.");

  const fields: Record<string, z.ZodType> = Object.fromEntries([
    ...spec.questions.map((q) => [q.id, field(q)] as const),
    ["summary", z.string().max(4000)] as const,
  ]);
  const answersSchema = z
    .object(Object.fromEntries(Object.entries(fields).map(([id, f]) => [id, f.optional()])))
    .strict();
  const pathway = z.enum(Object.keys(spec.pathways));
  const message = z
    .object({ role: z.enum(["user", "assistant"]), content: z.string().min(1).max(4000) })
    .strict();
  const submissionSchema = z
    .object({
      pathway,
      answers: answersSchema,
      transcript: z
        .array(
          message
            .extend({ audio: z.array(z.number().int().min(0).max(9)).max(10).optional() })
            .strict(),
        )
        .max(160),
      contact: z
        .object({ name: z.string().max(120), email: z.union([z.literal(""), z.email().max(254)]) })
        .strict(),
      metadata: z
        .object(Object.fromEntries(Object.entries(spec.metadata).map(([k, m]) => [k, m.schema])))
        .strict(),
    })
    .strict();

  const validateAnswers = (input: unknown) => answersSchema.parse(input) as Answers;
  /** Map a model-written option (its value or its label, any case) to the option value. */
  const optionValue = (q: Question, raw: string) => {
    const wanted = raw.trim().toLowerCase();
    return q.options?.find(
      (o) => o.value.toLowerCase() === wanted || o.label.toLowerCase() === wanted,
    )?.value;
  };

  return {
    ...spec,
    questionById: (id: string): Q | undefined => byId.get(id),
    validateAnswers,
    /**
     * Convert the small model wire format, then apply the answer constraints field by field. A
     * value the model got wrong is dropped (the interviewer asks again) instead of failing the turn.
     */
    coerceUpdates(updates: readonly { id: string; value: string }[]): Answers {
      const answers: Answers = {};
      for (const { id, value } of updates) {
        const q = byId.get(id);
        if (!q && id !== "summary") continue;
        let candidate: Answer | undefined = value;
        if (value !== SKIPPED && q?.type === "scale") {
          // Refuse fractional, non-numeric and out-of-range ratings rather than inventing one.
          candidate = value.trim() ? Number(value.trim()) : undefined;
        } else if (value !== SKIPPED && q?.type === "multi") {
          const picked = value
            .split("|")
            .map((v) => optionValue(q, v))
            .filter((v): v is string => v !== undefined);
          candidate = picked.length ? [...new Set(picked)] : undefined;
        } else if (value !== SKIPPED && q?.type === "choice") candidate = optionValue(q, value);
        if (candidate !== undefined && fields[id]?.safeParse(candidate).success)
          answers[id] = candidate;
      }
      return validateAnswers(answers);
    },
    validateTurn(input: unknown) {
      const r = z
        .object({ pathway, messages: z.array(message).max(40).min(1), answers: answersSchema })
        .strict()
        .refine(
          (r) =>
            r.messages.at(-1)?.role === "user" &&
            r.messages.every((m, i) => i === 0 || m.role !== r.messages[i - 1]?.role),
          "Conversation must strictly alternate and end with a user answer.",
        )
        .parse(input);
      // Keep the opening and newest exchange, dropping older pairs to preserve alternation.
      const bounded: Message[] = [...r.messages];
      const contextSize = JSON.stringify(r.answers).length + 80;
      const total = () => contextSize + bounded.reduce((n, m) => n + m.content.length, 0);
      while (total() > MAX_TURN_CHARACTERS && bounded.length > 3) bounded.splice(1, 2);
      z.number().max(MAX_TURN_CHARACTERS).parse(total());
      return { pathway: r.pathway as string, messages: bounded, answers: r.answers as Answers };
    },
    validateSubmission: (input: unknown) => submissionSchema.parse(input) as Submission,
  };
}
export type Interview = ReturnType<typeof defineInterview<Question>>;
