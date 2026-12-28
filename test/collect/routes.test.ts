import { INTERVIEW, INTERVIEWER } from "./interview.ts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { signReceipt } from "../../src/collect/receipts.ts";
import { createLimiter } from "../../src/collect/security.ts";
import { createFeedbackHandlers } from "../../src/collect/handlers.ts";
import { webm } from "./audio-fixtures.ts";

const complete = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: complete };
  },
}));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
const env = {
  FEEDBACK_GITHUB_TOKEN: "secret",
  FEEDBACK_RECEIPT_SECRET: "receipt-secret",
  ANTHROPIC_API_KEY: "key",
  FEEDBACK_ALLOWED_ORIGINS: "https://app.test",
};
const turn = {
  pathway: "guided",
  answers: {},
  messages: [{ role: "user", content: "I use files" }],
};
const request = (value: unknown, origin = "https://app.test") =>
  new Request("https://app.test/api/feedback/turn", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(value),
  });
function handlers(extra = {}) {
  return createFeedbackHandlers({ interview: INTERVIEW, interviewer: INTERVIEWER, env, limiter: createLimiter(), ...extra });
}
it("reports hosted true/false and permits native preflight only for allowed origins", async () => {
  expect(await handlers().get().json()).toEqual({ hosted: true });
  expect(await createFeedbackHandlers({ interview: INTERVIEW, interviewer: INTERVIEWER, env: {} }).get().json()).toEqual({ hosted: false });
  expect(await createFeedbackHandlers({ interview: INTERVIEW, env }).get().json()).toEqual({ hosted: false });
  expect(handlers().options(request(turn)).status).toBe(204);
  expect(handlers().options(request(turn, "https://evil.test")).status).toBe(403);
});
it("calls the real SDK seam with low-effort structured output and returns a guide control", async () => {
  complete.mockResolvedValue({
    stop_reason: "end_turn",
    content: [
      {
        type: "text",
        text: JSON.stringify({
          reply: "Rate this.",
          updates: [{ id: "seq_drive", value: "5" }],
          nextQuestionId: "umux_ease",
          done: false,
        }),
      },
    ],
  });
  const response = await handlers().turn(request(turn));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    reply: "Rate this.",
    answers: { seq_drive: 5 },
    question: INTERVIEW.questionById("umux_ease"),
    done: false,
  });
  expect(complete.mock.calls[0]?.[0]).toMatchObject({
    model: "a-model",
    max_tokens: 1500,
    output_config: { effort: "low" },
  });
});
it("does not mark done until read-back is confirmed", async () => {
  const client = {
    complete: vi.fn().mockResolvedValue(
      JSON.stringify({
        reply: "Did I get that right?",
        updates: [{ id: "summary", value: "Your words" }],
        nextQuestionId: "confirmed",
        done: true,
      }),
    ),
  };
  expect((await (await handlers({ client }).turn(request(turn))).json()).done).toBe(false);
  client.complete.mockResolvedValue(
    JSON.stringify({
      reply: "Thanks",
      updates: [
        { id: "summary", value: "You said this" },
        { id: "confirmed", value: "yes" },
      ],
      nextQuestionId: "none",
      done: true,
    }),
  );
  expect(
    (
      await (
        await handlers({ client }).turn(
          request({
            ...turn,
            answers: { summary: "You said this" },
            messages: [{ role: "assistant", content: "You said this. Did I get that right?" }, { role: "user", content: "Yes" }],
          }),
        )
      ).json()
    ).done,
  ).toBe(true);
});
it("rejects origins, field injection, body overflow and missing hosting before calling the model", async () => {
  expect((await handlers().turn(request(turn, "https://evil.test"))).status).toBe(403);
  expect((await handlers().turn(request({ ...turn, model: "no" }))).status).toBe(400);
  expect(
    (
      await handlers().turn(
        request({ ...turn, messages: [{ role: "user", content: "x".repeat(241000) }] }),
      )
    ).status,
  ).toBe(413);
  expect(
    (
      await handlers({ env: { FEEDBACK_ALLOWED_ORIGINS: "https://app.test" } }).turn(
        request(turn),
      )
    ).status,
  ).toBe(503);
  expect(complete).not.toHaveBeenCalled();
});
it("returns safe model errors, refuses truncation, and rate-limits with retry-after", async () => {
  complete.mockRejectedValueOnce(new Error("api-key secret"));
  const failed = await handlers().turn(request(turn));
  expect(failed.status).toBe(502);
  expect(await failed.text()).not.toContain("api-key");
  complete.mockResolvedValueOnce({ stop_reason: "max_tokens", content: [] });
  expect((await handlers().turn(request(turn))).status).toBe(502);
  const client = {
    complete: vi.fn().mockResolvedValue(
      JSON.stringify({
        reply: "Next",
        updates: [],
        nextQuestionId: "context_tools",
        done: false,
      }),
    ),
  };
  const h = handlers({ client, limiter: createLimiter(() => 0, { turn: 1, submit: 1 }) });
  expect((await h.turn(request(turn))).status).toBe(200);
  const limited = await h.turn(request(turn));
  expect(limited.status).toBe(429);
  expect(limited.headers.get("retry-after")).toBeDefined();
});
const submission = INTERVIEW.validateSubmission({
  pathway: "quick",
  answers: { general: "Hello" },
  transcript: [{ role: "user", content: "Hello", audio: [0] }],
  contact: { name: "", email: "" },
  metadata: { version: "preview", commit: "", userAgent: "test", walkthrough: [] },
});
const submissionId = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const receipt = () =>
  signReceipt({ submissionId, sha: "a".repeat(40), size: webm.length, ext: "webm" }, env, { name: "invented" });
const audioRequest = (bytes = webm, mime = "audio/webm", origin = "https://app.test") =>
  new Request(`https://app.test/api/feedback/audio?submissionId=${submissionId}`, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": mime },
    body: bytes,
  });
it("uploads one sniffed clip and submits only rebuilt JSON and verified receipts", async () => {
  const saved = receipt();
  const upload = vi.fn().mockResolvedValue(saved);
  const save = vi.fn().mockResolvedValue({ reference: 12 });
  const h = handlers({ store: { upload, save } });
  const audio = await h.audio(audioRequest());
  expect(audio.status).toBe(200);
  expect(await audio.json()).toEqual(saved);
  expect(upload).toHaveBeenCalledWith(
    { bytes: webm, ext: "webm", type: "audio/webm" },
    submissionId,
  );
  const response = await h.submit(request({ submissionId, record: submission, receipts: [saved] }));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ reference: 12 });
  expect(save).toHaveBeenCalledWith(submission, [saved], submissionId);
});
it("rejects audio spoofing, body overflow and forbidden origins before storage", async () => {
  const upload = vi.fn();
  const h = handlers({ store: { upload, save: vi.fn() } });
  expect((await h.audio(audioRequest(webm, "audio/mp4"))).status).toBe(400);
  expect((await h.audio(audioRequest(new TextEncoder().encode("not real audio")))).status).toBe(
    400,
  );
  expect((await h.audio(audioRequest(new Uint8Array(3 * 1024 * 1024 + 1)))).status).toBe(413);
  expect((await h.audio(audioRequest(webm, "audio/webm", "https://evil.test"))).status).toBe(403);
  expect(upload).not.toHaveBeenCalled();
});
it("rejects unknown or duplicate shas, missing attachments, too many receipts, extras and multipart submits", async () => {
  const saved = receipt();
  const save = vi.fn();
  const h = handlers({ store: { save, upload: vi.fn() }, limiter: () => undefined });
  for (const data of [
    { submissionId, record: submission, receipts: [] },
    { submissionId, record: submission, receipts: [saved, saved] },
    { submissionId, record: submission, receipts: [{ ...saved, sha: "b".repeat(40) }] },
    { submissionId, record: submission, receipts: Array(11).fill(saved) },
    { submissionId, record: { ...submission, secret: "x" }, receipts: [saved] },
    { submissionId, record: submission, receipts: [saved], secret: "x" },
  ])
    expect((await h.submit(request(data))).status).toBe(400);
  expect(
    (
      await h.submit(
        new Request("https://app.test", {
          method: "POST",
          headers: { Origin: "https://app.test" },
          body: new FormData(),
        }),
      )
    ).status,
  ).toBe(415);
  expect(
    (await h.submit(request({ submissionId, record: "x".repeat(1_000_001), receipts: [] }))).status,
  ).toBe(413);
  expect(save).not.toHaveBeenCalled();
});
it("returns 503 when storage is unconfigured with no repository or credentials in the response", async () => {
  const r = await handlers().submit(
    request({ submissionId, record: { ...submission, transcript: [] }, receipts: [] }),
  );
  expect(r.status).toBe(503);
  expect(await r.text()).not.toContain("github.com/");
});
it("merges coerced model updates with collected answers and ignores unrecognised ids and invalid scales", async () => {
  const client = {
    complete: vi.fn().mockResolvedValue(
      JSON.stringify({
        reply: "Next",
        updates: [
          { id: "unknown", value: "x" },
          { id: "seq_drive", value: "99" },
          { id: "apps", value: "drive|tasks" },
        ],
        nextQuestionId: "context_tools",
        done: false,
      }),
    ),
  };
  const r = await handlers({ client }).turn(
    request({ ...turn, answers: { seq_drive: 4, general: "Keep me" } }),
  );
  expect(r.status).toBe(200);
  expect((await r.json()).answers).toEqual({
    seq_drive: 4,
    general: "Keep me",
    apps: ["drive", "tasks"],
  });
});
it("rechecks repository privacy for submission after an earlier upload", async () => {
  const transport = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json({ private: true, visibility: "private", default_branch: "main" }))
    .mockResolvedValueOnce(Response.json({ sha: "a".repeat(40) }))
    .mockResolvedValueOnce(Response.json({ private: false, default_branch: "main" }));
  try {
    const h = handlers({ env: { ...env, FEEDBACK_GITHUB_REPO: "private/feedback" } });
    const uploaded = await h.audio(audioRequest());
    expect(uploaded.status).toBe(200);
    const response = await h.submit(
      request({ submissionId, record: submission, receipts: [await uploaded.json()] }),
    );
    expect(response.status).toBe(503);
    expect(transport.mock.calls.map(([, options]) => options?.method)).toEqual([
      "GET",
      "POST",
      "GET",
    ]);
  } finally {
    transport.mockRestore();
  }
});

it("rejects a receipt from another interview, including a tampered submission id", async () => {
  const saved = receipt();
  const save = vi.fn();
  const h = handlers({ store: { save, upload: vi.fn() }, limiter: () => undefined });
  for (const receipts of [[saved], [{ ...saved, submissionId: otherId }]]) {
    const response = await h.submit(
      request({ submissionId: otherId, record: submission, receipts }),
    );
    expect(response.status).toBe(400);
  }
  expect(save).not.toHaveBeenCalled();
});
it.each([
  undefined,
  "not-a-uuid",
])("requires a UUID on uploads and submissions (%s)", async (id) => {
  const upload = vi.fn();
  const save = vi.fn();
  const h = handlers({ store: { upload, save } });
  const audio = audioRequest();
  const url = new URL(audio.url);
  if (id === undefined) url.searchParams.delete("submissionId");
  else url.searchParams.set("submissionId", id);
  expect((await h.audio(new Request(url, audio))).status).toBe(400);
  expect(
    (await h.submit(request({ submissionId: id, record: submission, receipts: [receipt()] })))
      .status,
  ).toBe(400);
  expect(upload).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});
it("returns a friendly error with Retry-After on a GitHub limit and blocks later requests", async () => {
  const transport = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
    Response.json(
      {},
      {
        status: 429,
        headers: { "retry-after": "90" },
      },
    ),
  );
  try {
    const h = handlers({ env: { ...env, FEEDBACK_GITHUB_REPO: "private/feedback" } });
    for (const response of [
      await h.audio(audioRequest()),
      await h.submit(
        request({ submissionId, record: { ...submission, transcript: [] }, receipts: [] }),
      ),
    ]) {
      expect(response.status).toBe(503);
      expect(Number(response.headers.get("retry-after"))).toBeGreaterThanOrEqual(89);
      expect(response.headers.get("access-control-expose-headers")).toBe("Retry-After");
      expect(await response.json()).toEqual({
        error: expect.stringContaining("try again later"),
        code: "storage_busy",
      });
    }
    expect(transport).toHaveBeenCalledTimes(1);
  } finally {
    transport.mockRestore();
  }
});

// M4: validation that needs no body runs before the allowance is charged; the body is read
// only after the charge, so anonymous callers cannot make the server buffer it for free.
it.each([
  [
    "a submit with the wrong content type",
    (h: ReturnType<typeof handlers>) =>
      h.submit(
        new Request("https://app.test/api/feedback/submit", {
          method: "POST",
          headers: { Origin: "https://app.test", "Content-Type": "text/plain" },
          body: "x",
        }),
      ),
    415,
  ],
  [
    "a submit declaring an oversized body",
    (h: ReturnType<typeof handlers>) =>
      h.submit(
        new Request("https://app.test/api/feedback/submit", {
          method: "POST",
          headers: {
            Origin: "https://app.test",
            "Content-Type": "application/json",
            "Content-Length": "1000001",
          },
          body: "{}",
        }),
      ),
    413,
  ],
  [
    "a turn with the wrong content type",
    (h: ReturnType<typeof handlers>) =>
      h.turn(
        new Request("https://app.test/api/feedback/turn", {
          method: "POST",
          headers: { Origin: "https://app.test", "Content-Type": "text/plain" },
          body: "x",
        }),
      ),
    415,
  ],
  [
    "a turn declaring an oversized body",
    (h: ReturnType<typeof handlers>) =>
      h.turn(
        new Request("https://app.test/api/feedback/turn", {
          method: "POST",
          headers: {
            Origin: "https://app.test",
            "Content-Type": "application/json",
            "Content-Length": "240001",
          },
          body: "{}",
        }),
      ),
    413,
  ],
  [
    "an upload without a submission id",
    (h: ReturnType<typeof handlers>) => {
      const audio = audioRequest();
      const url = new URL(audio.url);
      url.searchParams.delete("submissionId");
      return h.audio(new Request(url, audio));
    },
    400,
  ],
  [
    "an upload that is not audio",
    (h: ReturnType<typeof handlers>) =>
      h.audio(
        new Request(`https://app.test/api/feedback/audio?submissionId=${submissionId}`, {
          method: "POST",
          headers: { Origin: "https://app.test", "Content-Type": "text/plain" },
          body: "x",
        }),
      ),
    400,
  ],
  [
    "an upload declaring more than 3 MB",
    (h: ReturnType<typeof handlers>) =>
      h.audio(
        new Request(`https://app.test/api/feedback/audio?submissionId=${submissionId}`, {
          method: "POST",
          headers: {
            Origin: "https://app.test",
            "Content-Type": "audio/webm",
            "Content-Length": String(3 * 1024 * 1024 + 1),
          },
          body: "x",
        }),
      ),
    413,
  ],
])("does not charge the allowance for %s", async (_name, call, status) => {
  const limiter = vi.fn(() => undefined);
  const response = await call(handlers({ limiter, store: { save: vi.fn(), upload: vi.fn() } }));
  expect(response.status).toBe(status);
  expect(limiter).not.toHaveBeenCalled();
  expect(response.headers.get("access-control-allow-origin")).toBe("https://app.test");
  expect(await response.json()).toMatchObject({ code: expect.any(String) });
});
it("charges the allowance once a request passes its cheap checks, before reading the body", async () => {
  const limiter = vi.fn(() => 5_000);
  const response = await handlers({ limiter }).submit(
    request({ submissionId, record: submission, receipts: [] }),
  );
  expect(limiter).toHaveBeenCalledWith("unknown", "submit");
  expect(response.status).toBe(429);
  expect(await response.json()).toMatchObject({ code: "rate_limited" });
  expect(response.headers.get("retry-after")).toBe("5");
});
it("sends machine-readable codes for invalid bodies and unexpected failures", async () => {
  const h = handlers({
    limiter: () => undefined,
    store: { save: vi.fn().mockRejectedValue(new Error("boom")), upload: vi.fn() },
  });
  const invalid = await h.submit(request({ submissionId, record: "nope", receipts: [] }));
  expect(invalid.status).toBe(400);
  expect(await invalid.json()).toMatchObject({ code: "invalid" });
  const missing = await h.submit(
    request({
      submissionId,
      record: { ...submission, transcript: [{ role: "user", content: "x", audio: [3] }] },
      receipts: [],
    }),
  );
  expect(missing.status).toBe(400);
  expect(await missing.json()).toMatchObject({ code: "receipts_invalid" });
  const upstream = await h.submit(
    request({ submissionId, record: { ...submission, transcript: [] }, receipts: [] }),
  );
  expect(upstream.status).toBe(502);
  expect(await upstream.json()).toMatchObject({ code: "upstream" });
});

describe("the read-back", () => {
  const say = (value: object) => ({ complete: vi.fn().mockResolvedValue(JSON.stringify(value)) });
  const closing = { reply: "Thanks", updates: [{ id: "summary", value: "Something else" }], nextQuestionId: "none", done: true };
  const ask = async (client: ReturnType<typeof say>, input: object) =>
    (await handlers({ client }).turn(request({ ...turn, ...input }))).json();
  const shown = { role: "assistant", content: "You  said\nthis. Did I get that right?" };

  it("keeps the summary the person confirmed, whatever the model sends", async () => {
    const result = await ask(say(closing), {
      answers: { summary: "You said this" },
      messages: [shown, { role: "user", content: "Yes, that’s right" }],
    });
    expect(result).toMatchObject({ done: true, answers: { summary: "You said this", confirmed: "yes" } });
  });
  it.each([
    ["was not shown the summary", { role: "assistant", content: "Did I get that right?" }, "Yes"],
    ["corrected it", shown, "Yes, but I never tried tasks"],
  ])("does not count someone who %s", async (_name, previous, content) => {
    const result = await ask(say({ ...closing, nextQuestionId: "general" }), {
      answers: { summary: "You said this", confirmed: "yes" },
      messages: [previous, { role: "user", content }],
    });
    expect(result.done).toBe(false);
    expect(result.answers.confirmed).toBeUndefined();
  });
  it("shows the stored summary when the model leaves it out, and refuses to ask about nothing", async () => {
    const asking = { reply: "Did I get that right?", updates: [{ id: "summary", value: "Your words" }], nextQuestionId: "confirmed", done: false };
    expect((await ask(say(asking), {})).reply).toBe("Your words\n\nDid I get that right?");
    expect((await handlers({ client: say({ ...asking, updates: [] }) }).turn(request(turn))).status).toBe(502);
  });
});

describe("the status", () => {
  const get = () => new Request("https://app.test/api", { headers: { Origin: "https://app.test" } });
  it("says sending is on only while the repository answers as private, and asks rarely", async () => {
    let now = 0;
    const ready = vi.fn().mockResolvedValue(false);
    const store = { ready, upload: vi.fn(), save: vi.fn() };
    const h = handlers({ store, now: () => now });
    expect(await (await h.status(get())).json()).toEqual({ interviewer: true, sending: false });
    await h.status(get());
    expect(ready).toHaveBeenCalledTimes(1);
    now = 60_001;
    ready.mockResolvedValue(true);
    expect((await (await h.status(get())).json()).sending).toBe(true);
    now += 599_000;
    await h.status(get());
    expect(ready).toHaveBeenCalledTimes(2);
  });
  it("says both are off when nothing is set up", async () => {
    const off = createFeedbackHandlers({ interview: INTERVIEW, interviewer: INTERVIEWER, env: { FEEDBACK_ALLOWED_ORIGINS: "https://app.test" }, limiter: createLimiter() });
    expect(await (await off.status(get())).json()).toEqual({ interviewer: false, sending: false });
  });
  it("counts a repository that colleagues can read as not private", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ private: true, visibility: "internal", default_branch: "main" })));
    const h = handlers({ env: { ...env, FEEDBACK_GITHUB_REPO: "owner/repo" } });
    expect((await (await h.status(get())).json()).sending).toBe(false);
    vi.unstubAllGlobals();
  });
});
