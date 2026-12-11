"use client";

import Link from "next/link";
import { useSelectedLayoutSegment } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import {
  BoxIcon,
  CartIcon,
  ReceiptIcon,
  SettingsIcon,
  SparkIcon,
  SwapIcon,
} from "@/components/ui/icons";

type NavItem = {
  label: string;
  icon: ReactNode;
  /** 링크가 있으면 사용 가능한 메뉴, 없으면 "준비 중" */
  href?: string;
};

/**
 * 사이드바 메뉴
 * 동작하는 메뉴는 "상품 관리"와 "AI 비서"입니다.
 * 나머지는 링크 없이 "준비 중"으로만 보여주어 동작하는 것처럼 보이지 않게 합니다.
 */
const NAV_ITEMS: NavItem[] = [
  { label: "상품 관리", icon: <BoxIcon size={18} />, href: "/products" },
  { label: "AI 비서", icon: <SparkIcon size={18} />, href: "/assistant" },
  { label: "주문 관리", icon: <CartIcon size={18} /> },
  { label: "재고 입출고", icon: <SwapIcon size={18} /> },
  { label: "인보이스", icon: <ReceiptIcon size={18} /> },
  { label: "설정", icon: <SettingsIcon size={18} /> },
];

export function Logo() {
  return (
    <Link
      href="/products"
      className="flex items-center gap-2 rounded-control text-[15px] font-bold tracking-tight text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      <span className="flex size-7 items-center justify-center rounded-control bg-brand text-xs font-bold text-ink-inverse">
        E
      </span>
      Easy ERP
    </Link>
  );
}

/**
 * 현재 화면 표시는 주소 정보(요청 시점 데이터)가 필요하므로 Suspense 안에서 읽습니다. (cacheComponents)
 * 주소를 읽기 전에는 선택 표시 없이 같은 메뉴를 먼저 보여 줍니다.
 */
export function SidebarNav() {
  return (
    <Suspense fallback={<NavList segment={null} />}>
      <CurrentNavList />
    </Suspense>
  );
}

function CurrentNavList() {
  // (erp) 레이아웃 바로 아래 경로 이름: "products", "assistant"
  return <NavList segment={useSelectedLayoutSegment()} />;
}

function NavList({ segment }: { segment: string | null }) {
  return (
    <nav aria-label="주 메뉴" className="flex flex-col gap-0.5 px-3">
      <ul className="flex flex-col gap-0.5">
        {NAV_ITEMS.map((item) => {
          if (!item.href) return <DisabledItem key={item.label} item={item} />;
          // 현재 화면이 메뉴 주소(또는 그 아래 화면)이면 선택 상태로 표시
          const active = segment !== null && item.href === `/${segment}`;
          return (
            <li key={item.label}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={
                  active
                    ? "flex h-10 items-center gap-3 rounded-control bg-accent-soft px-3 text-sm font-semibold text-ink transition-colors hover:bg-accent-soft/80 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                    : "flex h-10 items-center gap-3 rounded-control px-3 text-sm text-ink-secondary transition-colors hover:bg-surface-sunken hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                }
              >
                <span className={active ? "text-accent" : undefined}>{item.icon}</span>
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function DisabledItem({ item }: { item: NavItem }) {
  return (
    <li>
      <span
        aria-disabled="true"
        className="flex h-10 cursor-not-allowed items-center gap-3 rounded-control px-3 text-sm text-ink-muted"
      >
        {item.icon}
        <span className="flex-1">{item.label}</span>
        <span className="rounded-full border border-line px-1.5 py-px text-[11px] font-medium text-ink-muted">
          준비 중
        </span>
      </span>
    </li>
  );
}
