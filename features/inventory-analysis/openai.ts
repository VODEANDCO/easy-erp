import "server-only";
import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type { AiPayload } from "./calc.ts";
import { OPENAI_REQUEST } from "./config.ts";
import { INVENTORY_INSTRUCTIONS, buildUserInput } from "./prompt.ts";
import { aiWireSchema, type AiFailureCode } from "./schema.ts";

/**
 * OpenAI 호출 (서버 전용)
 * - 공식 SDK, Responses API + Structured Outputs(zodTextFormat)
 * - 자동 재시도 끔(maxRetries 0), 시간 제한 20초, 출력 토큰 상한(추론 토큰 포함), store: false
 * - baseURL 을 명시해 OPENAI_BASE_URL 환경 변수로 키가 다른 주소로 전송되지 않게 합니다. (테스트에서만 주입)
 * - 로그: 실패 코드·HTTP 상태·요청 ID·소요 시간만. 키·지시문·상품명·응답 원문은 남기지 않습니다.
 */

export const OPENAI_BASE_URL = "https://api.openai.com/v1";

export type AiRequestOptions = {
  apiKey: string;
  model: string;
  /** 테스트 전용 */
  baseURL?: string;
  timeoutMs?: number;
};

export type AiRequestResult =
  | { ok: true; raw: unknown; requestId: string | null }
  | { ok: false; code: Extract<AiFailureCode, "AI_TIMEOUT" | "AI_AUTH_FAILED" | "AI_RATE_LIMITED" | "AI_UPSTREAM_ERROR" | "AI_INVALID_RESPONSE"> };

export function classifyOpenAiError(error: unknown): Extract<AiRequestResult, { ok: false }>["code"] {
  if (error instanceof OpenAI.APIConnectionTimeoutError) return "AI_TIMEOUT";
  if (error instanceof OpenAI.APIConnectionError) return "AI_UPSTREAM_ERROR";
  if (error instanceof OpenAI.APIError) {
    const status = error.status;
    if (status === 401 || status === 403) return "AI_AUTH_FAILED";
    if (status === 429) return "AI_RATE_LIMITED";
    if (status === 408) return "AI_TIMEOUT";
    if (typeof status === "number" && status >= 500) return "AI_UPSTREAM_ERROR";
    // 400·404·422 등: 요청 형식·모델 설정 문제 → 다시 시도해도 같으므로 설정 문제로 분류
    return "AI_UPSTREAM_ERROR";
  }
  // SDK 의 JSON 파싱·스키마 검증 실패, 길이·콘텐츠 필터 중단 등
  return "AI_INVALID_RESPONSE";
}

export async function requestAiReview(payload: AiPayload, options: AiRequestOptions): Promise<AiRequestResult> {
  const client = new OpenAI({
    apiKey: options.apiKey,
    baseURL: options.baseURL ?? OPENAI_BASE_URL,
    timeout: options.timeoutMs ?? OPENAI_REQUEST.timeoutMs,
    maxRetries: OPENAI_REQUEST.maxRetries,
  });

  const startedAt = Date.now();
  try {
    const response = await client.responses.parse({
      model: options.model,
      instructions: INVENTORY_INSTRUCTIONS,
      input: buildUserInput(payload),
      max_output_tokens: OPENAI_REQUEST.maxOutputTokens,
      reasoning: { effort: OPENAI_REQUEST.reasoningEffort },
      store: false,
      text: { format: zodTextFormat(aiWireSchema, "inventory_review") },
    });

    const requestId = response._request_id ?? null;
    // 불완전 응답(토큰 상한·콘텐츠 필터) 또는 거부(refusal)면 output_parsed 가 없습니다.
    if (response.status !== "completed" || response.output_parsed == null) {
      console.error("[inventory-analysis] AI 응답 사용 불가", {
        status: response.status,
        incompleteReason: response.incomplete_details?.reason ?? null,
        requestId,
        ms: Date.now() - startedAt,
      });
      return { ok: false, code: "AI_INVALID_RESPONSE" };
    }
    return { ok: true, raw: response.output_parsed, requestId };
  } catch (error) {
    const code = classifyOpenAiError(error);
    console.error("[inventory-analysis] AI 호출 실패", {
      code,
      status: error instanceof OpenAI.APIError ? (error.status ?? null) : null,
      requestId: error instanceof OpenAI.APIError ? (error.requestID ?? null) : null,
      ms: Date.now() - startedAt,
    });
    return { ok: false, code };
  }
}
