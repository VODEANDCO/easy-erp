import { assistantWireSchema, type AssistantAiInput } from "./prompt.ts";

/**
 * 실제 AI 답변 서버 검증 — AI 답변을 그대로 믿지 않습니다. 하나라도 어기면 답변 전체를 버립니다.
 *   1. 형식: 스키마 일치
 *   2. 길이: 답변 1~800자, 상품 번호 최대 10개
 *   3. 번호: 보낸 번호(P1…)만, 중복 없이
 *   4. 사실 근거: 문장 속 숫자는 보낸 데이터의 숫자(개수·재고·안전재고·부족 수량·상품명 속 숫자)와 순위(1~10)만 허용
 *   5. 범위: 임시 번호 노출, 판매량·매출·납기 등 입력에 없는 주제 금지 (보조 검사)
 * 화면의 상품 숫자는 AI 문장이 아니라 서버 계산값으로 따로 표시합니다.
 */

export const ASSISTANT_TEXT_MAX = 800;
export const ASSISTANT_REFS_MAX = 10;

/** 입력에 없는 주제 (보조 검사). "발주 수량은 판단할 수 없다" 안내는 허용하므로 발주 수량 단어는 넣지 않습니다. */
const OUT_OF_SCOPE_TERMS = ["매출", "판매 추이", "수요 예측", "리드타임", "공급업체", "공급사", "거래처", "입고 처리", "재고를 늘", "재고를 추가"];

export type AssistantVerifyFailure = "SCHEMA" | "LENGTH" | "UNKNOWN_REF" | "DUPLICATE_REF" | "UNGROUNDED_NUMBER" | "REF_IN_TEXT" | "OUT_OF_SCOPE";

export type AssistantVerifyResult =
  | { ok: true; answer: string; productIds: string[]; needsClarification: boolean }
  | { ok: false; reason: AssistantVerifyFailure };

function numbersIn(text: string): string[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ""));
}

export function verifyAssistantReply(raw: unknown, input: AssistantAiInput): AssistantVerifyResult {
  const parsed = assistantWireSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: "SCHEMA" };
  const answer = parsed.data.answer.trim();
  const refs = parsed.data.product_refs;

  const length = Array.from(answer).length;
  if (length < 1 || length > ASSISTANT_TEXT_MAX || refs.length > ASSISTANT_REFS_MAX) return { ok: false, reason: "LENGTH" };
  if (/\bP\d+\b/i.test(answer)) return { ok: false, reason: "REF_IN_TEXT" };

  const { payload } = input;
  const allowed = new Set<string>([
    ...Object.values(payload.counts).map(String),
    ...payload.items.flatMap((item) => [item.stock, item.safety, item.shortage].map(String)),
    ...payload.items.flatMap((item) => numbersIn(item.name)),
    ...Array.from({ length: ASSISTANT_REFS_MAX }, (_, i) => String(i + 1)),
  ]);
  for (const n of numbersIn(answer)) {
    if (!allowed.has(n)) return { ok: false, reason: "UNGROUNDED_NUMBER" };
  }
  if (OUT_OF_SCOPE_TERMS.some((term) => answer.includes(term))) return { ok: false, reason: "OUT_OF_SCOPE" };

  const seen = new Set<string>();
  const productIds: string[] = [];
  for (const ref of refs) {
    const id = input.refToId.get(ref);
    if (!id) return { ok: false, reason: "UNKNOWN_REF" };
    if (seen.has(ref)) return { ok: false, reason: "DUPLICATE_REF" };
    seen.add(ref);
    productIds.push(id);
  }
  return { ok: true, answer, productIds, needsClarification: parsed.data.needs_clarification };
}
