import { z } from "zod";
import { defineInterview, type Question } from "../../src/collect/interview.ts";

/** An invented set of apps, to show that the package needs to know nothing about any real one. */
const text = (id: string, content: string): Question => ({ id, stage: 0, text: content, type: "text" });
const scale = (id: string, content: string, max = 7): Question => ({ ...text(id, content), type: "scale", max });
const APPS = ["drive", "tasks", "notes"].map((value) => ({ value, label: value.toUpperCase() }));

export const INTERVIEW = defineInterview({
  name: "invented",
  title: "Store pilot feedback",
  pathways: { guided: "Guided interview", quick: "Quick note" },
  questions: [
    text("context_tools", "Which tools do you use now?"),
    { id: "apps", stage: 0, text: "Which did you try?", type: "multi", options: APPS },
    ...APPS.map((a) => scale(`seq_${a.value}`, `How easy was ${a.label}?`)),
    scale("umux_capabilities", "It does what I need."),
    scale("umux_ease", "The suite is easy to use."),
    scale("likelihood", "How likely are you to use it?", 5),
    ...["values_control", "values_ladders", "incident_best", "incident_stuck", "jobs_use", "one_change", "general"].map((id) => text(id, `About ${id}`)),
    { id: "confirmed", stage: 1, text: "Did I get that right?", type: "choice", options: [{ value: "yes", label: "Yes, that's right" }] },
  ],
  metadata: {
    version: { label: "Version", schema: z.string().max(100) },
    commit: { label: "Commit", schema: z.string().max(100) },
    userAgent: { label: "User agent", schema: z.string().max(1000) },
    walkthrough: { label: "Walkthrough", schema: z.array(z.string().max(60)).max(30) },
  },
  headline: [{ label: "Apps tried", id: "apps" }],
  sections: [
    { title: "Values", ids: (id) => id.startsWith("values_") },
    { title: "What happened", ids: ["incident_best", "incident_stuck"] },
    { title: "Everything else", ids: ["jobs_use", "one_change", "general", "context_tools"] },
  ],
  labels: (s) => (Array.isArray(s.answers.apps) ? s.answers.apps.map((slug) => `app:${slug}`) : []),
  origins: () => ["https://invented.example", undefined],
});
export const INTERVIEWER = { model: "a-model", prompt: `Ask these: ${JSON.stringify(INTERVIEW.questions)}` };
