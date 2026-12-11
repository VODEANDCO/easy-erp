import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { LinkButton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { AlertIcon, BoxIcon, SearchIcon, SparkIcon } from "@/components/ui/icons";
import { isProductsReadOnly } from "@/lib/auth/business-access";

export const metadata: Metadata = {
  title: { absolute: "Easy ERP — Excel보다 쉬운 ERP" },
  description: "소상공인을 위한 상품·재고 관리와 AI 재고 분석",
};

/**
 * 랜딩 페이지 (정적)
 * - DB·외부 API 를 호출하지 않으므로 Supabase 연결과 상관없이 항상 표시됩니다.
 * - 기존 디자인 토큰과 components/ui 만 사용합니다. ERP 화면(/products)과 레이아웃은 그대로입니다.
 * - 평가용 읽기 전용 안내는 서버 환경 변수(PRODUCTS_DEMO_READONLY)를 빌드 시점에 반영합니다.
 */
export default function LandingPage() {
  const readOnly = isProductsReadOnly();

  return (
    <div className="min-h-full bg-canvas">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-5">
          <span className="text-[15px] font-bold text-ink">Easy ERP</span>
          <LinkButton href="/products" size="sm">
            데모 시작
          </LinkButton>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-14 px-5 py-12 sm:py-16">
        {/* Hero */}
        <section className="space-y-5">
          <p className="text-sm font-medium text-accent">소상공인을 위한 상품·재고 관리</p>
          <h1 className="text-3xl font-bold leading-tight text-ink sm:text-5xl">Excel보다 쉬운 ERP</h1>
          <p className="max-w-2xl text-[15px] leading-relaxed text-ink-secondary">
            상품과 재고를 한 화면에서 관리하고, AI가 발주 검토가 필요한 상품을 우선순위와 이유로 정리해 드려요.
            복잡한 설정 없이 꼭 필요한 기능만 담았어요.
          </p>
          <div className="flex flex-wrap gap-2">
            <LinkButton href="/products">데모 시작하기</LinkButton>
            <LinkButton href="#ai" variant="secondary">
              AI 재고 분석 알아보기
            </LinkButton>
          </div>
        </section>

        {/* 기존 재고 관리의 어려움 + 대상 고객 */}
        <section className="grid gap-4 md:grid-cols-2">
          <Card className="p-5">
            <h2 className="text-[15px] font-semibold text-ink">엑셀 재고 관리, 이런 점이 힘들어요</h2>
            <ul className="mt-3 space-y-2 text-[13px] leading-relaxed text-ink-secondary">
              <li>· 상품이 늘수록 어떤 상품이 부족한지 한눈에 보기 어려워요</li>
              <li>· 품절을 늦게 알아채 판매 기회를 놓치기 쉬워요</li>
              <li>· 무엇을 먼저 발주 검토할지 매번 직접 따져 봐야 해요</li>
            </ul>
          </Card>
          <Card className="p-5">
            <h2 className="text-[15px] font-semibold text-ink">이런 분께 맞아요</h2>
            <ul className="mt-3 space-y-2 text-[13px] leading-relaxed text-ink-secondary">
              <li>· 엑셀로 상품·재고를 관리하는 소상공인</li>
              <li>· 복잡한 ERP 대신 꼭 필요한 기능만 원하는 소규모 사업자</li>
              <li>· 재고 확인과 발주 판단에 드는 시간을 줄이고 싶은 사장님</li>
            </ul>
          </Card>
        </section>

        {/* 기능 */}
        <section className="space-y-4">
          <h2 className="text-xl font-bold text-ink">주요 기능</h2>
          <div className="grid gap-4 md:grid-cols-3">
            <Feature icon={<BoxIcon size={18} />} title="상품 관리">
              상품 등록·수정·삭제와 이미지 관리, 검색·카테고리 필터·가격 정렬을 한 화면에서 할 수 있어요.
            </Feature>
            <Feature icon={<SearchIcon size={18} />} title="재고 상태 자동 표시">
              안전재고를 기준으로 품절과 재고 부족을 자동으로 표시하고, 재고 부족 상품만 모아 볼 수 있어요.
            </Feature>
            <Feature icon={<SparkIcon size={18} />} title="AI 재고 분석" badge="NEW">
              품절·재고 부족 상품의 발주 검토 우선순위와 이유를 AI가 정리해 드려요.
            </Feature>
          </div>
        </section>

        {/* AI 동작 방식 */}
        <section id="ai" className="scroll-mt-6 space-y-4">
          <h2 className="text-xl font-bold text-ink">AI 재고 분석은 이렇게 동작해요</h2>
          <ol className="grid gap-4 md:grid-cols-3">
            <Step n={1} title="서버가 정확히 계산">
              판매중 상품의 재고·안전재고·부족 수량을 서버 코드가 계산해요. 화면의 숫자는 모두 이 값이에요.
            </Step>
            <Step n={2} title="AI는 설명만">
              AI는 현황 요약, 검토 우선순위, 이유 문장만 작성해요. 판매량이나 발주 수량을 지어내지 않아요.
            </Step>
            <Step n={3} title="검증된 결과만 표시">
              서버가 AI 응답을 검증하고, 기준을 통과한 결과만 보여 드려요. 실패하면 서버 계산 결과를 그대로 보여 줘요.
            </Step>
          </ol>
          <p className="flex items-start gap-1.5 text-xs leading-relaxed text-ink-muted">
            <AlertIcon size={14} className="mt-px shrink-0" />
            부족 수량은 안전재고까지 모자란 수량이며 발주 수량이 아니에요. AI 분석은 재고를 바꾸지 않으며, 실제 발주와 재고
            수정은 직접 확인한 뒤 진행해 주세요.
          </p>
        </section>

        {/* 이용 방법 */}
        <section className="space-y-4">
          <h2 className="text-xl font-bold text-ink">이용 방법</h2>
          <ol className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
            {[
              ["상품 등록", "상품명, 가격, 재고, 안전재고를 입력해요"],
              ["재고 확인", "목록에서 품절·재고 부족 표시를 확인해요"],
              ["AI 분석", "[AI 재고 분석] 버튼으로 검토 우선순위를 받아요"],
              ["상세에서 관리", "상품을 눌러 상세 화면에서 직접 관리해요"],
            ].map(([title, text], i) => (
              <li key={title} className="rounded-card border border-line bg-surface p-4">
                <p className="text-xs font-semibold text-accent">STEP {i + 1}</p>
                <p className="mt-1 text-[14px] font-semibold text-ink">{title}</p>
                <p className="mt-1 text-[13px] text-ink-secondary">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* 평가용 데모 안내 */}
        <section className="space-y-4">
          <Alert tone="info" title={readOnly ? "평가용 읽기 전용 데모 안내" : "공개 데모 안내"}>
            <div className="space-y-1.5">
              {readOnly ? (
                <p>테스트 상품만 있는 읽기 전용 데모예요. 조회와 AI 재고 분석을 체험할 수 있고, 상품 등록·수정·삭제는 막혀 있어요.</p>
              ) : (
                <p>누구나 볼 수 있는 데모예요. 실제 상품·거래처·개인정보는 입력하지 말고 테스트 데이터만 사용해 주세요.</p>
              )}
              <p>
                AI 결과에는 출처가 표시돼요. <strong>“실제 AI 분석”</strong>은 OpenAI가 작성한 결과이고,{" "}
                <strong>“예시 응답 · 실제 AI 아님”</strong>은 규칙으로 만든 체험용 결과예요. 실제 AI 분석은 접근 코드를 받은
                평가자만 사용할 수 있어요.
              </p>
            </div>
          </Alert>
          <LinkButton href="/products">데모 시작하기</LinkButton>
        </section>
      </main>

      <footer className="border-t border-line bg-surface">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-2 px-5 py-5 text-xs text-ink-muted">
          <span>Easy ERP · Excel보다 쉬운 ERP</span>
          <Link href="https://github.com/VODEANDCO/easy-erp" className="hover:text-ink hover:underline">
            GitHub 저장소
          </Link>
        </div>
      </footer>
    </div>
  );
}

function Feature({ icon, title, badge, children }: { icon: ReactNode; title: string; badge?: string; children: ReactNode }) {
  return (
    <Card className="p-5">
      <div className="flex items-center gap-2">
        <span className="flex size-8 items-center justify-center rounded-full bg-accent-soft text-accent">{icon}</span>
        <h3 className="text-[15px] font-semibold text-ink">{title}</h3>
        {badge && <Badge tone="info">{badge}</Badge>}
      </div>
      <p className="mt-3 text-[13px] leading-relaxed text-ink-secondary">{children}</p>
    </Card>
  );
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <li className="rounded-card border border-line bg-surface p-5">
      <span className="flex size-7 items-center justify-center rounded-full bg-brand text-xs font-bold text-ink-inverse">{n}</span>
      <p className="mt-3 text-[14px] font-semibold text-ink">{title}</p>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-secondary">{children}</p>
    </li>
  );
}
