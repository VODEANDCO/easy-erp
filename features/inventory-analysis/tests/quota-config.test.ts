import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { readAiConfig } from "../config.ts";
import { clientHash, clientIpFrom, consumeAiQuota, consumeCodeAttempt, isVercelRuntime, kstDate, type QuotaRpc } from "../quota.ts";

const KEY = "sk-test-not-real-0000000000";
const SECRET = "s".repeat(32);
const CODE = "evaluator-code-0001";

describe("설정 읽기 (fail-closed)", () => {
  test("모드 미설정·오타·대문자 → off", () => {
    for (const mode of [undefined, "", "OPENAI", "true", " openai"]) {
      assert.deepEqual(readAiConfig({ AI_ANALYSIS_MODE: mode }), { mode: "off" });
    }
  });
  test("mock", () => assert.deepEqual(readAiConfig({ AI_ANALYSIS_MODE: "mock" }), { mode: "mock" }));
  test("openai + 키 없음 → misconfigured", () => {
    assert.deepEqual(readAiConfig({ AI_ANALYSIS_MODE: "openai", AI_CLIENT_KEY_SECRET: SECRET, AI_EVALUATOR_CODE: CODE }), { mode: "misconfigured" });
  });
  test("openai + 평가자 코드 없음·16자 미만 → misconfigured", () => {
    for (const code of [undefined, "short-code"]) {
      assert.equal(readAiConfig({ AI_ANALYSIS_MODE: "openai", OPENAI_API_KEY: KEY, AI_CLIENT_KEY_SECRET: SECRET, AI_EVALUATOR_CODE: code }).mode, "misconfigured");
    }
  });
  test("openai + 익명 키 비밀값 없음 → misconfigured", () => {
    assert.deepEqual(readAiConfig({ AI_ANALYSIS_MODE: "openai", OPENAI_API_KEY: KEY }), { mode: "misconfigured" });
  });
  test("하루 상한 30 초과·0·소수 → misconfigured", () => {
    for (const limit of ["31", "0", "2.5", "abc"]) {
      const c = readAiConfig({ AI_ANALYSIS_MODE: "openai", OPENAI_API_KEY: KEY, AI_CLIENT_KEY_SECRET: SECRET, AI_EVALUATOR_CODE: CODE, AI_DAILY_LIMIT: limit });
      assert.equal(c.mode, "misconfigured");
    }
  });
  test("정상 → 기본 모델 gpt-6-luna, 상한 30, 모델은 환경 변수로 교체", () => {
    const c = readAiConfig({ AI_ANALYSIS_MODE: "openai", OPENAI_API_KEY: KEY, AI_CLIENT_KEY_SECRET: SECRET, AI_EVALUATOR_CODE: CODE });
    assert.equal(c.mode === "openai" && c.model, "gpt-6-luna");
    assert.equal(c.mode === "openai" && c.dailyLimit, 30);
    const c2 = readAiConfig({ AI_ANALYSIS_MODE: "openai", OPENAI_API_KEY: KEY, AI_CLIENT_KEY_SECRET: SECRET, AI_EVALUATOR_CODE: CODE, OPENAI_MODEL: "gpt-5.6-luna" });
    assert.equal(c2.mode === "openai" && c2.model, "gpt-5.6-luna");
  });
});

describe("사용량 확보", () => {
  const rpcReturning = (data: unknown, error: { code?: string } | null = null): QuotaRpc => async () => ({ data, error });

  test("결과 매핑", async () => {
    assert.deepEqual(await consumeAiQuota(rpcReturning("OK"), "h", 30), { ok: true });
    assert.deepEqual(await consumeAiQuota(rpcReturning("DAILY_LIMIT"), "h", 30), { ok: false, code: "AI_QUOTA_EXCEEDED" });
    assert.deepEqual(await consumeAiQuota(rpcReturning("CLIENT_LIMIT"), "h", 30), { ok: false, code: "AI_CLIENT_LIMITED" });
    assert.deepEqual(await consumeAiQuota(rpcReturning("TOO_SOON"), "h", 30), { ok: false, code: "AI_TOO_SOON" });
  });

  test("DB 오류·예외·이상한 응답 → 호출 차단(AI_QUOTA_CHECK_FAILED)", async () => {
    const failed = { ok: false, code: "AI_QUOTA_CHECK_FAILED" };
    assert.deepEqual(await consumeAiQuota(rpcReturning(null, { code: "PGRST202" }), "h", 30), failed);
    assert.deepEqual(await consumeAiQuota(async () => { throw new Error("network"); }, "h", 30), failed);
    assert.deepEqual(await consumeAiQuota(rpcReturning(true), "h", 30), failed);
    assert.deepEqual(await consumeAiQuota(rpcReturning("ok"), "h", 30), failed);
  });

  test("DB 함수에 상한 값 전달", async () => {
    let args: Parameters<QuotaRpc>[0] | null = null;
    await consumeAiQuota(async (a) => { args = a; return { data: "OK", error: null }; }, "h".repeat(64), 30);
    assert.deepEqual(args, { p_client_hash: "h".repeat(64), p_daily_limit: 30 }, "상한은 전체 상한만 전달 (요청자 5회·30초는 DB 고정값)");
  });
});

describe("요청자 익명 키", () => {
  test("한국 시간 기준 날짜 (UTC 15:00 = 다음 날 0시)", () => {
    assert.equal(kstDate(new Date("2026-12-07T14:59:59Z")), "2026-12-07");
    assert.equal(kstDate(new Date("2026-12-07T15:00:00Z")), "2026-12-08");
  });
  test("64자리 16진수, IP 원문 미포함, 날짜가 바뀌면 다른 키", () => {
    const d1 = new Date("2026-12-07T03:00:00Z");
    const h1 = clientHash(SECRET, "203.0.113.7", d1);
    assert.match(h1, /^[0-9a-f]{64}$/);
    assert.ok(!h1.includes("203"));
    assert.equal(clientHash(SECRET, "203.0.113.7", d1), h1);
    assert.notEqual(clientHash(SECRET, "203.0.113.7", new Date("2026-12-08T03:00:00Z")), h1);
    assert.notEqual(clientHash(SECRET, "203.0.113.8", d1), h1);
  });
  test("IP: Vercel 에서만 x-real-ip 사용, 그 외 환경은 헤더를 믿지 않음", () => {
    assert.equal(clientIpFrom("203.0.113.7", true), "203.0.113.7");
    assert.equal(clientIpFrom("2001:db8::1", true), "2001:db8::1");
    assert.equal(clientIpFrom("203.0.113.7", false), null, "로컬 등: 조작 가능한 헤더 무시");
    assert.equal(clientIpFrom("203.0.113.7, 10.0.0.1", true), null, "목록 형식은 거부");
    assert.equal(clientIpFrom("<script>", true), null);
    assert.equal(clientIpFrom(null, true), null);
  });
  test("Vercel 판별은 VERCEL=1 일 때만", () => {
    assert.equal(isVercelRuntime({ VERCEL: "1" }), true);
    for (const v of [undefined, "", "true", "0"]) assert.equal(isVercelRuntime({ VERCEL: v }), false);
  });
});

describe("평가자 코드 시도 횟수", () => {
  test("결과 매핑, 실패는 모두 확인 차단", async () => {
    assert.deepEqual(await consumeCodeAttempt(async () => ({ data: "OK", error: null }), "h"), { ok: true });
    assert.deepEqual(await consumeCodeAttempt(async () => ({ data: "ATTEMPT_LIMIT", error: null }), "h"), { ok: false, reason: "ATTEMPT_LIMIT" });
    assert.deepEqual(await consumeCodeAttempt(async () => ({ data: null, error: { code: "42883" } }), "h"), { ok: false, reason: "CHECK_FAILED" });
    assert.deepEqual(await consumeCodeAttempt(async () => { throw new Error("x"); }, "h"), { ok: false, reason: "CHECK_FAILED" });
    assert.deepEqual(await consumeCodeAttempt(async () => ({ data: "ok", error: null }), "h"), { ok: false, reason: "CHECK_FAILED" });
  });
});
