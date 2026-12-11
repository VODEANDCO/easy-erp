import { getStockLevel } from "../products/stock.ts";
import {
  sanitizeName,
  shortageOf,
  type AnalysisProductRow,
  type InventoryFacts,
  type ReviewTarget,
} from "../inventory-analysis/calc.ts";
import { SUGGESTED_QUESTIONS, type AssistantProduct } from "./schema.ts";

/**
 * Mock 모드 답변 문장 (규칙 기반 · 순수 함수)
 * - 숫자는 모두 서버 계산값(computeInventoryFacts)에서만 가져옵니다.
 * - 부족 수량은 "안전재고까지 모자란 수량"이며 발주 수량이 아닙니다. (판매량·납기 데이터 없음)
 */

/** 우선순위 답변에 보여 주는 최대 상품 수 */
export const PRIORITY_LIST_MAX = 5;

export const ORDER_QUANTITY_NOTICE =
  "판매량과 납기 데이터가 없어서 확정 발주 수량은 알려드릴 수 없어요. 부족 수량을 참고해 직접 판단해 주세요.";

export function toAssistantProduct(row: AnalysisProductRow): AssistantProduct {
  const level = row.status === "active" ? getStockLevel(row.stock_quantity, row.safety_stock) : "inactive";
  return {
    id: row.id,
    name: sanitizeName(row.name),
    level,
    stock: row.stock_quantity,
    safety: row.safety_stock,
    shortage: shortageOf(row.stock_quantity, row.safety_stock),
  };
}

export function targetToProduct(t: ReviewTarget): AssistantProduct {
  return { id: t.id, name: sanitizeName(t.name), level: t.level, stock: t.stock, safety: t.safety, shortage: t.shortage };
}

export function summaryText(facts: InventoryFacts): string {
  const { active, out, low, normal, inactive } = facts.counts;
  const base = `판매중 상품 ${active}개 중 품절 ${out}개, 재고 부족 ${low}개, 정상 ${normal}개예요.`;
  const excluded = inactive > 0 ? ` 판매중지 상품 ${inactive}개는 분석에서 제외했어요.` : "";
  const next =
    out + low === 0
      ? " 지금은 발주 검토가 필요한 상품이 없어요."
      : out > 0
        ? " 품절 상품부터 확인해 보세요."
        : " 재고 부족 상품을 확인해 보세요.";
  return base + excluded + next;
}

export function outText(count: number): string {
  return count === 0 ? "현재 품절된 상품은 없어요." : `현재 품절된 상품은 ${count}개예요. 재고가 0개라 판매할 수 없는 상태예요.`;
}

export function lowText(lowCount: number, outCount: number): string {
  const outNote = outCount > 0 ? ` 이 밖에 품절 상품이 ${outCount}개 있어요.` : "";
  if (lowCount === 0) return `현재 재고 부족 상품은 없어요.${outNote}`;
  return `재고가 안전재고 이하인 상품은 ${lowCount}개예요. 부족 수량은 안전재고까지 모자란 수량이에요.${outNote}`;
}

export function priorityText(total: number, shown: number): string {
  if (total === 0) return "지금은 발주 검토가 필요한 상품이 없어요. 모든 판매중 상품의 재고가 안전재고보다 많아요.";
  const more = total > shown ? ` (검토 대상 ${total}개 중 상위 ${shown}개)` : "";
  return `발주 검토 우선순위는 아래와 같아요${more}. 품절 상품을 먼저, 그다음 안전재고 대비 부족 비율이 큰 순서로 정렬했어요.`;
}

function shortageSentence(p: AssistantProduct): string {
  if (p.level === "inactive") return `${p.name}은(는) 판매중지 상품이라 분석에서 제외돼요.`;
  if (p.level === "out") return `${p.name}은(는) 품절 상태예요. 안전재고 ${p.safety}개까지 ${p.shortage}개가 부족해요.`;
  if (p.level === "low" && p.shortage === 0)
    return `${p.name}은(는) 재고 ${p.stock}개로 안전재고 ${p.safety}개에 도달했어요. 지금 부족 수량은 0개지만 재고가 더 줄면 부족해져요.`;
  if (p.level === "low") return `${p.name}은(는) 재고 ${p.stock}개로 안전재고 ${p.safety}개까지 ${p.shortage}개가 부족해요.`;
  return `${p.name}은(는) 재고 ${p.stock}개로 안전재고 ${p.safety}개보다 많아서 지금은 부족하지 않아요.`;
}

/** "몇 개 더 주문해야 해?" → 안전재고까지 부족 수량 (발주 수량 아님) */
export function shortageText(products: readonly AssistantProduct[]): string {
  const lines = products.map(shortageSentence).join(" ");
  const needsNotice = products.some((p) => p.level === "out" || p.level === "low");
  return needsNotice ? `${lines} ${ORDER_QUANTITY_NOTICE}` : lines;
}

/** "이 상품 어때?" → 상태 */
export function productText(products: readonly AssistantProduct[]): string {
  return products.map(shortageSentence).join(" ");
}

/** "왜 이 상품을 먼저?" → 근거 (서버 기준: 품절 → 부족 비율 → 부족 수량) */
export function reasonText(p: AssistantProduct, rank: number | null, totalTargets: number): string {
  const rankNote = rank !== null ? ` 발주 검토 대상 ${totalTargets}개 중 ${rank}번째예요.` : "";
  if (p.level === "inactive") return `${p.name}은(는) 판매중지 상품이라 발주 검토 대상이 아니에요.`;
  if (p.level === "out")
    return `${p.name}은(는) 재고가 0개인 품절 상태라 판매 기회를 놓칠 수 있어요. 그래서 재고 부족 상품보다 먼저 검토하도록 정렬했어요.${rankNote}`;
  if (p.level === "low" && p.shortage === 0)
    return `${p.name}은(는) 재고 ${p.stock}개가 안전재고 ${p.safety}개와 같아 안전재고에 도달했어요. 부족 수량은 0개라 품절이나 부족 상품보다 뒤에 두었어요.${rankNote}`;
  if (p.level === "low") {
    const percent = p.safety > 0 ? Math.round((p.shortage / p.safety) * 100) : 0;
    return `${p.name}은(는) 재고 ${p.stock}개로 안전재고 ${p.safety}개보다 ${p.shortage}개 부족해요. 안전재고 대비 ${percent}%가 모자라서 부족 비율이 큰 순서에 따라 이 위치에 두었어요.${rankNote}`;
  }
  return `${p.name}은(는) 재고 ${p.stock}개로 안전재고 ${p.safety}개보다 많아서 지금은 발주 검토 대상이 아니에요.`;
}

export const ASK_PRODUCT_TEXT = "어떤 상품을 말씀하시는지 알려 주세요. 아래에서 고르거나 상품명을 입력해 주세요.";
export const AMBIGUOUS_TEXT = "비슷한 이름의 상품이 여러 개 있어요. 어떤 상품인지 골라 주세요.";
export const NOT_FOUND_TEXT = "말씀하신 상품을 찾지 못했어요. 상품명을 확인하거나 아래에서 골라 주세요.";

export function unsupportedText(): string {
  return [
    "지금은 Mock 모드라 정해진 질문 유형만 규칙으로 답할 수 있어요. 자유로운 대화는 실제 AI 모드에서만 가능해요.",
    "이런 질문을 해 보세요:",
    ...SUGGESTED_QUESTIONS.map((q) => `· ${q}`),
    "상품명을 넣어 물어볼 수도 있어요. (예: ○○ 몇 개 더 필요해?)",
  ].join("\n");
}
