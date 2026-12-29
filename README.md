# feedback-loop

Collects feedback about an app, turns it into numbered requirements that can be traced, and says which changes may rest on tests alone and which need a person. Each part works without the others, so a project takes what fits and keeps its own version of the rest.

| Import | What it is | Needs |
| --- | --- | --- |
| `@jeswr/feedback-loop` | The note: making it, checking it, taking it back | Nothing; runs in a browser |
| `@jeswr/feedback-loop/react` | `useFeedback`: all a feedback form does, and nothing about how it looks | React |
| `@jeswr/feedback-loop/requirements` | The list, the counting and what may happen next | |
| `@jeswr/feedback-loop/gate` | Reads a change and says whether a person has to | `vite` |
| `@jeswr/feedback-loop/conversation` | Feedback caught in a conversation: noticing it, showing exactly what would be shared, asking, and reading a clear yes. The project passes in its own safety check, which always goes first | |
| `@jeswr/feedback-loop/rules` | The type for what a project decides for itself | |
| `@jeswr/feedback-loop/interview` | The interview's questions and checks, for the page that asks them | Runs in a browser |
| `@jeswr/feedback-loop/collect` | A feedback interview: checked answers, a model as interviewer, voice recordings, and storage in a private GitHub repository | A server; `@anthropic-ai/sdk` for the interviewer |

## Notes and requirements

The `feedback` command needs both optional peers (`npm install -D tsx@^4.23.15 vite@^8.4.6`). If you import `@jeswr/feedback-loop/gate` directly, you only need `vite`. The `./interview`, `./collect` and `./conversation` imports work without either tool.

Put the project's rules in `feedback.config.ts` at the top of its repository and run `npx feedback` for the commands. `test/rules.ts` is a complete example, for an invented library. This part sends nothing and has no address to send to: the project passes in what happens to a finished note.

## The interview

```ts
import { createFeedbackHandlers, defineInterview, WIRE_RULES } from "@jeswr/feedback-loop/collect";

const interview = defineInterview({ name, title, questions, pathways, metadata, sections });
const handlers = createFeedbackHandlers({ interview, interviewer: { model, prompt }, env: process.env });
// handlers.status, .turn, .audio, .submit and .options each take a Request and return a Response
```

`test/collect/interview.ts` is a complete example. The question list decides what answers are accepted: a model's answer that does not fit its question is dropped, and an interview is finished only after the person's own yes to the summary they were shown, word for word. `handlers.status` says whether the interviewer and sending are switched on.

| Variable | What it does |
| --- | --- |
| `ANTHROPIC_API_KEY` | Turns the interviewer on |
| `FEEDBACK_MODEL` | Replaces the interview's model |
| `FEEDBACK_GITHUB_REPO`, `FEEDBACK_GITHUB_TOKEN` | Where submissions go. The repository must be private, and this is checked before every write |
| `FEEDBACK_RECEIPT_SECRET` | Signs recordings between upload and submission. Nothing is stored without it, unless the interview sets `receiptsFromToken` |
| `FEEDBACK_ALLOWED_ORIGINS` | The pages that may send feedback, instead of the interview's own list |

Limits on requests are counted in memory, per server. The visitor's address comes from `x-real-ip` or `x-forwarded-for`, so the server must sit behind a proxy that sets them.

Every project uses its own repository and secrets. Receipts are tied to the interview's `name`, so one project's are refused by another even if they share both.

## Where it comes from

The notes and requirements are adapted from [Concord](https://github.com/standards-concord/standards-concord). The interview is from the Solid App Suite, `apps/suite/src/feedback` in [solid-sdk](https://github.com/jeswr/solid-sdk), with the questions, wording and addresses taken out. The read-back check and the status come from the feedback page of [solid-mortgage](https://github.com/jeswr/solid-mortgage). All are MIT licensed, as is this.
