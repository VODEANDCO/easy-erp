import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { AiConfig } from "../config.ts";
import { buildMockResponse } from "../mock.ts";
import type { QuotaResult } from "../quota.ts";
import type { AiFailureCode } from "../schema.ts";
import { runInventoryAnalysis, type AnalysisDeps } from "../service.ts";
import { row } from "./fixtures.ts";

const OPENAI: AiConfig = {
  mode: "openai",
  apiKey: "test-key-not-real-000000",
  model: "gpt-6-luna",
  clientKeySecret: "x".repeat(32),
  dailyLimit: 30,
  evaluatorCode: "e".repeat(16),
};

function deps(overrides: Partial<AnalysisDeps> = {}) {
  const calls: string[] = [];
  const d: AnalysisDeps = {
    config: OPENAI,
    now: () => new Date("2026-12-07T03:00:00Z"),
    consumeQuota: async () => {
      calls.push("quota");
      return { ok: true };
    },
    requestAi: async (payload) => {
      calls.push("ai");
      return { ok: true, raw: buildMockResponse(payload) };
    },
    ...overrides,
  };
  return { d, calls };
}

const targets = () => [row({ stock: 0, safety: 5 }), row({ stock: 2, safety: 5 }), row({ stock: 9, safety: 5 })];

describe("AI 호출이 필요 없는 경우", () => {
  test("상품 0개 → empty, 사용량·AI 호출 0회", async () => {
    const { d, calls } = deps();
    const result = await runInventoryAnalysis([], d);
    assert.equal(result.status, "empty");
    assert.deepEqual(calls, []);
  });

  test("판매중지 상품만 → empty", async () => {
    const { d, calls } = deps();
    const result = await runInventoryAnalysis([row({ stock: 0, safety: 5, status: "inactive" })], d);
    assert.equal(result.status, "empty");
    assert.deepEqual(calls, []);
  });

  test("검토 대상 0개 → no_targets, 호출 0회", async () => {
    const { d, calls } = deps();
    const result = await runInventoryAnalysis([row({ stock: 9, safety: 5 })], d);
    assert.equal(result.status, "no_targets");
    assert.deepEqual(calls, []);
  });
});

describe("설정", () => {
  test("AI 기능 비활성화 → AI_DISABLED, 서버 계산 결과 유지, 호출 0회", async () => {
    const { d, calls } = deps({ config: { mode: "off" } });
    const result = await runInventoryAnalysis(targets(), d);
    assert.equal(result.status, "ai_failed");
    if (result.status !== "ai_failed") return;
    assert.equal(result.code, "AI_DISABLED");
    assert.equal(result.facts.targets.length, 2);
    assert.deepEqual(calls, []);
  });

  test("API 키 미설정 등 → AI_NOT_CONFIGURED, 호출 0회", async () => {
    const { d, calls } = deps({ config: { mode: "misconfigured" } });
    const result = await runInventoryAnalysis(targets(), d);
    assert.equal(result.status === "ai_failed" && result.code, "AI_NOT_CONFIGURED");
    assert.deepEqual(calls, []);
  });

  test("모의 모드 → 예시 응답(source: mock), 사용량·OpenAI 호출 0회", async () => {
    const { d, calls } = deps({ config: { mode: "mock" } });
    const result = await runInventoryAnalysis(targets(), d);
    assert.equal(result.status, "success");
    if (result.status !== "success") return;
    assert.equal(result.source, "mock");
    assert.equal(result.items.length, 2);
    assert.deepEqual(calls, []);
  });
});

describe("OpenAI 모드", () => {
  test("정상: 사용량 확보 → AI 호출 순서, source: openai", async () => {
    const { d, calls } = deps();
    const result = await runInventoryAnalysis(targets(), d);
    assert.equal(result.status, "success");
    if (result.status !== "success") return;
    assert.equal(result.source, "openai");
    assert.deepEqual(calls, ["quota", "ai"]);
  });

  for (const code of ["AI_QUOTA_EXCEEDED", "AI_CLIENT_LIMITED", "AI_TOO_SOON", "AI_QUOTA_CHECK_FAILED"] as const) {
    test(`사용량 ${code} → AI 호출 0회`, async () => {
      const { d, calls } = deps({
        consumeQuota: async (): Promise<QuotaResult> => {
          calls.push("quota");
          return { ok: false, code };
        },
      });
      const result = await runInventoryAnalysis(targets(), d);
      assert.equal(result.status === "ai_failed" && result.code, code);
      assert.deepEqual(calls, ["quota"]);
    });
  }

  for (const code of ["AI_TIMEOUT", "AI_AUTH_FAILED", "AI_RATE_LIMITED", "AI_UPSTREAM_ERROR", "AI_INVALID_RESPONSE"] as const) {
    test(`AI 호출 실패 ${code} → 서버 계산 결과 유지, 재시도 없음`, async () => {
      const { d, calls } = deps({
        requestAi: async () => {
          calls.push("ai");
          return { ok: false, code: code as AiFailureCode };
        },
      });
      const result = await runInventoryAnalysis(targets(), d);
      assert.equal(result.status, "ai_failed");
      if (result.status !== "ai_failed") return;
      assert.equal(result.code, code);
      assert.equal(result.facts.targets.length, 2);
      assert.deepEqual(calls, ["quota", "ai"]);
    });
  }

  test("검증 실패한 응답 → AI_INVALID_RESPONSE, AI 문장 표시 안 함", async () => {
    const { d } = deps({ requestAi: async () => ({ ok: true, raw: { summary: "하루 100개 팔려요.", items: [] } }) });
    const result = await runInventoryAnalysis(targets(), d);
    assert.equal(result.status, "ai_failed");
    assert.ok(!JSON.stringify(result).includes("하루 100개"));
  });

  test("동시 요청 40개 + 원자적 사용량(상한 30) → AI 호출 정확히 30회", async () => {
    let used = 0;
    let aiCalls = 0;
    const { d } = deps({
      // DB 함수의 "확인 + 증가를 한 번에" 동작을 흉내 냄 (실제 DB 원자성은 SQL 실행 후 별도 검증)
      consumeQuota: async () => {
        await new Promise((r) => setTimeout(r, Math.random() * 5));
        if (used >= 30) return { ok: false, code: "AI_QUOTA_EXCEEDED" };
        used += 1;
        return { ok: true };
      },
      requestAi: async (payload) => {
        aiCalls += 1;
        return { ok: true, raw: buildMockResponse(payload) };
      },
    });
    const results = await Promise.all(Array.from({ length: 40 }, () => runInventoryAnalysis(targets(), d)));
    assert.equal(aiCalls, 30);
    assert.equal(results.filter((r) => r.status === "success").length, 30);
    assert.equal(results.filter((r) => r.status === "ai_failed" && r.code === "AI_QUOTA_EXCEEDED").length, 10);
  });
});
