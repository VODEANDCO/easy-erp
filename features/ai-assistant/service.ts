import { computeInventoryFacts, type AnalysisProductRow, type InventoryFacts } from "../inventory-analysis/calc.ts";
import type { AiConfig } from "../inventory-analysis/config.ts";
import type { QuotaResult } from "../inventory-analysis/quota.ts";
import type { AiFailureCode } from "../inventory-analysis/schema.ts";
import { detectIntent, matchProducts, mentionsFirst, type Intent } from "./intents.ts";
import {
  AMBIGUOUS_TEXT,
  ASK_PRODUCT_TEXT,
  NOT_FOUND_TEXT,
  PRIORITY_LIST_MAX,
  lowText,
  outText,
  priorityText,
  productText,
  reasonText,
  shortageText,
  summaryText,
  targetToProduct,
  toAssistantProduct,
  unsupportedText,
} from "./mock.ts";
import { buildAssistantInput, type AssistantAiInput } from "./prompt.ts";
import {
  ASSISTANT_LIMITS,
  EMPTY_CONTEXT,
  assistantRequestSchema,
  type AssistantContext,
  type AssistantProduct,
  type AssistantReply,
  type AssistantRequest,
  type PendingIntent,
} from "./schema.ts";
import { verifyAssistantReply } from "./validate.ts";

/**
 * AI 비서 처리 순서 (외부 의존은 주입 → 단위 테스트 가능, 상품 데이터는 읽기만 함)
 *   1. 요청 검사 (형식·개수·길이, 마지막 메시지는 질문)
 *   2. 최신 상품으로 서버 계산 (기존 computeInventoryFacts 재사용) → 판매중 상품 0개면 안내
 *   3. 모드: off/misconfigured → 안내, mock → 규칙 기반 답변, openai → 사용량 확보 후 호출 → 서버 검증
 */

export type AssistantDeps = {
  config: AiConfig;
  /** openai 모드에서만 호출됩니다 */
  consumeQuota: () => Promise<QuotaResult>;
  requestAi: (
    input: AssistantAiInput,
    config: Extract<AiConfig, { mode: "openai" }>,
  ) => Promise<{ ok: true; raw: unknown } | { ok: false; code: AiFailureCode }>;
};

/** 요청 검사: 통과하면 정리된 요청, 아니면 null */
export function parseAssistantRequest(raw: unknown): AssistantRequest | null {
  const parsed = assistantRequestSchema.safeParse(raw);
  if (!parsed.success) return null;
  const { messages, context } = parsed.data;
  const last = messages[messages.length - 1];
  if (last.role !== "user") return null;
  const question = last.content.trim();
  if (!question || Array.from(question).length > ASSISTANT_LIMITS.questionMax) return null;
  for (const m of messages) {
    const max = m.role === "user" ? ASSISTANT_LIMITS.questionMax : ASSISTANT_LIMITS.answerMax;
    if (Array.from(m.content).length > max) return null;
  }
  const total = messages.reduce((sum, m) => sum + Array.from(m.content).length, 0);
  if (total > ASSISTANT_LIMITS.totalMax) return null;
  return { messages, context };
}

export async function runAssistant(
  rows: readonly AnalysisProductRow[],
  rawRequest: unknown,
  deps: AssistantDeps,
): Promise<AssistantReply> {
  const request = parseAssistantRequest(rawRequest);
  if (!request) return { status: "failed", code: "INVALID_REQUEST" };

  const facts = computeInventoryFacts(rows);
  if (facts.counts.active === 0) return { status: "empty" };

  const { config } = deps;
  if (config.mode === "off") return { status: "failed", code: "AI_DISABLED" };
  if (config.mode === "misconfigured") return { status: "failed", code: "AI_NOT_CONFIGURED" };

  const question = request.messages[request.messages.length - 1].content.trim();
  if (config.mode === "mock") return answerWithRules(question, rows, facts, request.context);

  const quota = await deps.consumeQuota();
  if (!quota.ok) return { status: "failed", code: quota.code };
  const input = buildAssistantInput(rows, facts, request.messages);
  const response = await deps.requestAi(input, config);
  if (!response.ok) return { status: "failed", code: response.code };

  const verified = verifyAssistantReply(response.raw, input);
  if (!verified.ok) {
    console.error("[ai-assistant] AI 답변 검증 실패", { reason: verified.reason });
    return { status: "failed", code: "AI_INVALID_RESPONSE" };
  }
  const byId = new Map(rows.map((r) => [r.id, r]));
  const products = verified.productIds.flatMap((id) => {
    const row = byId.get(id);
    return row ? [toAssistantProduct(row)] : [];
  });
  return {
    status: "answer",
    source: "openai",
    text: verified.answer,
    products: verified.needsClarification ? [] : products,
    choices: verified.needsClarification ? products.map((p) => ({ id: p.id, name: p.name })) : [],
    context: { focusIds: products.map((p) => p.id), pending: null },
  };
}

/* ───────────── Mock: 규칙 기반 답변 ───────────── */

function answer(text: string, products: AssistantProduct[]): AssistantReply {
  return {
    status: "answer",
    source: "mock",
    text,
    products,
    choices: [],
    context: { focusIds: products.slice(0, ASSISTANT_LIMITS.focusMax).map((p) => p.id), pending: null },
  };
}

function clarify(text: string, candidates: AssistantProduct[], pending: PendingIntent): AssistantReply {
  const choices = candidates.slice(0, ASSISTANT_LIMITS.focusMax);
  return {
    status: "answer",
    source: "mock",
    text,
    products: [],
    choices: choices.map((p) => ({ id: p.id, name: p.name })),
    context: { focusIds: choices.map((p) => p.id), pending },
  };
}

/** 상품을 고를 후보: 검토 대상 상위 5개, 없으면 판매중 상품 이름순 5개 */
function defaultChoices(rows: readonly AnalysisProductRow[], facts: InventoryFacts): AssistantProduct[] {
  if (facts.targets.length > 0) return facts.targets.slice(0, PRIORITY_LIST_MAX).map(targetToProduct);
  return rows
    .filter((r) => r.status === "active")
    .sort((a, b) => a.name.localeCompare(b.name, "ko"))
    .slice(0, PRIORITY_LIST_MAX)
    .map(toAssistantProduct);
}

/** 상품 선택 대기 중 입력이 상품명 입력으로 보이는지: 띄어쓰기 없는 30자 이하 */
function looksLikeProductName(question: string): boolean {
  const q = question.trim();
  return !/\s/.test(q) && Array.from(q).length <= 30;
}

export function answerWithRules(
  question: string,
  rows: readonly AnalysisProductRow[],
  facts: InventoryFacts,
  context: AssistantContext = EMPTY_CONTEXT,
): AssistantReply {
  const match = matchProducts(question, rows);
  let intent: Intent = detectIntent(question, match.kind !== "none");

  // 상품을 다시 물어본 뒤 상품명만 답한 경우 → 앞의 질문 유형으로 이어서 답변
  if (context.pending && (intent === "product" || intent === "unknown")) {
    if (match.kind !== "none") intent = context.pending;
    // 찾지 못한 짧은 단어는 상품명을 잘못 입력한 것으로 보고 다시 물어봅니다.
    // 문장 형태의 관계없는 질문("오늘 점심 메뉴 추천해 줘")은 아래에서 지원 범위 안내로 답합니다.
    else if (looksLikeProductName(question)) return clarify(NOT_FOUND_TEXT, defaultChoices(rows, facts), context.pending);
  }

  const targets = facts.targets.map(targetToProduct);
  switch (intent) {
    case "summary":
      return answer(summaryText(facts), targets.slice(0, PRIORITY_LIST_MAX));
    case "out": {
      const list = targets.filter((p) => p.level === "out");
      return answer(outText(list.length), list);
    }
    case "low": {
      const list = targets.filter((p) => p.level === "low");
      return answer(lowText(list.length, facts.counts.out), list);
    }
    case "priority": {
      const list = targets.slice(0, PRIORITY_LIST_MAX);
      return answer(priorityText(targets.length, list.length), list);
    }
    case "shortage":
    case "reason":
    case "product":
      return answerAboutProduct(intent, question, rows, facts, context, match);
    default:
      return { status: "unsupported", text: unsupportedText(), context: { focusIds: context.focusIds, pending: null } };
  }
}

function answerAboutProduct(
  intent: "shortage" | "reason" | "product",
  question: string,
  rows: readonly AnalysisProductRow[],
  facts: InventoryFacts,
  context: AssistantContext,
  match: ReturnType<typeof matchProducts>,
): AssistantReply {
  const pending: PendingIntent = intent === "reason" ? "reason" : "shortage";

  // 1. 질문에 상품명이 있으면 그 상품 (모호하면 다시 질문)
  let products: AssistantProduct[] = [];
  if (match.kind === "exact" || match.kind === "partial") products = match.rows.map(toAssistantProduct);
  if (match.kind === "ambiguous") return clarify(AMBIGUOUS_TEXT, match.rows.map(toAssistantProduct), pending);

  // 2. 상품명이 없으면 직전 답변의 상품 ("이 상품", "몇 개 더?")
  if (products.length === 0) {
    const byId = new Map(rows.map((r) => [r.id, r]));
    const focus = context.focusIds.flatMap((id) => {
      const row = byId.get(id);
      return row ? [toAssistantProduct(row)] : [];
    });
    if (focus.length === 1) products = focus;
    else if (focus.length > 1 && intent === "reason" && mentionsFirst(question)) products = [focus[0]];
    else if (focus.length > 1) return clarify(ASK_PRODUCT_TEXT, focus, pending);
    else return clarify(ASK_PRODUCT_TEXT, defaultChoices(rows, facts), pending);
  }

  if (intent === "shortage") return answer(shortageText(products), products);
  if (intent === "product") return answer(productText(products), products);

  const rank = new Map(facts.targets.map((t, i) => [t.id, i + 1]));
  const text = products.map((p) => reasonText(p, rank.get(p.id) ?? null, facts.targets.length)).join(" ");
  return answer(text, products);
}
