/**
 * AI 재고 분석 설정 (서버 환경 변수, 모두 NEXT_PUBLIC_ 아님)
 *
 *   AI_ANALYSIS_MODE      정확히 "openai" 또는 "mock" 일 때만 동작. 그 외(미설정 포함)는 꺼짐 → 긴급 차단 스위치
 *   OPENAI_API_KEY        openai 모드 필수
 *   OPENAI_MODEL          모델 ID (기본 gpt-6-luna). 코드 수정 없이 교체 가능
 *   AI_CLIENT_KEY_SECRET  openai 모드 필수(32자 이상). 요청자별 횟수 제한용 익명 키(HMAC) 생성에 사용
 *   AI_DAILY_LIMIT        하루 전체 호출 상한 (1~30, 기본 30). DB 함수도 30을 넘지 못하게 막습니다.
 *   AI_EVALUATOR_CODE     openai 모드 필수(16자 이상). 평가자 접근 코드. 인증된 평가자만 실제 AI 호출 (evaluator.ts)
 *
 * 설정 값은 로그·화면에 출력하지 않습니다.
 */

/** 평가자 접근 코드 최소 길이 (evaluator.ts 와 같은 값) */
export const EVALUATOR_CODE_MIN = 16;

export const DEFAULT_OPENAI_MODEL = "gpt-6-luna";
export const MAX_DAILY_LIMIT = 30;
/** 요청자(익명 키)별 하루 상한 / 최소 간격(초) — 실제 강제는 DB 함수 고정값(SQL 006). 안내 문구용 */
export const CLIENT_DAILY_LIMIT = 5;
export const CLIENT_MIN_INTERVAL_SECONDS = 30;

export const OPENAI_REQUEST = {
  timeoutMs: 20_000,
  maxRetries: 0,
  maxOutputTokens: 4_000,
  reasoningEffort: "low",
} as const;

export type AiConfig =
  | { mode: "off" }
  | { mode: "mock" }
  | { mode: "misconfigured" }
  | {
      mode: "openai";
      apiKey: string;
      model: string;
      clientKeySecret: string;
      dailyLimit: number;
      evaluatorCode: string;
    };

type Env = Record<string, string | undefined>;

const MODEL_PATTERN = /^[a-z0-9][a-z0-9.\-]{1,63}$/;

export function readAiConfig(env: Env): AiConfig {
  const mode = env.AI_ANALYSIS_MODE;
  if (mode === "mock") return { mode: "mock" };
  if (mode !== "openai") return { mode: "off" };

  const apiKey = env.OPENAI_API_KEY?.trim() ?? "";
  const model = env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
  const clientKeySecret = env.AI_CLIENT_KEY_SECRET ?? "";
  const rawLimit = env.AI_DAILY_LIMIT?.trim();
  const dailyLimit = rawLimit === undefined || rawLimit === "" ? MAX_DAILY_LIMIT : Number(rawLimit);
  const evaluatorCode = env.AI_EVALUATOR_CODE ?? "";

  if (
    apiKey.length < 20 ||
    !MODEL_PATTERN.test(model) ||
    clientKeySecret.length < 32 ||
    evaluatorCode.length < EVALUATOR_CODE_MIN ||
    !Number.isInteger(dailyLimit) ||
    dailyLimit < 1 ||
    dailyLimit > MAX_DAILY_LIMIT
  ) {
    return { mode: "misconfigured" };
  }
  return { mode: "openai", apiKey, model, clientKeySecret, dailyLimit, evaluatorCode };
}
