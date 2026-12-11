import { z } from "zod";
import type { InventoryFacts, ReviewTarget } from "./calc.ts";

/**
 * AI 응답 형식 (OpenAI Structured Outputs 에 전달하는 스키마)
 * - Structured Outputs 규칙: 루트는 객체, 모든 필드 필수, 추가 필드 없음.
 * - 길이·번호 형식 등 세부 규칙은 API 호환성을 위해 여기 넣지 않고 validate.ts 에서 서버가 다시 검사합니다.
 */
export const PRIORITIES = ["high", "medium", "low"] as const;
export type Priority = (typeof PRIORITIES)[number];

export const aiWireSchema = z.object({
  summary: z.string(),
  items: z.array(
    z.object({
      ref: z.string(),
      priority: z.enum(PRIORITIES),
      reason: z.string(),
    }),
  ),
});

export type AiWireResponse = z.infer<typeof aiWireSchema>;

/** 서버 검증을 통과한 AI 결과 (실제 상품 ID 로 연결됨) */
export type VerifiedAiItem = { id: string; priority: Priority; reason: string };

export type AnalysisSource = "openai" | "mock";

/** 화면 실패 코드 */
export type AnalysisErrorCode =
  | "ACCESS_DENIED"
  | "LOAD_FAILED"
  | "AI_DISABLED"
  | "AI_NOT_CONFIGURED"
  | "AI_QUOTA_EXCEEDED"
  | "AI_CLIENT_LIMITED"
  | "AI_TOO_SOON"
  | "AI_QUOTA_CHECK_FAILED"
  | "AI_TIMEOUT"
  | "AI_AUTH_FAILED"
  | "AI_RATE_LIMITED"
  | "AI_UPSTREAM_ERROR"
  | "AI_INVALID_RESPONSE";

export type AiFailureCode = Exclude<AnalysisErrorCode, "ACCESS_DENIED" | "LOAD_FAILED">;

export type AnalysisListItem = ReviewTarget & {
  /** AI 우선순위·이유 (AI 에 보내지 않은 대상은 null) */
  ai: { priority: Priority; reason: string } | null;
};

export type InventoryAnalysisResult =
  /** 판매중 상품 0개 (AI 호출 안 함) */
  | { status: "empty"; facts: InventoryFacts }
  /** 검토 대상 0개 (AI 호출 안 함) */
  | { status: "no_targets"; facts: InventoryFacts }
  | {
      status: "success";
      facts: InventoryFacts;
      source: AnalysisSource;
      analyzedAt: string;
      summary: string;
      /** AI 우선순위 순서로 정렬된 검토 대상 (AI 에 보내지 않은 대상은 뒤에 ai: null) */
      items: AnalysisListItem[];
    }
  /** AI 단계 실패: 서버 계산 결과는 그대로 표시 */
  | { status: "ai_failed"; facts: InventoryFacts; code: AiFailureCode }
  /** 접근 거부·상품 조회 실패: 계산 결과 없음 */
  | { status: "failed"; code: "ACCESS_DENIED" | "LOAD_FAILED" };
