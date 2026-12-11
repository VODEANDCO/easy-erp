import { buildAiPayload, computeInventoryFacts, type AiPayload, type AnalysisProductRow } from "./calc.ts";
import type { AiConfig } from "./config.ts";
import { buildMockResponse } from "./mock.ts";
import type { QuotaResult } from "./quota.ts";
import type { AiFailureCode, InventoryAnalysisResult } from "./schema.ts";
import { mergeAnalysis, verifyAiResponse } from "./validate.ts";

/**
 * AI 재고 분석 처리 순서 (외부 의존은 주입 → 단위 테스트 가능)
 *   1. 서버 계산 (판매중 상품만)
 *   2. 상품 0개 / 검토 대상 0개 → AI 호출 없이 종료
 *   3. 모드 확인: off → 비활성화, misconfigured → 미설정
 *   4. openai: 사용량 확보(실패 시 호출 안 함) → OpenAI 호출 / mock: 모의 응답
 *   5. 응답 서버 검증 → 통과한 결과만 화면에 전달, 실패하면 서버 계산 결과 + 기본 안내
 */

export type AnalysisDeps = {
  config: AiConfig;
  /** openai 모드에서만 호출됩니다 */
  consumeQuota: () => Promise<QuotaResult>;
  requestAi: (
    payload: AiPayload,
    config: Extract<AiConfig, { mode: "openai" }>,
  ) => Promise<{ ok: true; raw: unknown } | { ok: false; code: AiFailureCode }>;
  now: () => Date;
};

export async function runInventoryAnalysis(
  rows: readonly AnalysisProductRow[],
  deps: AnalysisDeps,
): Promise<InventoryAnalysisResult> {
  const facts = computeInventoryFacts(rows);
  if (facts.counts.active === 0) return { status: "empty", facts };
  if (facts.targets.length === 0) return { status: "no_targets", facts };

  const { config } = deps;
  if (config.mode === "off") return { status: "ai_failed", facts, code: "AI_DISABLED" };
  if (config.mode === "misconfigured") return { status: "ai_failed", facts, code: "AI_NOT_CONFIGURED" };

  const input = buildAiPayload(facts);
  let raw: unknown;

  if (config.mode === "mock") {
    raw = buildMockResponse(input.payload);
  } else {
    const quota = await deps.consumeQuota();
    if (!quota.ok) return { status: "ai_failed", facts, code: quota.code };
    const response = await deps.requestAi(input.payload, config);
    if (!response.ok) return { status: "ai_failed", facts, code: response.code };
    raw = response.raw;
  }

  const verified = verifyAiResponse(raw, input);
  if (!verified.ok) {
    console.error("[inventory-analysis] AI 응답 검증 실패", { reason: verified.reason });
    return { status: "ai_failed", facts, code: "AI_INVALID_RESPONSE" };
  }

  return {
    status: "success",
    facts,
    source: config.mode,
    analyzedAt: deps.now().toISOString(),
    summary: verified.summary,
    items: mergeAnalysis(facts, verified.items),
  };
}
