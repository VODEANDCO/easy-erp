"use server";

import { cookies, headers } from "next/headers";
import { listProductsForAnalysis } from "@/features/products/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAiConfig } from "../inventory-analysis/config.ts";
import { EVALUATOR_COOKIE, resolveAiConfig, verifyEvaluatorToken } from "../inventory-analysis/evaluator.ts";
import { clientHash, clientIpFrom, consumeAiQuota, isVercelRuntime, type QuotaRpc } from "../inventory-analysis/quota.ts";
import { requestAssistantReply } from "./openai.ts";
import type { AssistantReply } from "./schema.ts";
import { parseAssistantRequest, runAssistant } from "./service.ts";

/**
 * AI 비서 Server Action (읽기 전용: 상품 조회 + 계산 + 답변. 등록·수정·삭제 없음)
 * - 요청 내용(질문·대화 내역)은 신뢰하지 않고 서버에서 형식·길이를 다시 검사합니다.
 * - 질문할 때마다 최신 상품 데이터를 조회합니다. 접근 확인은 기존 상품 조회와 같습니다 (fail-closed).
 * - 실제 AI(openai)는 기존 AI 재고 분석과 같은 조건: 평가자 인증 쿠키 재확인 + DB 사용량 확보 후에만 호출.
 * - 대화 내역은 저장하지 않습니다.
 */
export async function askAssistant(request: unknown): Promise<AssistantReply> {
  // 형식이 틀린 요청은 상품을 조회하기 전에 거부합니다.
  if (!parseAssistantRequest(request)) return { status: "failed", code: "INVALID_REQUEST" };

  let rows;
  try {
    const query = await listProductsForAnalysis();
    if (!query.ok) return { status: "failed", code: "ACCESS_DENIED" };
    rows = query.data;
  } catch {
    return { status: "failed", code: "LOAD_FAILED" };
  }

  const now = new Date();
  const baseConfig = readAiConfig(process.env);
  let evaluatorVerified = false;
  if (baseConfig.mode === "openai") {
    const token = (await cookies()).get(EVALUATOR_COOKIE)?.value;
    evaluatorVerified = verifyEvaluatorToken(baseConfig.clientKeySecret, token, now) !== null;
  }
  const config = resolveAiConfig(baseConfig, evaluatorVerified);

  return runAssistant(rows, request, {
    config,
    consumeQuota: async () => {
      if (config.mode !== "openai") return { ok: false, code: "AI_QUOTA_CHECK_FAILED" };
      const h = await headers();
      const hash = clientHash(config.clientKeySecret, clientIpFrom(h.get("x-real-ip"), isVercelRuntime(process.env)), now);
      const rpc: QuotaRpc = (args) => Promise.resolve(createAdminClient().rpc("consume_ai_quota", args));
      return consumeAiQuota(rpc, hash, config.dailyLimit);
    },
    requestAi: (input, openaiConfig) =>
      requestAssistantReply(input, { apiKey: openaiConfig.apiKey, model: openaiConfig.model }),
  });
}
