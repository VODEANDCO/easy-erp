"use client";

import Link from "next/link";
import { useActionState, useState, useTransition } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge, type BadgeTone } from "@/components/ui/badge";
import { Button, LinkButton } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { PlusIcon, SparkIcon } from "@/components/ui/icons";
import { Input } from "@/components/ui/form-controls";
import { LoadingLabel, Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/state";
import { productHref } from "@/features/products/url";
import { analyzeInventory, unlockEvaluatorAccess } from "../actions.ts";
import type { EvaluatorGate } from "../evaluator-server.ts";
import type { InventoryCounts, ReviewTarget } from "../calc.ts";
import { ANALYSIS_ERROR_MESSAGES } from "../messages.ts";
import type { AnalysisListItem, AnalysisErrorCode, InventoryAnalysisResult, Priority } from "../schema.ts";

/**
 * AI 재고 분석 카드 (/products 목록 위)
 * - 입력은 버튼 하나. 분석 중에는 버튼을 잠가 중복 요청을 막습니다. (서버도 횟수 제한)
 * - 숫자(개수·재고·안전재고·부족 수량)는 모두 서버 계산값입니다. AI 는 요약·우선순위·이유만.
 * - 분석 결과로 재고를 바꾸지 않습니다. 상품 이름을 누르면 기존 상세 화면으로 이동합니다.
 */

const PRIORITY_LABEL: Record<Priority, { label: string; tone: BadgeTone }> = {
  high: { label: "우선순위 높음", tone: "danger" },
  medium: { label: "우선순위 보통", tone: "warning" },
  low: { label: "우선순위 낮음", tone: "neutral" },
};

const timeFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul",
  hour: "2-digit",
  minute: "2-digit",
});

export function InventoryAnalysisPanel({ canCreate, evaluator }: { canCreate: boolean; evaluator: EvaluatorGate }) {
  const [result, setResult] = useState<InventoryAnalysisResult | null>(null);
  const [pending, startTransition] = useTransition();

  const run = () => {
    if (pending) return;
    startTransition(async () => {
      try {
        setResult(await analyzeInventory());
      } catch {
        // 네트워크 끊김 등으로 Server Action 자체가 실패한 경우
        setResult({ status: "failed", code: "LOAD_FAILED" });
      }
    });
  };

  return (
    <Card className="mb-5">
      <CardHeader
        title={
          <span className="inline-flex items-center gap-1.5">
            <SparkIcon size={16} />
            AI 재고 분석
          </span>
        }
        description="현재 재고를 분석해 발주 검토가 필요한 상품과 우선순위를 알려드려요."
        action={
          <Button size="sm" onClick={run} loading={pending} disabled={pending}>
            {pending ? "분석 중…" : result ? "다시 분석" : "AI 재고 분석"}
          </Button>
        }
      />
      {evaluator.enabled && <EvaluatorAccess initialUnlockedUntil={evaluator.unlockedUntil} />}
      <CardBody>
        {pending ? <AnalysisLoading /> : <AnalysisBody result={result} canCreate={canCreate} onRetry={run} />}
      </CardBody>
    </Card>
  );
}

function AnalysisLoading() {
  return (
    <div className="space-y-3">
      <LoadingLabel>AI가 재고를 분석하고 있어요</LoadingLabel>
      <p className="text-[13px] text-ink-secondary">AI가 재고를 분석하고 있어요… (최대 20초)</p>
      <Skeleton className="h-14 w-full" />
      <Skeleton className="h-10 w-full" />
      <Skeleton className="h-10 w-full" />
    </div>
  );
}

function AnalysisBody({
  result,
  canCreate,
  onRetry,
}: {
  result: InventoryAnalysisResult | null;
  canCreate: boolean;
  onRetry: () => void;
}) {
  if (!result) {
    return (
      <p className="text-[13px] leading-relaxed text-ink-secondary">
        버튼을 누르면 판매중 상품의 재고를 서버에서 계산하고, AI가 발주 검토 우선순위와 이유를 정리해요.
        상품 데이터는 바뀌지 않아요.
      </p>
    );
  }

  if (result.status === "failed") return <FailureNotice code={result.code} onRetry={onRetry} />;

  if (result.status === "empty") {
    return (
      <EmptyState
        className="py-8"
        title="분석할 상품이 없어요"
        description="판매중인 상품을 먼저 등록해 주세요."
        action={
          canCreate ? (
            <LinkButton href="/products/new" size="sm">
              <PlusIcon size={14} />
              상품 등록
            </LinkButton>
          ) : undefined
        }
      />
    );
  }

  if (result.status === "no_targets") {
    return (
      <div className="space-y-4">
        <CountsRow counts={result.facts.counts} />
        <EmptyState
          className="py-8"
          title="지금은 발주 검토가 필요한 상품이 없어요"
          description="모든 판매중 상품의 재고가 안전재고보다 많아요."
        />
      </div>
    );
  }

  if (result.status === "ai_failed") {
    return (
      <div className="space-y-4">
        <FailureNotice code={result.code} onRetry={onRetry} />
        <CountsRow counts={result.facts.counts} />
        <TargetList items={result.facts.targets.map((t) => ({ ...t, ai: null }))} showAiMissing={false} />
        <Disclaimer />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {result.source === "openai" ? (
          <Badge tone="info">실제 AI 분석</Badge>
        ) : (
          <Badge tone="warning">예시 응답 · 실제 AI 아님</Badge>
        )}
        <span className="text-xs text-ink-muted">{timeFormat.format(new Date(result.analyzedAt))} 분석</span>
      </div>
      <CountsRow counts={result.facts.counts} />
      <div className="rounded-control border border-line bg-surface-sunken px-3.5 py-3">
        <p className="mb-1 text-xs font-semibold text-ink-secondary">AI 요약</p>
        <p className="text-[13px] leading-relaxed text-ink">{result.summary}</p>
      </div>
      <TargetList items={result.items} showAiMissing />
      <Disclaimer />
    </div>
  );
}

function FailureNotice({ code, onRetry }: { code: AnalysisErrorCode; onRetry: () => void }) {
  const message = ANALYSIS_ERROR_MESSAGES[code];
  return (
    <Alert tone={code === "AI_DISABLED" || code === "AI_NOT_CONFIGURED" ? "info" : "danger"} title={message.title} live="polite">
      <p>{message.description}</p>
      {message.retry && (
        <Button size="sm" variant="secondary" className="mt-2" onClick={onRetry}>
          다시 시도
        </Button>
      )}
    </Alert>
  );
}

function CountsRow({ counts }: { counts: InventoryCounts }) {
  const tiles = [
    { label: "품절", value: counts.out, className: "text-danger" },
    { label: "재고 부족", value: counts.low, className: "text-warning" },
    { label: "정상", value: counts.normal, className: "text-ink" },
    { label: "판매중지 (분석 제외)", value: counts.inactive, className: "text-ink-muted" },
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {tiles.map((tile) => (
        <div key={tile.label} className="rounded-control border border-line px-3 py-2">
          <dt className="text-xs text-ink-secondary">{tile.label}</dt>
          <dd className={`text-lg font-semibold tabular-nums ${tile.className}`}>{tile.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function stockText(t: ReviewTarget) {
  const base = `재고 ${t.stock} · 안전재고 ${t.safety}`;
  if (t.level === "low" && t.shortage === 0) return `${base} · 안전재고 도달`;
  return `${base} · 부족 ${t.shortage}`;
}

function TargetList({ items, showAiMissing }: { items: AnalysisListItem[]; showAiMissing: boolean }) {
  return (
    <div>
      <p className="mb-2 text-xs font-semibold text-ink-secondary">
        발주 검토 대상 {items.length}개{" "}
        <span className="font-normal text-ink-muted">(부족 수량은 안전재고까지 모자란 수량이며, 발주 수량이 아니에요)</span>
      </p>
      <ul className="divide-y divide-line rounded-control border border-line">
        {items.map((item) => (
          <li key={item.id} className="space-y-1 px-3.5 py-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {item.ai ? (
                <Badge tone={PRIORITY_LABEL[item.ai.priority].tone}>{PRIORITY_LABEL[item.ai.priority].label}</Badge>
              ) : (
                showAiMissing && <Badge tone="muted">AI 분석 제외</Badge>
              )}
              <Badge tone={item.level === "out" ? "danger" : "warning"} dot>
                {item.level === "out" ? "품절" : "재고 부족"}
              </Badge>
              <Link href={productHref(item.id)} className="text-[13px] font-medium text-ink hover:underline">
                {item.name}
              </Link>
            </div>
            <p className="text-xs tabular-nums text-ink-secondary">{stockText(item)}</p>
            {item.ai && <p className="text-[13px] text-ink">{item.ai.reason}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Disclaimer() {
  return (
    <p className="text-xs leading-relaxed text-ink-muted">
      AI 의견은 참고용이에요. 발주와 재고 수정은 직접 확인한 뒤 진행하고, 재고 수량은 실제로 입고된 뒤에만 수정해 주세요.
    </p>
  );
}

/**
 * 평가자 접근 코드 (실제 AI 가 설정된 환경에서만 표시)
 * - 코드는 서버로만 전송되고 서버에서 확인합니다. 화면·브라우저 코드에는 정답 코드가 없습니다.
 * - 인증 전에는 예시 응답으로 체험할 수 있고, 인증 후에는 실제 AI 분석을 사용합니다. (서버가 호출 때마다 다시 확인)
 */
function EvaluatorAccess({ initialUnlockedUntil }: { initialUnlockedUntil: number | null }) {
  const [state, submit, pending] = useActionState(unlockEvaluatorAccess, null);
  const unlockedUntil = state?.ok ? state.unlockedUntil : initialUnlockedUntil;

  if (unlockedUntil) {
    return (
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3 text-xs text-ink-secondary">
        <Badge tone="info">평가자 인증됨</Badge>
        실제 AI 분석을 사용할 수 있어요 · {timeFormat.format(new Date(unlockedUntil))}까지
      </div>
    );
  }

  return (
    <form action={submit} className="space-y-2 border-b border-line px-5 py-3">
      <p className="text-xs text-ink-secondary">
        평가자이신가요? 전달받은 접근 코드를 입력하면 실제 AI 분석을 사용할 수 있어요. 코드가 없으면 예시 응답으로 체험할 수 있어요.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="evaluator-code" className="sr-only">
          평가자 접근 코드
        </label>
        <Input
          id="evaluator-code"
          name="code"
          type="password"
          autoComplete="off"
          maxLength={200}
          required
          placeholder="평가자 접근 코드"
          className="h-9 max-w-64"
          invalid={state?.ok === false}
        />
        <Button type="submit" size="sm" variant="secondary" loading={pending} disabled={pending}>
          확인
        </Button>
      </div>
      {state?.ok === false && (
        <p role="alert" className="text-xs text-danger">
          {state.message}
        </p>
      )}
    </form>
  );
}
