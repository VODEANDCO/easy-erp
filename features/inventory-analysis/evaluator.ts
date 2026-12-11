import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { EVALUATOR_CODE_MIN, type AiConfig } from "./config.ts";

export { EVALUATOR_CODE_MIN };

/**
 * 평가자 접근 코드 (회원가입·로그인 없이 최소 범위)
 *
 * - 접근 코드는 서버 환경 변수 AI_EVALUATOR_CODE 에만 있습니다. (브라우저 코드·GitHub·README 에 없음)
 * - 코드 확인은 서버에서만, 입력 시도 횟수는 DB 함수로 제한합니다. (quota.ts consumeCodeAttempt)
 * - 확인에 성공하면 서명된 httpOnly 쿠키(24시간 만료)를 줍니다. 쿠키에는 만료 시각과 서명만 있고 코드는 없습니다.
 * - 실제 AI 를 호출할 때마다 서버가 쿠키 서명과 만료를 다시 확인합니다. 실패하면 OpenAI 를 호출하지 않고 예시 응답을 씁니다.
 * - 서명 키는 AI_CLIENT_KEY_SECRET 에서 용도 구분 문자열을 붙여 파생합니다. (익명 IP 해시와 섞이지 않음)
 */

export const EVALUATOR_COOKIE = "easyerp_ai_eval";
export const EVALUATOR_SESSION_MS = 24 * 60 * 60 * 1000;
export const EVALUATOR_CODE_INPUT_MAX = 200;
/** 요청자(익명 키)별 하루 코드 입력 시도 상한 — 실제 강제는 DB 함수 고정값(SQL 006). 안내용 */
export const EVALUATOR_ATTEMPT_LIMIT = 5;

function sessionKey(secret: string): Buffer {
  return createHmac("sha256", secret).update("easy-erp:evaluator-session:v1").digest();
}

function sign(secret: string, expiresAt: number): string {
  return createHmac("sha256", sessionKey(secret)).update(String(expiresAt)).digest("hex");
}

/** 쿠키 값: "<만료 ms>.<서명 64자>" */
export function createEvaluatorToken(secret: string, now: Date): { token: string; expiresAt: number } {
  const expiresAt = now.getTime() + EVALUATOR_SESSION_MS;
  return { token: `${expiresAt}.${sign(secret, expiresAt)}`, expiresAt };
}

/** 서명·만료 확인. 형식이 틀리거나 만료·위조면 null, 유효하면 만료 시각(ms) */
export function verifyEvaluatorToken(secret: string, token: string | undefined, now: Date): number | null {
  if (!token || token.length > 100) return null;
  const match = /^(\d{13})\.([0-9a-f]{64})$/.exec(token);
  if (!match) return null;
  const expiresAt = Number(match[1]);
  // 만료됐거나, 비정상적으로 먼 미래(세션 길이 초과)면 거부
  if (expiresAt <= now.getTime() || expiresAt > now.getTime() + EVALUATOR_SESSION_MS) return null;
  const expected = Buffer.from(sign(secret, expiresAt), "hex");
  const actual = Buffer.from(match[2], "hex");
  return timingSafeEqual(expected, actual) ? expiresAt : null;
}

/** 길이와 상관없이 일정한 시간에 비교 (SHA-256 으로 길이를 맞춘 뒤 timingSafeEqual) */
export function evaluatorCodeMatches(input: string, expected: string): boolean {
  const a = createHash("sha256").update(input, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/**
 * 실제로 사용할 AI 모드
 * - openai 설정이어도 평가자 인증이 없으면 mock(예시 응답)으로 바꿉니다 → OpenAI 호출 없음
 */
export function resolveAiConfig(config: AiConfig, evaluatorVerified: boolean): AiConfig {
  if (config.mode === "openai" && !evaluatorVerified) return { mode: "mock" };
  return config;
}
