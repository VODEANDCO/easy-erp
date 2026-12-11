import { Alert } from "@/components/ui/alert";
import { LinkButton } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { InfoIcon } from "@/components/ui/icons";
import { EmptyState } from "@/components/ui/state";

/**
 * 평가용 읽기 전용 데모 안내 (PRODUCTS_DEMO_READONLY=true)
 * 화면 안내일 뿐이며, 실제 차단은 각 Server Action 이 서버에서 합니다.
 */
export function ReadOnlyBanner({ className }: { className?: string }) {
  return (
    <Alert tone="info" title="평가용 읽기 전용 데모입니다" className={className}>
      테스트 상품으로 조회와 AI 재고 분석을 체험할 수 있어요. 상품 등록·수정·삭제는 이 환경에서 막혀 있어요.
    </Alert>
  );
}

/** 등록·수정 화면 대신 보여주는 안내 */
export function ReadOnlyBlocked({ backHref = "/products" }: { backHref?: string }) {
  return (
    <Card>
      <EmptyState
        icon={<InfoIcon size={22} />}
        title="평가용 읽기 전용 데모에서는 변경할 수 없어요"
        description="이 환경에서는 상품 등록·수정·삭제가 막혀 있어요. 조회와 AI 재고 분석은 이용할 수 있어요."
        action={
          <LinkButton href={backHref} variant="secondary">
            돌아가기
          </LinkButton>
        }
      />
    </Card>
  );
}
