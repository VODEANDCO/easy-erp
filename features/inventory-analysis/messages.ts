import type { AnalysisErrorCode } from "./schema.ts";

/** 실패 코드 → 화면 안내 (retry: "다시 시도" 버튼 표시 여부) */
export const ANALYSIS_ERROR_MESSAGES: Record<
  AnalysisErrorCode,
  { title: string; description: string; retry: boolean }
> = {
  ACCESS_DENIED: {
    title: "재고 정보에 접근할 수 없어요",
    description: "상품 조회 권한이 확인되지 않아 분석할 수 없어요.",
    retry: false,
  },
  LOAD_FAILED: {
    title: "재고 정보를 불러오지 못했어요",
    description: "잠시 후 다시 시도해 주세요.",
    retry: true,
  },
  AI_DISABLED: {
    title: "AI 분석 기능이 현재 꺼져 있어요",
    description: "아래 재고 현황은 서버에서 계산한 값으로 정상적으로 확인할 수 있어요.",
    retry: false,
  },
  AI_NOT_CONFIGURED: {
    title: "AI 분석이 아직 설정되지 않았어요",
    description: "관리자에게 문의해 주세요. 아래 재고 현황은 정상적으로 확인할 수 있어요.",
    retry: false,
  },
  AI_QUOTA_EXCEEDED: {
    title: "오늘 AI 분석 가능 횟수를 모두 사용했어요",
    description: "데모 비용 보호를 위해 하루 사용 횟수를 제한하고 있어요. 내일 다시 시도해 주세요.",
    retry: false,
  },
  AI_CLIENT_LIMITED: {
    title: "오늘 이 접속 환경의 AI 분석 횟수를 모두 사용했어요",
    description: "데모 비용 보호를 위한 제한이에요. 내일 다시 시도해 주세요.",
    retry: false,
  },
  AI_TOO_SOON: {
    title: "조금 전에 분석을 요청했어요",
    description: "30초 정도 지난 뒤 다시 시도해 주세요.",
    retry: true,
  },
  AI_QUOTA_CHECK_FAILED: {
    title: "지금은 AI 분석을 사용할 수 없어요",
    description: "사용량을 확인하지 못해 안전을 위해 분석을 멈췄어요. 잠시 후 다시 시도해 주세요.",
    retry: true,
  },
  AI_TIMEOUT: {
    title: "AI 응답이 늦어 분석을 멈췄어요",
    description: "잠시 후 다시 시도해 주세요.",
    retry: true,
  },
  AI_AUTH_FAILED: {
    title: "AI 서비스 인증에 실패했어요",
    description: "관리자에게 문의해 주세요.",
    retry: false,
  },
  AI_RATE_LIMITED: {
    title: "AI 서비스 요청이 많아 지금은 처리할 수 없어요",
    description: "잠시 후 다시 시도해 주세요.",
    retry: true,
  },
  AI_UPSTREAM_ERROR: {
    title: "AI 서비스에 일시적인 문제가 있어요",
    description: "잠시 후 다시 시도해 주세요.",
    retry: true,
  },
  AI_INVALID_RESPONSE: {
    title: "AI 분석 결과를 확인하지 못했어요",
    description: "검증을 통과하지 못한 결과는 표시하지 않아요. 아래 서버 계산 결과를 참고하고, 다시 시도해 주세요.",
    retry: true,
  },
};
