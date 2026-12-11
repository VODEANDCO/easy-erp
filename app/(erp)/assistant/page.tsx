import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { PageHeader } from "@/components/layout/page-header";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { AssistantChat, type AssistantMode } from "@/features/ai-assistant/components/assistant-chat";
import { readAiConfig } from "@/features/inventory-analysis/config";
import { readEvaluatorGate } from "@/features/inventory-analysis/evaluator-server";

export const metadata: Metadata = { title: "AI 비서" };

export default function AssistantPage() {
  return (
    <>
      <PageHeader
        title="AI 비서"
        description="현재 상품·재고 데이터를 바탕으로 재고 현황과 발주 검토를 대화로 도와드려요. 상품 데이터는 바뀌지 않아요."
      />
      {/* 평가자 인증 쿠키는 요청 시점 데이터이므로 Suspense 안에서 읽습니다 (cacheComponents) */}
      <Suspense fallback={<AssistantSkeleton />}>
        <AssistantSection />
      </Suspense>
    </>
  );
}

async function AssistantSection() {
  // 모드는 빌드 시점이 아니라 요청 시점의 서버 환경 변수로 판단합니다.
  await connection();
  // 화면에는 모드 이름만 전달합니다. (키·비밀값은 전달하지 않음)
  const config = readAiConfig(process.env);
  let mode: AssistantMode;
  if (config.mode === "openai") {
    const gate = await readEvaluatorGate();
    mode = gate.enabled && gate.unlockedUntil !== null ? "openai" : "openai-locked";
  } else {
    mode = config.mode;
  }
  return <AssistantChat mode={mode} />;
}

function AssistantSkeleton() {
  return (
    <Card className="p-5">
      <div className="space-y-3">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    </Card>
  );
}
