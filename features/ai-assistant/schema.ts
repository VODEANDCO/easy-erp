import { z } from "zod";
import type { ReviewLevel } from "../inventory-analysis/calc.ts";
import type { AiFailureCode } from "../inventory-analysis/schema.ts";

/**
 * AI 비서 — 요청·응답 형식
 *
 * - 대화 내역은 브라우저 메모리에만 있고 DB 에 저장하지 않습니다. 질문할 때마다 최근 대화만 서버로 보냅니다.
 * - 브라우저가 보낸 값은 모두 신뢰하지 않습니다. 서버가 아래 규칙으로 다시 검사하고,
 *   숫자는 항상 서버가 최신 상품 데이터로 다시 계산합니다.
 */

export const ASSISTANT_LIMITS = {
  /** 질문 1개 최대 글자 수 */
  questionMax: 300,
  /** 이전 답변 1개 최대 글자 수 (서버로 다시 보낼 때) */
  answerMax: 1_200,
  /** 서버로 보내는 최근 메시지 수 (질문·답변 합계) */
  historyMax: 10,
  /** 서버로 보내는 대화 전체 최대 글자 수 */
  totalMax: 6_000,
  /** 후속 질문용으로 기억하는 상품 수 */
  focusMax: 10,
} as const;

/** 상품을 특정해야 하는 질문 유형 (상품을 다시 물어볼 때 기억해 두는 값) */
export const PENDING_INTENTS = ["shortage", "reason"] as const;
export type PendingIntent = (typeof PENDING_INTENTS)[number];

const messageSchema = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
});

/** 후속 질문 맥락: 직전 답변에서 언급한 상품 ID, 상품을 다시 물어본 질문 유형 */
const contextSchema = z.object({
  focusIds: z.array(z.string().max(64)).max(ASSISTANT_LIMITS.focusMax),
  pending: z.enum(PENDING_INTENTS).nullable(),
});

export const assistantRequestSchema = z.object({
  messages: z.array(messageSchema).min(1).max(ASSISTANT_LIMITS.historyMax),
  context: contextSchema,
});

export type AssistantMessage = z.infer<typeof messageSchema>;
export type AssistantContext = z.infer<typeof contextSchema>;
export type AssistantRequest = z.infer<typeof assistantRequestSchema>;

export const EMPTY_CONTEXT: AssistantContext = { focusIds: [], pending: null };

/** 답변과 함께 보여 주는 상품 카드 (숫자는 모두 서버 계산값) */
export type AssistantProduct = {
  id: string;
  name: string;
  level: ReviewLevel | "normal" | "inactive";
  stock: number;
  safety: number;
  shortage: number;
};

export type AssistantSource = "mock" | "openai";

export type AssistantReply =
  | {
      status: "answer";
      source: AssistantSource;
      text: string;
      products: AssistantProduct[];
      /** 상품을 특정할 수 없을 때: 고를 수 있는 상품 (누르면 상품명으로 다시 질문) */
      choices: Array<{ id: string; name: string }>;
      context: AssistantContext;
    }
  /** Mock 이 지원하지 않는 질문 → 지원 범위 안내 */
  | { status: "unsupported"; text: string; context: AssistantContext }
  /** 판매중 상품 0개 */
  | { status: "empty" }
  | { status: "failed"; code: AssistantErrorCode };

export type AssistantErrorCode = "INVALID_REQUEST" | "ACCESS_DENIED" | "LOAD_FAILED" | AiFailureCode;

/** 추천 질문 (화면 버튼 + Mock 지원 범위 안내에 사용) */
export const SUGGESTED_QUESTIONS = [
  "지금 우리 재고 상태 어때?",
  "현재 품절된 상품은 뭐야?",
  "재고가 부족한 상품 알려줘.",
  "어떤 상품부터 발주해야 해?",
  "이 상품은 몇 개 더 주문해야 해?",
  "왜 이 상품을 먼저 발주해야 해?",
] as const;
