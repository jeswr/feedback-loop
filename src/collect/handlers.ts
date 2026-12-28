import { z } from "zod";
import { validateAudio } from "./audio.ts";
import type { Interview, Message } from "./interview.ts";
import { buildModelRequest, type Interviewer, type ModelRequest } from "./model.ts";
import { MAX_AUDIO_BYTES, submissionIdSchema, verifyReceipts } from "./receipts.ts";
import {
  allowedOrigin,
  type FeedbackEnv,
  FeedbackError,
  json,
  rateLimiter,
  readBody,
  visitorOf,
} from "./security.ts";
import { createGithubStore, type FeedbackStore } from "./store.ts";

export interface InterviewClient {
  complete(request: ModelRequest): Promise<string>;
}
const anthropicClient = (key: string): InterviewClient => ({
  async complete(request) {
    // Loaded only when a key is set, so a project without the interviewer need not install it.
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic({ apiKey: key, maxRetries: 0, timeout: 60_000, logLevel: "off", openTelemetry: false });
    const response = await client.messages.create(request);
    if (response.stop_reason !== "end_turn")
      throw new FeedbackError(
        502,
        "The interviewer couldn't finish that reply. Your feedback is still here.",
      );
    return response.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("");
  },
});
const YES = /^(yes|yes[,.]? that['’]?s right|correct|that['’]?s right)[.!]?$/i;
const squash = (text: unknown) => (typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "");
const shows = (message: string, summary: unknown) =>
  squash(summary) !== "" && squash(message).includes(squash(summary));
/**
 * Whether the person has just confirmed the read-back they were shown: the interviewer's last
 * message holds the summary word for word, and the answer to it is a plain yes. Neither the model
 * nor the page can say so for them.
 */
function confirmsReadBack(messages: Message[], summary: unknown): boolean {
  const [previous, last] = messages.slice(-2);
  return (
    previous?.role === "assistant" &&
    shows(previous.content, summary) &&
    last?.role === "user" &&
    YES.test(last.content.trim())
  );
}
/** The interviewer's message, or the summary itself when the message does not show it. */
function readBack(reply: string, summary: string): string {
  if (shows(reply, summary)) return reply;
  const composed = `${summary}\n\nDid I get that right?`;
  return composed.length <= 4000 ? composed : summary;
}
/** How long a storage check stands, so that asking for the status stays cheap. */
const READY = 600_000;
const NOT_READY = 60_000;
// Input is validated before storage runs, so any storage failure is upstream (502), never
// a 400 that would let the client treat a possibly committed record as unsaved.
const upstream = <T>(work: Promise<T>) =>
  work.catch((error: unknown) => {
    if (error instanceof FeedbackError) throw error;
    throw new FeedbackError(
      502,
      "We couldn't save or process that feedback. Your feedback is still here. You can download a copy.",
    );
  });
/** A declared Content-Length over the cap is refused before the allowance is charged. */
function declaredSize(request: Request, max: number) {
  if (Number(request.headers.get("content-length")) > max)
    throw new FeedbackError(413, "This feedback is too large. Download it to keep a copy.");
}
export function createFeedbackHandlers(options: {
  interview: Interview;
  /** Left out by a project that only has a form. */
  interviewer?: Interviewer;
  env: FeedbackEnv;
  client?: InterviewClient;
  store?: FeedbackStore;
  limiter?: typeof rateLimiter;
  now?: () => number;
}) {
  const { env, interview, interviewer } = options;
  const originOf = (request: Request) =>
    allowedOrigin(request, env, interview.origins?.(env));
  const limiter = options.limiter ?? rateLimiter;
  // Recheck repository privacy and current credentials for each upload/submission.
  const storage = () => options.store ?? createGithubStore(interview, env);
  const now = options.now ?? Date.now;
  let checked: { ready: Promise<boolean>; until: number } | undefined;
  const storageReady = () => {
    if (!checked || checked.until <= now()) {
      const entry = { ready: storage().ready().catch(() => false), until: now() + NOT_READY };
      void entry.ready.then((ready) => {
        entry.until = now() + (ready ? READY : NOT_READY);
      });
      checked = entry;
    }
    return checked.ready;
  };
  const interviewerOn = () => Boolean(interviewer && env.ANTHROPIC_API_KEY?.trim());
  async function protect(
    request: Request,
    kind: "turn" | "submit" | "audio",
    action: () => Promise<Response>,
    precheck: () => void = () => {},
  ): Promise<Response> {
    const origin = originOf(request);
    if (!origin)
      return json({ error: interview.wrongOrigin ?? "Feedback is available from the app's own pages only." }, 403);
    const headers = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Expose-Headers": "Retry-After",
      Vary: "Origin",
    };
    try {
      // Order: origin, then validation that needs no request body (content type, declared size,
      // submission id), then the allowance, then the body and the real work. Malformed requests
      // and the client's own doomed retries therefore never spend the allowance, while a body is
      // read only after the allowance is charged: validating it first would let anonymous callers
      // make the server buffer and parse up to 3 MB each with no limit at all.
      precheck();
      const wait = limiter(visitorOf(request), kind);
      if (wait !== undefined)
        return json(
          {
            error:
              "You've reached the feedback allowance. Please try again later, or download your feedback.",
            code: "rate_limited",
          },
          429,
          { ...headers, "Retry-After": String(Math.ceil(wait / 1000)) },
        );
      const response = await action();
      for (const [key, value] of Object.entries(headers)) response.headers.set(key, value);
      return response;
    } catch (error) {
      if (error instanceof FeedbackError)
        return json({ error: error.message, code: error.code }, error.status, {
          ...headers,
          ...(error.retryAfter !== undefined ? { "Retry-After": String(error.retryAfter) } : {}),
        });
      if (error instanceof z.ZodError || error instanceof SyntaxError || error instanceof TypeError)
        return json(
          {
            error: "The feedback request is not valid. Check the fields and try again.",
            code: "invalid",
          },
          400,
          headers,
        );
      return json(
        {
          error:
            "We couldn't save or process that feedback. Your feedback is still here. You can download a copy.",
          code: "upstream",
        },
        502,
        headers,
      );
    }
  }
  return {
    get(request?: Request) {
      const origin = request && originOf(request);
      return json(
        { hosted: interviewerOn() },
        200,
        origin ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" } : {},
      );
    },
    /** What is switched on. Sending counts only once the repository has answered as private. */
    async status(request: Request) {
      const origin = originOf(request);
      const headers: Record<string, string> = origin
        ? { "Access-Control-Allow-Origin": origin, Vary: "Origin" }
        : {};
      const wait = limiter(visitorOf(request), "status");
      if (wait !== undefined)
        return json({ error: "Too many requests.", code: "rate_limited" }, 429, {
          ...headers,
          "Retry-After": String(Math.ceil(wait / 1000)),
        });
      return json({ interviewer: interviewerOn(), sending: await storageReady() }, 200, headers);
    },
    options(request: Request) {
      const origin = originOf(request);
      return origin
        ? new Response(null, {
            status: 204,
            headers: {
              "Access-Control-Allow-Origin": origin,
              "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
              "Access-Control-Allow-Headers": "Content-Type",
              Vary: "Origin",
            },
          })
        : json({ error: "Origin not allowed." }, 403);
    },
    turn(request: Request) {
      return protect(
        request,
        "turn",
        async () => {
          const input = interview.validateTurn(
            JSON.parse(new TextDecoder().decode(await readBody(request, 240_000))),
          );
          const key = env.ANTHROPIC_API_KEY?.trim();
          if (!key || !interviewer)
            throw new FeedbackError(
              503,
              "The interviewer isn't switched on yet. You can still use the plain feedback form.",
            );
          let result: unknown;
          try {
            result = JSON.parse(
              await (options.client ?? anthropicClient(key)).complete(
                buildModelRequest(interview, interviewer, input, env.FEEDBACK_MODEL?.trim() || undefined),
              ),
            );
          } catch {
            throw new FeedbackError(
              502,
              "The interviewer couldn't reply. Your answer is still here. Try again or use the plain form.",
            );
          }
          const r = z
            .object({
              reply: z.string().min(1).max(4000),
              updates: z
                .array(z.object({ id: z.string(), value: z.string().max(4000) }).strict())
                .max(100),
              nextQuestionId: z.string(),
              done: z.boolean(),
            })
            .strict()
            .parse(result);
          const answers = interview.coerceUpdates(r.updates);
          const merged = interview.validateAnswers({ ...input.answers, ...answers });
          const question = r.nextQuestionId !== "none" ? interview.questionById(r.nextQuestionId) : undefined;
          if (r.nextQuestionId !== "none" && !question)
            throw new FeedbackError(
              502,
              "The interviewer returned an unknown question. Please use the plain form.",
            );
          const confirmed = confirmsReadBack(input.messages, input.answers.summary);
          if (confirmed) {
            // The model cannot swap the summary that was confirmed for another.
            merged.summary = input.answers.summary as string;
            merged.confirmed = "yes";
          } else delete merged.confirmed;
          const done = r.done && confirmed;
          if (!done && !question)
            throw new FeedbackError(
              502,
              "The interviewer couldn't choose a next question. Please use the plain form.",
            );
          let reply = r.reply;
          if (!done && question?.id === "confirmed") {
            if (!squash(merged.summary))
              throw new FeedbackError(
                502,
                "The interviewer couldn't read back your answers. Please use the plain form.",
              );
            reply = readBack(reply, merged.summary as string);
          }
          return json({ reply, answers: merged, ...(question ? { question } : {}), done });
        },
        () => {
          if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
            throw new FeedbackError(415, "Send JSON.");
          declaredSize(request, 240_000);
        },
      );
    },
    audio(request: Request) {
      return protect(
        request,
        "audio",
        async () => {
          const submissionId = submissionIdSchema.parse(
            new URL(request.url).searchParams.get("submissionId"),
          );
          const bytes = await readBody(request, MAX_AUDIO_BYTES);
          const file = new File([bytes as Uint8Array<ArrayBuffer>], "recording", {
            type: request.headers.get("content-type") ?? "",
          });
          const audio = await validateAudio(file);
          return json(await upstream(storage().upload(audio, submissionId)));
        },
        () => {
          submissionIdSchema.parse(new URL(request.url).searchParams.get("submissionId"));
          if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("audio/"))
            throw new FeedbackError(400, "Each recording must be an audio file of at most 3 MB.");
          declaredSize(request, MAX_AUDIO_BYTES);
        },
      );
    },
    submit(request: Request) {
      return protect(
        request,
        "submit",
        async () => {
          const data = z
            .object({
              submissionId: submissionIdSchema,
              record: z.unknown(),
              receipts: z.unknown(),
            })
            .strict()
            .parse(JSON.parse(new TextDecoder().decode(await readBody(request, 1_000_000))));
          const submission = interview.validateSubmission(data.record);
          const receipts = verifyReceipts(data.receipts, data.submissionId, env, interview);
          if (submission.transcript.some((m) => m.audio?.some((i) => i >= receipts.length)))
            throw new FeedbackError(
              400,
              "A recording is missing from the feedback.",
              undefined,
              "receipts_invalid",
            );
          return json(await upstream(storage().save(submission, receipts, data.submissionId)));
        },
        () => {
          if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
            throw new FeedbackError(415, "Send JSON feedback with recording receipts.");
          declaredSize(request, 1_000_000);
        },
      );
    },
  };
}
