import { expect, it } from "vitest";
import { receiptSecretConfigured, signReceipt, verifyReceipts } from "../../src/collect/receipts.ts";

const env = {
  FEEDBACK_GITHUB_TOKEN: "token",
  FEEDBACK_GITHUB_REPO: "private/feedback",
  FEEDBACK_RECEIPT_SECRET: "receipt-secret",
};
const submissionId = "11111111-1111-4111-8111-111111111111";
const otherId = "22222222-2222-4222-8222-222222222222";
const now = 1_800_000_000_000;
const receipt = signReceipt(
  { submissionId, sha: "a".repeat(40), size: 100, ext: "webm" },
  env, { name: "invented" },
  now,
);
it("authenticates the SHA, size, extension and two-hour expiry, rejecting duplicates and unknown blobs", () => {
  expect(Object.keys(receipt)).toEqual(["submissionId", "sha", "size", "ext", "sig"]);
  expect(verifyReceipts([receipt], submissionId, env, { name: "invented" }, now)).toEqual([receipt]);
  for (const changed of [
    { ...receipt, sha: "b".repeat(40) },
    { ...receipt, size: 101 },
    { ...receipt, ext: "ogg" },
    { ...receipt, sig: `1800007200001.${receipt.sig.split(".")[1]}` },
    { ...receipt, sig: "bad" },
    { ...receipt, sha: "unknown" },
    { ...receipt, extra: "no" },
  ])
    expect(() => verifyReceipts([changed], submissionId, env, { name: "invented" }, now)).toThrow();
  expect(() => verifyReceipts([receipt, receipt], submissionId, env, { name: "invented" }, now)).toThrow();
  expect(() => verifyReceipts([receipt], submissionId, env, { name: "invented" }, now + 2 * 60 * 60 * 1000)).toThrow();
  expect(() =>
    verifyReceipts([receipt], submissionId, { ...env, FEEDBACK_RECEIPT_SECRET: "other" }, { name: "invented" }, now),
  ).toThrow();
  expect(() =>
    verifyReceipts([receipt], submissionId, { ...env, FEEDBACK_GITHUB_REPO: "other/repo" }, { name: "invented" }, now),
  ).toThrow();
});
it("never falls back to the GitHub token as a signing key", () => {
  const tokenOnly = { FEEDBACK_GITHUB_TOKEN: "token", FEEDBACK_GITHUB_REPO: "private/feedback" };
  const blob = { submissionId, sha: "a".repeat(40), size: 100, ext: "webm" as const };
  for (const unset of [tokenOnly, { ...tokenOnly, FEEDBACK_RECEIPT_SECRET: "   " }]) {
    expect(() => signReceipt(blob, unset, { name: "invented" }, now)).toThrow(
      expect.objectContaining({ status: 503, code: "unavailable" }),
    );
    expect(() => verifyReceipts([receipt], submissionId, unset, { name: "invented" }, now)).toThrow(
      expect.objectContaining({ status: 503 }),
    );
  }
  expect(receiptSecretConfigured(tokenOnly, { name: "invented" })).toBe(false);
  expect(receiptSecretConfigured(env, { name: "invented" })).toBe(true);
});
it("reports receipt failures with a machine-readable code", () => {
  expect(() => verifyReceipts([receipt], otherId, env, { name: "invented" }, now)).toThrow(
    expect.objectContaining({ status: 400, code: "receipts_invalid" }),
  );
});
it("supports an explicit receipt secret across token rotation", () => {
  const secretEnv = { ...env, FEEDBACK_RECEIPT_SECRET: "receipt-secret" };
  const signed = signReceipt(
    { submissionId, sha: "b".repeat(40), size: 100, ext: "m4a" },
    secretEnv, { name: "invented" },
    now,
  );
  expect(
    verifyReceipts([signed], submissionId, { ...secretEnv, FEEDBACK_GITHUB_TOKEN: "rotated" }, { name: "invented" }, now),
  ).toEqual([signed]);
});

it("binds each receipt to the interview and authenticates its submission id", () => {
  expect(() => verifyReceipts([receipt], otherId, env, { name: "invented" }, now)).toThrow();
  expect(() =>
    verifyReceipts([{ ...receipt, submissionId: otherId }], otherId, env, { name: "invented" }, now),
  ).toThrow();
});

it("signs with the GitHub token only for a project that chose it", () => {
  const onlyToken = { FEEDBACK_GITHUB_TOKEN: "t", FEEDBACK_GITHUB_REPO: "a/b" };
  const signer = { name: "invented", receiptsFromToken: true };
  const { sig: _sig, ...blob } = receipt;
  const signed = signReceipt(blob, onlyToken, signer, now);
  expect(verifyReceipts([signed], submissionId, onlyToken, signer, now)).toEqual([signed]);
  expect(() => signReceipt(blob, onlyToken, { name: "invented" }, now)).toThrow();
});
