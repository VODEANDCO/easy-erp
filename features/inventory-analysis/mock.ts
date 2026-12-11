import type { AiPayload } from "./calc.ts";
import type { AiWireResponse } from "./schema.ts";

/**
 * 모의 응답 (AI_ANALYSIS_MODE=mock)
 * - 실제 AI 가 아닌 규칙 기반 예시입니다. 화면에 "예시 응답 · 실제 AI 아님"으로 표시됩니다.
 * - 실제 응답과 같은 검증(validate.ts)을 거칩니다.
 */
export function buildMockResponse(payload: AiPayload): AiWireResponse {
  const { out, low } = payload.counts;
  return {
    summary: `품절 ${out}개, 재고 부족 ${low}개 상품이 발주 검토 대상이에요. 품절 상품부터 확인해 보세요.`,
    items: payload.items.map((item) => {
      if (item.status === "out") {
        return { ref: item.ref, priority: "high", reason: "품절 상태라 판매 기회를 놓칠 수 있어 먼저 확인이 필요해요." };
      }
      if (item.shortage > 0) {
        return {
          ref: item.ref,
          priority: "medium",
          reason: `안전재고 ${item.safety}개보다 ${item.shortage}개 부족해요.`,
        };
      }
      return { ref: item.ref, priority: "low", reason: "안전재고에 도달했어요. 재고 변화를 지켜봐 주세요." };
    }),
  };
}
