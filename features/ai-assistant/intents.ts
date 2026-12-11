import type { AnalysisProductRow } from "../inventory-analysis/calc.ts";

/**
 * Mock 모드 질문 해석 (규칙 기반 · 순수 함수)
 *
 * 문장의 뜻을 이해하는 것이 아니라 정해진 키워드로 질문 유형을 찾습니다.
 * 그래서 지원하는 질문 유형 밖의 질문은 "지원 범위 안내"로 답합니다. (자유 대화는 실제 AI 모드에서만)
 */

export type Intent = "summary" | "out" | "low" | "priority" | "shortage" | "reason" | "product" | "unknown";

const has = (text: string, pattern: RegExp) => pattern.test(text);

const REASON = /왜|이유|근거|어째서/;
const QUANTITY = /몇\s*개|몇개|얼마나|얼마만큼|수량|더\s*(주문|발주|사야|필요|들여)/;
const OUT = /품절|재고\s*(가|는)?\s*0|재고\s*(가|는)?\s*없|다\s*떨어/;
const LOW = /부족|모자라|모자란|적은|낮은/;
const PRIORITY = /우선|먼저|순위|순서|발주|주문|급한/;
const SUMMARY = /현황|요약|전체|전반|한눈에/;
/** "상태 어때" 는 재고·상품 이야기일 때만 현황 질문으로 봅니다. ("날씨 어때" 등 제외) */
const STATE = /상태|어때|어떤가|어떻게\s*돼/;
const INVENTORY_WORD = /재고|상품|제품|물건|창고/;
/** "이 상품", "그거" 등 앞에서 말한 상품을 가리키는 표현 */
const REFERENCE = /(이|그|저|해당)\s*(상품|제품|물건|품목|거|것)|이거|그거|저거|이건|그건|걔|얘/;
/** "가장 먼저" 처럼 목록의 첫 번째를 가리키는 표현 */
const FIRST = /먼저|가장|제일|1\s*순위|첫\s*번째|1등/;

export function normalize(text: string): string {
  return text.toLowerCase().replace(/[\s ]+/g, "");
}

export function mentionsReference(text: string): boolean {
  return has(text, REFERENCE);
}

export function mentionsFirst(text: string): boolean {
  return has(text, FIRST);
}

/**
 * 질문 유형 판별
 * @param productNamed 질문에 상품명이 들어 있는지 (상품을 지정한 질문인지 판단에 사용)
 */
export function detectIntent(question: string, productNamed: boolean): Intent {
  const q = question.trim();
  const refers = productNamed || mentionsReference(q);

  if (has(q, REASON)) return "reason";
  if (has(q, QUANTITY) && refers) return "shortage";
  if (has(q, OUT)) return "out";
  if (has(q, LOW) && !has(q, PRIORITY)) return "low";
  if (has(q, PRIORITY)) return "priority";
  if (has(q, QUANTITY)) return "shortage";
  // "바디로션 상태 어때?", "이 상품 어때?" → 특정 상품 질문
  if (refers && !has(q, SUMMARY)) return "product";
  if (has(q, SUMMARY) || (has(q, STATE) && has(q, INVENTORY_WORD))) return "summary";
  return "unknown";
}

/** 상품명 부분 검색에서 무시하는 일반 단어 */
const STOP_WORDS = new Set([
  "상품",
  "제품",
  "재고",
  "발주",
  "주문",
  "부족",
  "품절",
  "수량",
  "현재",
  "지금",
  "우리",
  "알려줘",
  "알려주세요",
  "어때",
  "얼마나",
  "먼저",
  "이유",
  "기준",
  "기준으로",
]);

const PARTICLE = /(은|는|이|가|을|를|의|도|만|좀|요|으로|로|에|에서|이요|이랑|랑|하고)$/;

function tokensOf(question: string): string[] {
  return question
    .split(/[\s,.?!·~()"'“”‘’]+/)
    .map((t) => t.replace(PARTICLE, "").toLowerCase())
    .filter((t) => Array.from(t).length >= 2 && !STOP_WORDS.has(t));
}

export type ProductMatch =
  /** 상품명이 없음 */
  | { kind: "none" }
  /** 상품명이 정확히 들어 있음 (여러 개면 모두 답변) */
  | { kind: "exact"; rows: AnalysisProductRow[] }
  /** 일부 단어만 맞아 여러 상품이 후보 → 어떤 상품인지 다시 질문 */
  | { kind: "ambiguous"; rows: AnalysisProductRow[] }
  /** 일부 단어로 상품 1개가 특정됨 */
  | { kind: "partial"; rows: AnalysisProductRow[] };

/**
 * 질문에서 상품 찾기 (상품명은 신뢰할 수 없는 데이터 → 비교에만 쓰고 실행하지 않음)
 * 1. 공백을 뺀 상품명 전체가 질문에 들어 있으면 정확히 일치 (다른 일치 상품명의 일부인 이름은 제외)
 * 2. 없으면 질문의 단어(2자 이상)가 상품명에 들어 있는 상품을 후보로 찾음: 1개면 특정, 여러 개면 모호
 */
export function matchProducts(question: string, rows: readonly AnalysisProductRow[]): ProductMatch {
  const q = normalize(question);
  const exact = rows.filter((r) => {
    const name = normalize(r.name);
    return Array.from(name).length >= 2 && q.includes(name);
  });
  if (exact.length > 0) {
    const names = exact.map((r) => normalize(r.name));
    const kept = exact.filter((r) => {
      const name = normalize(r.name);
      return !names.some((other) => other !== name && other.includes(name));
    });
    return { kind: "exact", rows: kept };
  }

  const tokens = tokensOf(question);
  if (tokens.length === 0) return { kind: "none" };
  const candidates = rows.filter((r) => {
    const name = normalize(r.name);
    return tokens.some((t) => name.includes(t));
  });
  if (candidates.length === 0) return { kind: "none" };
  if (candidates.length === 1) return { kind: "partial", rows: candidates };
  return { kind: "ambiguous", rows: candidates };
}
