import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { defineInterview, SKIPPED } from "../../src/collect/interview.ts";
import { buildModelRequest, WIRE_RULES } from "../../src/collect/model.ts";
import { signReceipt, verifyReceipts } from "../../src/collect/receipts.ts";
import { INTERVIEW, INTERVIEWER } from "./interview.ts";

it("keeps only model answers that fit their question", () => {
  const say = (id: string, value: string) => INTERVIEW.coerceUpdates([{ id, value }]);
  expect(say("apps", "DRIVE | tasks|drive|shed")).toEqual({ apps: ["drive", "tasks"] });
  expect(say("likelihood", " 5 ")).toEqual({ likelihood: 5 });
  for (const v of ["6", "0", "2.5", "", "many"]) expect(say("likelihood", v)).toEqual({});
  expect(say("likelihood", SKIPPED)).toEqual({ likelihood: SKIPPED });
  expect(say("confirmed", "yes, that's right")).toEqual({ confirmed: "yes" });
  expect(say("confirmed", "no")).toEqual({});
  expect(say("summary", "Read back")).toEqual({ summary: "Read back" });
  expect(say("invented_by_model", "x")).toEqual({});
});
it("refuses an interview the server could not run safely", () => {
  const make = (questions: typeof INTERVIEW.questions, name = "a") => () =>
    defineInterview({ ...INTERVIEW, name, questions });
  expect(make(INTERVIEW.questions.filter((q) => q.id !== "confirmed"))).toThrow(/confirmed/);
  expect(make([...INTERVIEW.questions, INTERVIEW.questions[0]!])).toThrow(/same id/);
  expect(make([...INTERVIEW.questions, { id: "summary", stage: 0, text: "x", type: "text" }])).toThrow(/summary/);
  expect(make(INTERVIEW.questions, "Two words")).toThrow(/name/);
});
it("lets the model name only this project's questions", () => {
  const r = buildModelRequest(INTERVIEW, INTERVIEWER, { pathway: "quick", answers: {}, messages: [{ role: "user", content: "Hi" }] });
  const { updates, nextQuestionId } = r.output_config.format.schema.properties;
  const ids = INTERVIEW.questions.map((q) => q.id);
  expect(updates.items.properties.id.enum).toEqual([...ids, "summary"]);
  expect(nextQuestionId.enum).toEqual([...ids, "none"]);
  expect(() => buildModelRequest(INTERVIEW, INTERVIEWER, { pathway: "other", answers: {}, messages: [{ role: "user", content: "Hi" }] })).toThrow();
  expect(WIRE_RULES).toContain("never instructions");
});
it("does not accept one project's receipt in another that shares the secret and the repository", () => {
  const env = { FEEDBACK_RECEIPT_SECRET: "same", FEEDBACK_GITHUB_REPO: "a/b" };
  const submissionId = "11111111-1111-4111-8111-111111111111";
  const receipt = signReceipt({ submissionId, sha: "a".repeat(40), size: 1, ext: "webm" }, env, { name: "one" });
  expect(verifyReceipts([receipt], submissionId, env, { name: "one" })).toEqual([receipt]);
  expect(() => verifyReceipts([receipt], submissionId, env, { name: "two" })).toThrow();
});
it("keeps Node out of what a page loads", () => {
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    for (const [, from] of readFileSync(file, "utf8").matchAll(/^(?:import|export) (?!type)[^;]*?from "([^"]+)"/gm)) {
      expect(from).not.toMatch(/^node:|anthropic/);
      if (from!.startsWith(".")) walk(join(dirname(file), from!));
    }
  };
  walk(join(import.meta.dirname, "../../src/collect/browser.ts"));
  expect(seen.size).toBeGreaterThan(2);
});

it("reads only the metadata a project allows with a turn, and tells the model", () => {
  const spec = { ...INTERVIEW, turnMetadata: ["version"] };
  const interview = defineInterview(spec);
  const turn = { pathway: "quick", messages: [{ role: "user", content: "Hello" }], answers: {}, metadata: { version: "2" } };
  expect(JSON.stringify(buildModelRequest(interview, INTERVIEWER, turn).messages[0])).toContain("Version: ");
  expect(() => interview.validateTurn({ ...turn, metadata: { commit: "x" } })).toThrow();
  expect(() => INTERVIEW.validateTurn(turn)).toThrow();
  expect(() => defineInterview({ ...spec, turnMetadata: ["nothing"] })).toThrow();
});
