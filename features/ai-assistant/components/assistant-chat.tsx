"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useTransition, type FormEvent, type KeyboardEvent } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button, LinkButton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PlusIcon, SparkIcon, Spinner } from "@/components/ui/icons";
import { productHref } from "@/features/products/url";
import { askAssistant } from "../actions.ts";
import {
  ASSISTANT_LIMITS,
  EMPTY_CONTEXT,
  SUGGESTED_QUESTIONS,
  type AssistantContext,
  type AssistantErrorCode,
  type AssistantMessage,
  type AssistantProduct,
  type AssistantSource,
} from "../schema.ts";

/**
 * Easy ERP AI 비서 (대화형)
 * - 대화 내역은 이 화면의 메모리(state)에만 있습니다. 새로고침하거나 [새 대화]를 누르면 사라지고, DB 에 저장하지 않습니다.
 * - 숫자(재고·안전재고·부족 수량)는 모두 서버 계산값이며, 상품 카드로 따로 보여 줍니다.
 * - 읽기 전용: 상품을 등록·수정·삭제하지 않습니다. 상품 이름을 누르면 기존 상세 화면으로 이동합니다.
 */

export type AssistantMode = "mock" | "openai" | "openai-locked" | "off" | "misconfigured";

type UiMessage =
  | { id: number; role: "user"; content: string }
  | {
      id: number;
      role: "assistant";
      kind: "answer" | "unsupported";
      content: string;
      source: AssistantSource;
      products: AssistantProduct[];
      choices: Array<{ id: string; name: string }>;
    }
  | { id: number; role: "assistant"; kind: "empty" }
  | { id: number; role: "assistant"; kind: "error"; code: AssistantErrorCode };

const ERROR_MESSAGES: Record<AssistantErrorCode, { title: string; description: string; retry: boolean }> = {
  INVALID_REQUEST: { title: "질문을 처리할 수 없어요", description: "질문은 300자 이내로 입력해 주세요. 계속되면 [새 대화]를 눌러 다시 시작해 주세요.", retry: false },
  ACCESS_DENIED: { title: "재고 정보에 접근할 수 없어요", description: "상품 조회 권한이 확인되지 않아 답변할 수 없어요.", retry: false },
  LOAD_FAILED: { title: "재고 정보를 불러오지 못했어요", description: "잠시 후 다시 시도해 주세요.", retry: true },
  AI_DISABLED: { title: "AI 비서가 현재 꺼져 있어요", description: "상품 관리 화면에서 재고를 직접 확인할 수 있어요.", retry: false },
  AI_NOT_CONFIGURED: { title: "AI 비서가 아직 설정되지 않았어요", description: "관리자에게 문의해 주세요.", retry: false },
  AI_QUOTA_EXCEEDED: { title: "오늘 AI 사용 가능 횟수를 모두 사용했어요", description: "데모 비용 보호를 위해 하루 사용 횟수를 제한하고 있어요. 내일 다시 시도해 주세요.", retry: false },
  AI_CLIENT_LIMITED: { title: "오늘 이 접속 환경의 AI 사용 횟수를 모두 사용했어요", description: "데모 비용 보호를 위한 제한이에요. 내일 다시 시도해 주세요.", retry: false },
  AI_TOO_SOON: { title: "조금 전에 질문했어요", description: "30초 정도 지난 뒤 다시 시도해 주세요.", retry: true },
  AI_QUOTA_CHECK_FAILED: { title: "지금은 AI 비서를 사용할 수 없어요", description: "사용량을 확인하지 못해 안전을 위해 멈췄어요. 잠시 후 다시 시도해 주세요.", retry: true },
  AI_TIMEOUT: { title: "AI 응답이 늦어 답변을 멈췄어요", description: "잠시 후 다시 시도해 주세요.", retry: true },
  AI_AUTH_FAILED: { title: "AI 서비스 인증에 실패했어요", description: "관리자에게 문의해 주세요.", retry: false },
  AI_RATE_LIMITED: { title: "AI 서비스 요청이 많아 지금은 처리할 수 없어요", description: "잠시 후 다시 시도해 주세요.", retry: true },
  AI_UPSTREAM_ERROR: { title: "AI 서비스에 일시적인 문제가 있어요", description: "잠시 후 다시 시도해 주세요.", retry: true },
  AI_INVALID_RESPONSE: { title: "AI 답변을 확인하지 못했어요", description: "검증을 통과하지 못한 답변은 표시하지 않아요. 다시 시도해 주세요.", retry: true },
};

const LEVEL_BADGE: Record<AssistantProduct["level"], { label: string; tone: BadgeTone }> = {
  out: { label: "품절", tone: "danger" },
  low: { label: "재고 부족", tone: "warning" },
  normal: { label: "정상", tone: "neutral" },
  inactive: { label: "판매중지", tone: "muted" },
};

/** 서버로 보낼 대화 내역: 질문·답변만, 최근 10개, 전체 글자 수 제한 */
function toHistory(messages: UiMessage[], question: string): AssistantMessage[] {
  const history: AssistantMessage[] = [];
  for (const m of messages) {
    if (m.role === "user") history.push({ role: "user", content: m.content });
    else if (m.kind === "answer" || m.kind === "unsupported")
      history.push({ role: "assistant", content: Array.from(m.content).slice(0, ASSISTANT_LIMITS.answerMax).join("") });
  }
  history.push({ role: "user", content: question });
  let recent = history.slice(-ASSISTANT_LIMITS.historyMax);
  const size = (list: AssistantMessage[]) => list.reduce((sum, m) => sum + Array.from(m.content).length, 0);
  while (recent.length > 1 && size(recent) > ASSISTANT_LIMITS.totalMax) recent = recent.slice(1);
  // 첫 메시지가 답변이면 빼서 질문부터 시작
  while (recent.length > 1 && recent[0].role === "assistant") recent = recent.slice(1);
  return recent;
}

export function AssistantChat({ mode }: { mode: AssistantMode }) {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [context, setContext] = useState<AssistantContext>(EMPTY_CONTEXT);
  const [input, setInput] = useState("");
  const [pending, startTransition] = useTransition();
  const nextId = useRef(1);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const disabled = mode === "off" || mode === "misconfigured";

  // 새 메시지·로딩 표시가 생기면 대화 영역 맨 아래로 이동
  useEffect(() => {
    const box = scrollRef.current;
    if (box) box.scrollTop = box.scrollHeight;
  }, [messages, pending]);

  // 입력 내용에 맞춰 입력창 높이 조절 (최대 약 5줄)
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 136)}px`;
  }, [input]);

  const send = (raw: string, base: UiMessage[] = messages) => {
    const question = raw.trim();
    if (!question || pending || disabled) return;
    if (Array.from(question).length > ASSISTANT_LIMITS.questionMax) return;

    const history = toHistory(base, question);
    const userMessage: UiMessage = { id: nextId.current++, role: "user", content: question };
    const withQuestion = [...base, userMessage];
    setMessages(withQuestion);
    setInput("");

    startTransition(async () => {
      let reply: UiMessage;
      try {
        const result = await askAssistant({ messages: history, context });
        const id = nextId.current++;
        if (result.status === "answer") {
          reply = { id, role: "assistant", kind: "answer", content: result.text, source: result.source, products: result.products, choices: result.choices };
          setContext(result.context);
        } else if (result.status === "unsupported") {
          reply = { id, role: "assistant", kind: "unsupported", content: result.text, source: "mock", products: [], choices: [] };
          setContext(result.context);
        } else if (result.status === "empty") {
          reply = { id, role: "assistant", kind: "empty" };
        } else {
          reply = { id, role: "assistant", kind: "error", code: result.code };
        }
      } catch {
        // 네트워크 끊김 등으로 Server Action 자체가 실패한 경우
        reply = { id: nextId.current++, role: "assistant", kind: "error", code: "LOAD_FAILED" };
      }
      setMessages((current) => [...current, reply]);
    });
  };

  /** 오류 답변을 지우고 같은 질문을 다시 보냄 */
  const retry = (errorId: number) => {
    const index = messages.findIndex((m) => m.id === errorId);
    const question = messages[index - 1];
    if (index < 1 || question?.role !== "user") return;
    send(question.content, messages.slice(0, index - 1));
  };

  const reset = () => {
    if (pending) return;
    setMessages([]);
    setContext(EMPTY_CONTEXT);
    setInput("");
    inputRef.current?.focus();
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    send(input);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // 한글 입력 조합 중의 Enter 는 글자 확정이므로 전송하지 않습니다.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send(input);
    }
  };

  const length = Array.from(input).length;

  return (
    <Card className="flex h-[calc(100dvh-15rem)] min-h-[460px] flex-col overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-ink">
            <SparkIcon size={16} />
            Easy ERP AI 비서
          </span>
          <ModeBadge mode={mode} />
        </div>
        <Button variant="ghost" size="sm" onClick={reset} disabled={pending || messages.length === 0}>
          <PlusIcon size={14} />새 대화
        </Button>
      </div>

      <ModeNotice mode={mode} />

      <div ref={scrollRef} role="log" aria-live="polite" aria-label="대화 내역" className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-5">
        {messages.length === 0 && !disabled && <Welcome onPick={(q) => send(q)} disabled={pending} />}
        {messages.map((m) =>
          m.role === "user" ? (
            <UserBubble key={m.id} content={m.content} />
          ) : (
            <AssistantBubble key={m.id} message={m} onPick={(q) => send(q)} onRetry={() => retry(m.id)} busy={pending} />
          ),
        )}
        {pending && <LoadingBubble />}
      </div>

      <div className="border-t border-line px-4 py-3 sm:px-5">
        {messages.length > 0 && !disabled && (
          <div className="-mx-1 mb-2 flex gap-1.5 overflow-x-auto px-1 pb-1" aria-label="추천 질문">
            {SUGGESTED_QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => send(q)}
                disabled={pending}
                className="shrink-0 rounded-full border border-line bg-surface px-3 py-1 text-xs text-ink-secondary transition-colors hover:bg-surface-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
              >
                {q}
              </button>
            ))}
          </div>
        )}
        <form onSubmit={onSubmit} className="flex items-end gap-2">
          <label htmlFor="assistant-input" className="sr-only">
            AI 비서에게 질문하기
          </label>
          <textarea
            id="assistant-input"
            ref={inputRef}
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            maxLength={ASSISTANT_LIMITS.questionMax}
            disabled={disabled}
            placeholder={disabled ? "지금은 AI 비서를 사용할 수 없어요" : "재고에 대해 물어보세요"}
            className="min-h-10 flex-1 resize-none rounded-control border border-line-strong bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-muted focus-visible:border-accent focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent/30 disabled:cursor-not-allowed disabled:bg-surface-sunken"
          />
          <Button type="submit" disabled={pending || disabled || length === 0} loading={pending}>
            {pending ? "답변 중…" : "보내기"}
          </Button>
        </form>
        <p className="mt-1.5 flex justify-between text-[11px] text-ink-muted">
          <span>Enter 전송 · Shift+Enter 줄바꿈 · 대화는 저장되지 않아요</span>
          <span className="tabular-nums">
            {length}/{ASSISTANT_LIMITS.questionMax}
          </span>
        </p>
      </div>
    </Card>
  );
}

function ModeBadge({ mode }: { mode: AssistantMode }) {
  if (mode === "openai") return <Badge tone="info">실제 AI</Badge>;
  if (mode === "mock" || mode === "openai-locked") return <Badge tone="warning">Mock · 실제 AI 아님</Badge>;
  return <Badge tone="muted">꺼짐</Badge>;
}

function ModeNotice({ mode }: { mode: AssistantMode }) {
  if (mode === "openai") return null;
  if (mode === "off" || mode === "misconfigured") {
    const m = ERROR_MESSAGES[mode === "off" ? "AI_DISABLED" : "AI_NOT_CONFIGURED"];
    return (
      <div className="border-b border-line px-4 py-3 sm:px-5">
        <Alert tone="info" title={m.title}>
          <p>{m.description}</p>
        </Alert>
      </div>
    );
  }
  return (
    <p className="border-b border-line bg-warning-soft px-4 py-2 text-xs leading-relaxed text-ink-secondary sm:px-5">
      <strong className="font-semibold text-ink">Mock 모드</strong> · 정해진 질문 유형(재고 현황, 품절, 재고 부족, 발주 우선순위, 상품별
      부족 수량, 이유)만 규칙으로 답해요. 자유로운 대화는 실제 AI 모드에서만 가능해요.
      {mode === "openai-locked" && " 실제 AI는 상품 관리 화면의 AI 재고 분석 카드에서 평가자 코드를 입력한 뒤 사용할 수 있어요."}
    </p>
  );
}

function Welcome({ onPick, disabled }: { onPick: (q: string) => void; disabled: boolean }) {
  return (
    <div className="mx-auto flex max-w-xl flex-col items-center py-6 text-center">
      <span className="mb-3 flex size-10 items-center justify-center rounded-full bg-accent-soft text-accent">
        <SparkIcon size={20} />
      </span>
      <p className="text-[15px] font-semibold text-ink">무엇을 도와드릴까요?</p>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-secondary">
        현재 등록된 상품과 재고를 바탕으로 답해요. 이전 질문에 이어서 &quot;이 상품은?&quot;처럼 물어볼 수도 있어요.
      </p>
      <div className="mt-5 grid w-full gap-2 sm:grid-cols-2">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => onPick(q)}
            disabled={disabled}
            className="rounded-control border border-line bg-surface px-3 py-2.5 text-left text-[13px] text-ink transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>
    </div>
  );
}

function UserBubble({ content }: { content: string }) {
  return (
    <div className="flex justify-end">
      <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-card bg-brand px-3.5 py-2.5 text-sm leading-relaxed text-ink-inverse">
        {content}
      </p>
    </div>
  );
}

function Avatar() {
  return (
    <span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
      <SparkIcon size={14} />
    </span>
  );
}

function AssistantBubble({
  message,
  onPick,
  onRetry,
  busy,
}: {
  message: Exclude<UiMessage, { role: "user" }>;
  onPick: (q: string) => void;
  onRetry: () => void;
  busy: boolean;
}) {
  return (
    <div className="flex gap-2.5">
      <Avatar />
      <div className="min-w-0 max-w-[85%] flex-1 space-y-2">
        {message.kind === "error" ? (
          <ErrorAnswer code={message.code} onRetry={onRetry} busy={busy} />
        ) : message.kind === "empty" ? (
          <div className="rounded-card border border-line bg-surface px-3.5 py-3 text-sm text-ink">
            <p className="font-medium">분석할 판매중 상품이 없어요.</p>
            <p className="mt-0.5 text-[13px] text-ink-secondary">상품을 먼저 등록하면 재고를 바탕으로 답해 드릴게요.</p>
            <LinkButton href="/products/new" size="sm" className="mt-2.5">
              <PlusIcon size={14} />
              상품 등록
            </LinkButton>
          </div>
        ) : (
          <>
            <Badge tone={message.source === "openai" ? "info" : "warning"}>
              {message.source === "openai" ? "실제 AI 답변" : "예시 응답 · 실제 AI 아님"}
            </Badge>
            <p className="whitespace-pre-wrap break-words rounded-card border border-line bg-surface px-3.5 py-2.5 text-sm leading-relaxed text-ink">
              {message.content}
            </p>
            {message.products.length > 0 && <ProductList products={message.products} />}
            {message.choices.length > 0 && (
              <div className="flex flex-wrap gap-1.5" aria-label="상품 선택">
                {message.choices.map((c) => (
                  <Button key={c.id} size="sm" variant="secondary" disabled={busy} onClick={() => onPick(c.name)}>
                    {c.name}
                  </Button>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ProductList({ products }: { products: AssistantProduct[] }) {
  return (
    <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
      {products.map((p) => {
        const badge = LEVEL_BADGE[p.level];
        return (
          <li key={p.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3.5 py-2.5">
            <Badge tone={badge.tone}>{badge.label}</Badge>
            <Link
              href={productHref(p.id)}
              className="min-w-0 truncate text-sm font-medium text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-accent"
            >
              {p.name}
            </Link>
            <span className="ml-auto text-xs text-ink-secondary tabular-nums">
              재고 {p.stock} · 안전재고 {p.safety} ·{" "}
              {p.level === "low" && p.shortage === 0 ? "안전재고 도달" : `부족 ${p.shortage}`}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function ErrorAnswer({ code, onRetry, busy }: { code: AssistantErrorCode; onRetry: () => void; busy: boolean }) {
  const m = ERROR_MESSAGES[code];
  return (
    <Alert tone={code === "AI_DISABLED" || code === "AI_NOT_CONFIGURED" ? "info" : "danger"} title={m.title}>
      <p>{m.description}</p>
      {m.retry && (
        <Button size="sm" variant="secondary" className="mt-2" onClick={onRetry} disabled={busy}>
          다시 시도
        </Button>
      )}
    </Alert>
  );
}

function LoadingBubble() {
  return (
    <div className="flex gap-2.5">
      <Avatar />
      <p className="inline-flex items-center gap-2 rounded-card border border-line bg-surface px-3.5 py-2.5 text-[13px] text-ink-secondary">
        <Spinner size={14} />
        답변을 만들고 있어요…
      </p>
    </div>
  );
}
