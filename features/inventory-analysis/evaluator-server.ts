import "server-only";
import { cookies } from "next/headers";
import { readAiConfig } from "./config.ts";
import { EVALUATOR_COOKIE, verifyEvaluatorToken } from "./evaluator.ts";

/** 화면 표시용 평가자 상태 (요청 시점에 서버에서 계산) */
export type EvaluatorGate =
  /** 실제 AI 가 설정되지 않음(mock/off) → 코드 입력칸을 보여주지 않음 */
  | { enabled: false }
  /** 실제 AI 설정됨: 인증 전이면 unlockedUntil = null */
  | { enabled: true; unlockedUntil: number | null };

/** 쿠키의 평가자 인증을 서버에서 확인합니다. (실제 AI 호출 직전에도 다시 호출) */
export async function readEvaluatorGate(now: Date = new Date()): Promise<EvaluatorGate> {
  const config = readAiConfig(process.env);
  if (config.mode !== "openai") return { enabled: false };
  const token = (await cookies()).get(EVALUATOR_COOKIE)?.value;
  return { enabled: true, unlockedUntil: verifyEvaluatorToken(config.clientKeySecret, token, now) };
}
