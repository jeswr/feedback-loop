import { type Answer, type Interview, type Question, SKIPPED, type Submission } from "./interview.ts";

/** Neutralise mentions, HTML, links and Markdown structure from participant text. */
export function escapeMarkdown(value: unknown): string {
  const plain = Array.isArray(value) ? value.join(", ") : String(value ?? "");
  return plain
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/@/g, "@\u200d")
    .replace(/[\\`*_{}[\]()#+.!|~=-]/g, "\\$&")
    .replace(/\r?\n/g, "<br>\n");
}
/** An answer as a person reads it: an option's label, "3 of 7" for a rating. */
export function displayAnswer(question: Question | undefined, value: Answer | undefined): string {
  if (value === undefined) return "";
  if (value === SKIPPED) return "Skipped";
  if (question?.type === "scale" && typeof value === "number")
    return `${value} of ${question.max ?? 7}`;
  const label = (raw: string) => question?.options?.find((o) => o.value === raw)?.label ?? raw;
  return Array.isArray(value) ? value.map(label).join(", ") : label(String(value));
}
/** GitHub titles are plain text, not Markdown. */
export function plainTitle(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/@/g, "@\u200d")
    .trim()
    .slice(0, 80);
}
export function renderMarkdown(
  interview: Interview,
  s: Submission,
  audio: string[] = [],
  options: { maxLength?: number; recordUrl?: string } = {},
): string {
  const a = s.answers;
  const name = (id: string) => escapeMarkdown(interview.questionById(id)?.text ?? id);
  const shown = (id: string) => escapeMarkdown(displayAnswer(interview.questionById(id), a[id]));
  const section = (title: string, ids: readonly string[]) =>
    `## ${title}\n\n${
      ids
        .filter((id) => a[id] !== undefined)
        .map((id) => `**${name(id)}**\n\n${shown(id)}`)
        .join("\n\n") || "No answers."
    }`;
  const ratings = Object.keys(a).filter((id) => interview.questionById(id)?.type === "scale");
  const sections = [
    `# ${interview.pathways[s.pathway] ?? s.pathway}`,
    `## Read-back\n\n${escapeMarkdown(a.summary ?? "Submitted before read-back.")}\n\nConfirmed: ${a.confirmed === "yes" ? "yes" : "no"}`,
    ...(interview.headline ?? []).map(({ label, id }) => `${label}: ${shown(id)}`),
    ratings.length === 0
      ? "## Ratings\n\nNo ratings."
      : `## Ratings\n\n| Measure | Rating |\n| --- | --- |\n${ratings.map((id) => `| ${name(id)} | ${shown(id)} |`).join("\n")}`,
    ...interview.sections.map(({ title, ids }) =>
      section(title, typeof ids === "function" ? Object.keys(a).filter(ids) : ids),
    ),
    `## Contact\n\n${escapeMarkdown(s.contact.name || "Anonymous")} ${escapeMarkdown(s.contact.email)}`,
    `## Client\n\n${Object.entries(interview.metadata)
      .map(([key, { label }]) => `${label}: ${escapeMarkdown(s.metadata[key])}`)
      .join("\n\n")}`,
    `## Recordings\n\n${audio.map((url, i) => `- [Audio ${i + 1}](${url})`).join("\n") || "None."}`,
  ];
  const ending = options.recordUrl
    ? `\n\nFull record: [submission.json](${options.recordUrl})`
    : "";
  const opening = "<details>\n<summary>Full transcript</summary>\n\n";
  const closing = "\n\n</details>";
  const omitted = "\n\n[Truncated; the full record contains all answers and transcript.]";
  const max = options.maxLength ?? Number.POSITIVE_INFINITY;
  // Bound structured answers too, reserving space for the transcript and complete closing markup.
  const prefix = sections.join("\n\n");
  const prefixBudget = Math.max(
    0,
    max - ending.length - opening.length - closing.length - omitted.length - 1000,
  );
  const boundedPrefix =
    prefix.length > prefixBudget ? prefix.slice(0, prefixBudget) + omitted : prefix;
  const transcript = s.transcript
    .map(
      (m) =>
        `**${m.role}**: ${escapeMarkdown(m.content)}${m.audio?.length ? ` (audio ${m.audio.map((i) => i + 1).join(", ")})` : ""}`,
    )
    .join("\n\n");
  const budget = Math.max(
    0,
    max -
      boundedPrefix.length -
      2 -
      opening.length -
      closing.length -
      ending.length -
      omitted.length,
  );
  const boundedTranscript =
    transcript.length > budget ? transcript.slice(0, budget) + omitted : transcript;
  return [boundedPrefix, `${opening}${boundedTranscript}${closing}${ending}`].join("\n\n");
}
