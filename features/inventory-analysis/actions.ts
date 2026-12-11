"use server";

import { cookies, headers } from "next/headers";
import { listProductsForAnalysis } from "@/features/products/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAiConfig } from "./config.ts";
import {
  EVALUATOR_CODE_INPUT_MAX,
  EVALUATOR_COOKIE,
  EVALUATOR_SESSION_MS,
  createEvaluatorToken,
  evaluatorCodeMatches,
  resolveAiConfig,
  verifyEvaluatorToken,
} from "./evaluator.ts";
import { requestAiReview } from "./openai.ts";
import {
  clientHash,
  clientIpFrom,
  consumeAiQuota,
  consumeCodeAttempt,
  isVercelRuntime,
  type AttemptRpc,
  type QuotaRpc,
} from "./quota.ts";
import type { InventoryAnalysisResult } from "./schema.ts";
import { runInventoryAnalysis } from "./service.ts";

/** 요청자 익명 키 (Vercel 의 x-real-ip 만 사용, 그 외 환경은 "unknown") */
async function requesterHash(secret: string, now: Date): Promise<string> {
  const h = await headers();
  return clientHash(secret, clientIpFrom(h.get("x-real-ip"), isVercelRuntime(process.env)), now);
}

/**
 * AI 재고 분석 Server Action (입력 없음: 버튼만)
 * - 상품 데이터를 바꾸지 않습니다. (조회 + 계산 + AI 요약만)
 * - 접근 확인은 기존 상품 조회와 같습니다 (getBusinessAccess, fail-closed).
 * - 실제 AI(openai)는 평가자 인증 쿠키를 서버에서 다시 확인한 경우에만 호출하고, 아니면 예시 응답(mock)을 씁니다.
 * - Server Action 은 누구나 직접 호출할 수 있으므로 횟수 제한은 서버(DB 함수)에서 합니다.
 */
export async function analyzeInventory(): Promise<InventoryAnalysisResult> {
  let rows;
  try {
    const query = await listProductsForAnalysis();
    if (!query.ok) return { status: "failed", code: "ACCESS_DENIED" };
    rows = query.data;
  } catch {
    // 원인은 listProductsForAnalysis 가 서버 로그에 남깁니다.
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

  return runInventoryAnalysis(rows, {
    config,
    now: () => now,
    consumeQuota: async () => {
      if (config.mode !== "openai") return { ok: false, code: "AI_QUOTA_CHECK_FAILED" };
      const rpc: QuotaRpc = (args) => Promise.resolve(createAdminClient().rpc("consume_ai_quota", args));
      return consumeAiQuota(rpc, await requesterHash(config.clientKeySecret, now), config.dailyLimit);
    },
    requestAi: (payload, openaiConfig) =>
      requestAiReview(payload, { apiKey: openaiConfig.apiKey, model: openaiConfig.model }),
  });
}

export type EvaluatorUnlockState =
  | { ok: true; unlockedUntil: number }
  | { ok: false; message: string }
  | null;

/**
 * 평가자 접근 코드 확인 Server Action
 * 순서: 실제 AI 설정 확인 → 입력 형식 → 시도 횟수 1회 확보(DB, 실패 시 확인 안 함) → 서버에서 코드 비교 → 서명 쿠키 발급
 * 코드·입력값은 로그에 남기지 않습니다.
 */
export async function unlockEvaluatorAccess(
  _prev: EvaluatorUnlockState,
  formData: FormData,
): Promise<EvaluatorUnlockState> {
  const config = readAiConfig(process.env);
  if (config.mode !== "openai") {
    return { ok: false, message: "지금은 실제 AI 분석이 꺼져 있어요. 예시 응답으로 체험할 수 있어요." };
  }

  const raw = formData.get("code");
  const code = typeof raw === "string" ? raw.trim() : "";
  if (!code || code.length > EVALUATOR_CODE_INPUT_MAX) {
    return { ok: false, message: "접근 코드를 입력해 주세요." };
  }

  const now = new Date();
  const rpc: AttemptRpc = (args) => Promise.resolve(createAdminClient().rpc("consume_evaluator_attempt", args));
  const attempt = await consumeCodeAttempt(rpc, await requesterHash(config.clientKeySecret, now));
  if (!attempt.ok) {
    return {
      ok: false,
      message:
        attempt.reason === "ATTEMPT_LIMIT"
          ? "오늘 코드 입력 가능 횟수를 모두 사용했어요. 내일 다시 시도해 주세요."
          : "지금은 코드를 확인할 수 없어요. 잠시 후 다시 시도해 주세요.",
    };
  }

  if (!evaluatorCodeMatches(code, config.evaluatorCode)) {
    return { ok: false, message: "접근 코드가 올바르지 않아요." };
  }

  const { token, expiresAt } = createEvaluatorToken(config.clientKeySecret, now);
  (await cookies()).set(EVALUATOR_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(EVALUATOR_SESSION_MS / 1000),
  });
  return { ok: true, unlockedUntil: expiresAt };
}
