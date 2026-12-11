import "server-only";
import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { OPENAI_REQUEST } from "../inventory-analysis/config.ts";
import { OPENAI_BASE_URL, classifyOpenAiError, type AiRequestOptions, type AiRequestResult } from "../inventory-analysis/openai.ts";
import { ASSISTANT_INSTRUCTIONS, assistantWireSchema, buildAssistantMessages, type AssistantAiInput } from "./prompt.ts";

/**
 * AI 비서 OpenAI 호출 (서버 전용) — 기존 AI 재고 분석과 같은 설정을 재사용합니다.
 * - 공식 SDK, Responses API + Structured Outputs, 자동 재시도 0회, 시간 제한 20초, 출력 토큰 상한, store: false
 * - baseURL 고정 (테스트에서만 주입), 오류 분류는 기존 classifyOpenAiError 재사용
 * - 로그: 실패 코드·HTTP 상태·요청 ID·소요 시간만. 키·질문·상품명·응답 원문은 남기지 않습니다.
 */
export async function requestAssistantReply(input: AssistantAiInput, options: AiRequestOptions): Promise<AiRequestResult> {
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
      instructions: ASSISTANT_INSTRUCTIONS,
      input: buildAssistantMessages(input),
      max_output_tokens: OPENAI_REQUEST.maxOutputTokens,
      reasoning: { effort: OPENAI_REQUEST.reasoningEffort },
      store: false,
      text: { format: zodTextFormat(assistantWireSchema, "assistant_reply") },
    });

    const requestId = response._request_id ?? null;
    if (response.status !== "completed" || response.output_parsed == null) {
      console.error("[ai-assistant] AI 응답 사용 불가", {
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
    console.error("[ai-assistant] AI 호출 실패", {
      code,
      status: error instanceof OpenAI.APIError ? (error.status ?? null) : null,
      requestId: error instanceof OpenAI.APIError ? (error.requestID ?? null) : null,
      ms: Date.now() - startedAt,
    });
    return { ok: false, code };
  }
}
