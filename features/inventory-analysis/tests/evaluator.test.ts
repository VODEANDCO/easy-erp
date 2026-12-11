import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AiConfig } from "../config.ts";
import {
  EVALUATOR_SESSION_MS,
  createEvaluatorToken,
  evaluatorCodeMatches,
  resolveAiConfig,
  verifyEvaluatorToken,
} from "../evaluator.ts";

const SECRET = "k".repeat(32);
const NOW = new Date("2026-12-07T03:00:00Z");

describe("평가자 인증 토큰", () => {
  test("발급 직후 유효, 만료 시각 = 24시간 뒤, 코드는 토큰에 없음", () => {
    const { token, expiresAt } = createEvaluatorToken(SECRET, NOW);
    assert.equal(expiresAt, NOW.getTime() + EVALUATOR_SESSION_MS);
    assert.equal(verifyEvaluatorToken(SECRET, token, NOW), expiresAt);
    assert.match(token, /^\d{13}\.[0-9a-f]{64}$/);
  });

  test("만료 후 거부", () => {
    const { token } = createEvaluatorToken(SECRET, NOW);
    assert.equal(verifyEvaluatorToken(SECRET, token, new Date(NOW.getTime() + EVALUATOR_SESSION_MS)), null);
  });

  test("만료 시각 조작·서명 위조·다른 비밀값·형식 오류 → 거부", () => {
    const { token, expiresAt } = createEvaluatorToken(SECRET, NOW);
    const [, sig] = token.split(".");
    assert.equal(verifyEvaluatorToken(SECRET, `${expiresAt + 60_000}.${sig}`, NOW), null, "만료 연장 시도");
    assert.equal(verifyEvaluatorToken(SECRET, `${expiresAt}.${"0".repeat(64)}`, NOW), null, "서명 위조");
    assert.equal(verifyEvaluatorToken("z".repeat(32), token, NOW), null, "다른 비밀값");
    for (const bad of [undefined, "", "abc", `${expiresAt}`, `${expiresAt}.${sig}x`, "9".repeat(200)]) {
      assert.equal(verifyEvaluatorToken(SECRET, bad, NOW), null);
    }
  });

  test("세션 길이보다 먼 미래 만료(직접 만든 토큰) → 거부", () => {
    const { token } = createEvaluatorToken(SECRET, new Date(NOW.getTime() + 7 * EVALUATOR_SESSION_MS));
    assert.equal(verifyEvaluatorToken(SECRET, token, NOW), null);
  });
});

describe("접근 코드 비교", () => {
  test("일치·불일치·앞부분만 일치·빈 값", () => {
    assert.equal(evaluatorCodeMatches("evaluator-code-0001", "evaluator-code-0001"), true);
    assert.equal(evaluatorCodeMatches("evaluator-code-0002", "evaluator-code-0001"), false);
    assert.equal(evaluatorCodeMatches("evaluator", "evaluator-code-0001"), false);
    assert.equal(evaluatorCodeMatches("", "evaluator-code-0001"), false);
  });
});

describe("실제 AI 사용 여부", () => {
  const openai: AiConfig = {
    mode: "openai",
    apiKey: "x".repeat(20),
    model: "gpt-6-luna",
    clientKeySecret: SECRET,
    dailyLimit: 30,
    evaluatorCode: "e".repeat(16),
  };
  test("openai + 평가자 미인증 → mock (OpenAI 호출 없음)", () => {
    assert.deepEqual(resolveAiConfig(openai, false), { mode: "mock" });
  });
  test("openai + 평가자 인증 → openai", () => {
    assert.equal(resolveAiConfig(openai, true).mode, "openai");
  });
  test("mock·off·misconfigured 는 그대로", () => {
    for (const mode of ["mock", "off", "misconfigured"] as const) {
      assert.deepEqual(resolveAiConfig({ mode }, true), { mode });
    }
  });
});
