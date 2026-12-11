import type { AiPayload, InventoryFacts, PreparedAiInput } from "./calc.ts";
import {
  PRIORITIES,
  aiWireSchema,
  type AnalysisListItem,
  type Priority,
  type VerifiedAiItem,
} from "./schema.ts";

/**
 * AI 응답 서버 검증 — AI 응답을 그대로 믿지 않습니다.
 *
 * 하나라도 어기면 응답 전체를 버리고(형식 오류), 화면에는 서버 계산 결과와 기본 안내만 표시합니다.
 *   1. 형식: 스키마(요약·항목·번호·우선순위·이유) 일치
 *   2. 번호: 보낸 번호(P1…)를 정확히 한 번씩 모두 포함 (없는 번호·중복·누락 금지)
 *   3. 우선순위: high/medium/low 만, 품절 상품은 low 불가
 *   4. 길이: 요약 1~300자, 이유 1~120자
 *   5. 사실 근거: 문장 속 숫자는 서버가 보낸 숫자만 허용 (요약은 개수, 이유는 해당 상품의 재고·안전재고·부족 수량)
 *   6. 범위: 임시 번호 노출, 판매량·매출·납기·발주량 등 입력에 없는 주제 언급 금지
 *      (금지어 검사는 보조 수단일 뿐이며, 핵심 방어는 2·5번과 "숫자는 서버 값만 표시" 원칙입니다)
 */

export const AI_TEXT_LIMITS = { summaryMax: 300, reasonMax: 120 } as const;

/** 입력에 없는 주제 (보조 검사) */
const OUT_OF_SCOPE_TERMS = [
  "매출",
  "판매량",
  "판매 추이",
  "수요",
  "납기",
  "리드타임",
  "공급업체",
  "공급사",
  "거래처",
  "발주량",
  "발주 수량",
  "주문 수량",
  "입고 처리",
  "재고를 늘",
  "재고를 추가",
  "예측",
];

export type VerifyFailure =
  | "SCHEMA"
  | "UNKNOWN_REF"
  | "DUPLICATE_REF"
  | "MISSING_REF"
  | "BAD_PRIORITY"
  | "LENGTH"
  | "UNGROUNDED_NUMBER"
  | "REF_IN_TEXT"
  | "OUT_OF_SCOPE";

export type VerifyResult =
  | { ok: true; summary: string; items: VerifiedAiItem[] }
  | { ok: false; reason: VerifyFailure };

function numbersIn(text: string): string[] {
  return (text.match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, ""));
}

function charLength(text: string): number {
  return Array.from(text).length;
}

function checkText(text: string, max: number, allowedNumbers: Set<string>): VerifyFailure | null {
  const trimmed = text.trim();
  const length = charLength(trimmed);
  if (length < 1 || length > max) return "LENGTH";
  if (/\bP\d+\b/i.test(trimmed)) return "REF_IN_TEXT";
  for (const n of numbersIn(trimmed)) {
    if (!allowedNumbers.has(n)) return "UNGROUNDED_NUMBER";
  }
  if (OUT_OF_SCOPE_TERMS.some((term) => trimmed.includes(term))) return "OUT_OF_SCOPE";
  return null;
}

export function verifyAiResponse(raw: unknown, input: PreparedAiInput): VerifyResult {
  const parsed = aiWireSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, reason: "SCHEMA" };
  const { summary, items } = parsed.data;
  const payload: AiPayload = input.payload;

  // 상품명 속 숫자(예: "원두 1kg")는 이름을 언급할 때 나올 수 있으므로 허용합니다.
  const summaryNumbers = new Set([
    ...Object.values(payload.counts).map(String),
    ...payload.items.flatMap((item) => numbersIn(item.name)),
  ]);
  const summaryIssue = checkText(summary, AI_TEXT_LIMITS.summaryMax, summaryNumbers);
  if (summaryIssue) return { ok: false, reason: summaryIssue };

  const byRef = new Map(payload.items.map((item) => [item.ref, item]));
  const seen = new Set<string>();
  const verified: VerifiedAiItem[] = [];

  for (const item of items) {
    const sent = byRef.get(item.ref);
    if (!sent) return { ok: false, reason: "UNKNOWN_REF" };
    if (seen.has(item.ref)) return { ok: false, reason: "DUPLICATE_REF" };
    seen.add(item.ref);

    if (!PRIORITIES.includes(item.priority)) return { ok: false, reason: "BAD_PRIORITY" };
    if (sent.status === "out" && item.priority === "low") return { ok: false, reason: "BAD_PRIORITY" };

    const allowed = new Set([...[sent.stock, sent.safety, sent.shortage].map(String), ...numbersIn(sent.name)]);
    const reasonIssue = checkText(item.reason, AI_TEXT_LIMITS.reasonMax, allowed);
    if (reasonIssue) return { ok: false, reason: reasonIssue };

    const id = input.refToId.get(item.ref);
    if (!id) return { ok: false, reason: "UNKNOWN_REF" };
    verified.push({ id, priority: item.priority, reason: item.reason.trim() });
  }

  if (seen.size !== payload.items.length) return { ok: false, reason: "MISSING_REF" };
  return { ok: true, summary: summary.trim(), items: verified };
}

const PRIORITY_ORDER: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

/**
 * 화면 목록: 서버 계산 대상에 검증된 AI 우선순위·이유를 붙입니다.
 * 순서: AI 우선순위(높음→보통→낮음), 같은 우선순위는 서버 기본 순서. AI 에 보내지 않은 대상은 맨 뒤(ai: null).
 */
export function mergeAnalysis(facts: InventoryFacts, items: readonly VerifiedAiItem[]): AnalysisListItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  const list = facts.targets.map((target, index) => {
    const ai = byId.get(target.id);
    return { index, item: { ...target, ai: ai ? { priority: ai.priority, reason: ai.reason } : null } };
  });
  list.sort((a, b) => {
    const pa = a.item.ai ? PRIORITY_ORDER[a.item.ai.priority] : 3;
    const pb = b.item.ai ? PRIORITY_ORDER[b.item.ai.priority] : 3;
    return pa !== pb ? pa - pb : a.index - b.index;
  });
  return list.map((entry) => entry.item);
}
