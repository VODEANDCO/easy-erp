import { getStockLevel } from "../products/stock.ts";

/**
 * AI 재고 분석 — 서버 계산 (순수 함수, 외부 요청 없음)
 *
 * 원칙: 화면에 보이는 숫자(재고, 안전재고, 부족 수량, 개수)는 모두 여기서 계산합니다.
 *       AI 는 요약·우선순위·이유 설명만 담당하며, AI 응답의 숫자는 화면에 쓰지 않습니다.
 *
 * 분류 기준 (기존 getStockLevel / DB is_low_stock 과 동일)
 *   - 재고 0               → 품절 (out)
 *   - 재고 <= 안전재고     → 재고 부족 (low)
 *   - 그 외                → 정상 (normal)
 *   한 상품은 하나의 상태에만 집계됩니다. (품절도 is_low_stock=true 이므로 is_low_stock 개수를 그대로 쓰지 않음)
 *
 * 부족 수량 = max(0, 안전재고 - 현재 재고)  ※ 발주 수량이 아닙니다.
 */

/** 분석에 필요한 최소 컬럼 (가격·원가·SKU·설명·이미지는 조회하지 않음) */
export type AnalysisProductRow = {
  id: string;
  name: string;
  category: string | null;
  stock_quantity: number;
  safety_stock: number;
  status: string;
};

export type ReviewLevel = "out" | "low";

export type ReviewTarget = {
  id: string;
  name: string;
  category: string | null;
  stock: number;
  safety: number;
  shortage: number;
  level: ReviewLevel;
};

export type InventoryCounts = {
  /** 판매중 상품 수 (= out + low + normal) */
  active: number;
  /** 판매중지 등 분석에서 제외한 상품 수 */
  inactive: number;
  out: number;
  low: number;
  normal: number;
};

export type InventoryFacts = {
  counts: InventoryCounts;
  /** 발주 검토 대상 (품절 + 재고 부족), 서버 기본 정렬 순서 */
  targets: ReviewTarget[];
};

/** AI 에 보내는 최대 상품 수 / 입력 JSON 최대 크기(바이트) / 상품명 최대 길이 */
export const AI_INPUT_LIMITS = {
  maxItems: 50,
  maxBytes: 16_384,
  nameMax: 60,
} as const;

export function shortageOf(stock: number, safety: number): number {
  return Math.max(0, safety - stock);
}

/** 부족 비율 (안전재고 0 이면 0) */
function shortageRatio(t: ReviewTarget): number {
  return t.safety > 0 ? t.shortage / t.safety : 0;
}

/** 서버 기본 정렬: 품절 → 재고 부족, 부족 비율 큰 순 → 부족 수량 큰 순 → 이름순 → ID 순 */
export function compareTargets(a: ReviewTarget, b: ReviewTarget): number {
  if (a.level !== b.level) return a.level === "out" ? -1 : 1;
  const ratio = shortageRatio(b) - shortageRatio(a);
  if (ratio !== 0) return ratio;
  if (a.shortage !== b.shortage) return b.shortage - a.shortage;
  const name = a.name.localeCompare(b.name, "ko");
  if (name !== 0) return name;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export function computeInventoryFacts(rows: readonly AnalysisProductRow[]): InventoryFacts {
  const counts: InventoryCounts = { active: 0, inactive: 0, out: 0, low: 0, normal: 0 };
  const targets: ReviewTarget[] = [];

  for (const row of rows) {
    if (row.status !== "active") {
      counts.inactive += 1;
      continue;
    }
    counts.active += 1;
    const level = getStockLevel(row.stock_quantity, row.safety_stock);
    counts[level] += 1;
    if (level === "normal") continue;
    targets.push({
      id: row.id,
      name: row.name,
      category: row.category,
      stock: row.stock_quantity,
      safety: row.safety_stock,
      shortage: shortageOf(row.stock_quantity, row.safety_stock),
      level,
    });
  }

  targets.sort(compareTargets);
  return { counts, targets };
}

/** 상품명 정리: 제어문자·줄바꿈 제거, 연속 공백 1칸, 최대 60자 */
export function sanitizeName(name: string): string {
  const cleaned = name
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(cleaned).slice(0, AI_INPUT_LIMITS.nameMax).join("");
}

export type AiPayloadItem = {
  ref: string;
  name: string;
  category: string | null;
  status: ReviewLevel;
  stock: number;
  safety: number;
  shortage: number;
};

export type AiPayload = {
  counts: { active: number; out: number; low: number; normal: number; omitted: number };
  items: AiPayloadItem[];
};

export type PreparedAiInput = {
  payload: AiPayload;
  /** 임시 번호(P1…) → 실제 상품 ID */
  refToId: Map<string, string>;
  /** AI 에 보내지 않은 검토 대상 수 */
  omitted: number;
};

function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * AI 전송 데이터 생성
 * - 실제 상품 ID 대신 임시 번호(P1, P2…)를 사용합니다.
 * - 서버 정렬 상위 50개까지만, JSON 이 16KB 를 넘으면 뒤에서부터 줄입니다.
 */
export function buildAiPayload(facts: InventoryFacts): PreparedAiInput {
  const items: AiPayloadItem[] = facts.targets.slice(0, AI_INPUT_LIMITS.maxItems).map((t, i) => ({
    ref: `P${i + 1}`,
    name: sanitizeName(t.name),
    category: t.category,
    status: t.level,
    stock: t.stock,
    safety: t.safety,
    shortage: t.shortage,
  }));

  const make = (): AiPayload => ({
    counts: {
      active: facts.counts.active,
      out: facts.counts.out,
      low: facts.counts.low,
      normal: facts.counts.normal,
      omitted: facts.targets.length - items.length,
    },
    items,
  });

  let payload = make();
  while (items.length > 1 && byteLength(JSON.stringify(payload)) > AI_INPUT_LIMITS.maxBytes) {
    items.pop();
    payload = make();
  }

  const refToId = new Map<string, string>();
  items.forEach((item, i) => refToId.set(item.ref, facts.targets[i].id));
  return { payload, refToId, omitted: payload.counts.omitted };
}
