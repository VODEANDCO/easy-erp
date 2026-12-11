import { createHmac } from "node:crypto";
import type { AiFailureCode } from "./schema.ts";

/**
 * AI 호출 사용량 확보 (OpenAI 호출 "전"에 실행)
 *
 * - 실제 횟수 판단은 Supabase 함수 public.consume_ai_quota 가 한 번의 트랜잭션으로 처리합니다.
 *   (하루 전체 30회·요청자별 5회·최소 간격 30초는 DB 함수 안의 고정값, 한국 시간 기준 날짜, 동시 요청에도 초과 불가)
 *   앱은 하루 전체 상한(AI_DAILY_LIMIT)만 보내며, DB 는 30을 넘는 값을 30으로 고정합니다.
 *   SQL 초안: supabase/drafts/mission8/006_ai_usage_quota.sql (미실행)
 * - 서버리스 인스턴스 메모리 카운터는 사용하지 않습니다. (인스턴스가 여러 개라 전체 상한을 지킬 수 없음)
 * - 확보한 횟수는 OpenAI 호출이 실패해도 되돌리지 않습니다. (실패한 요청도 비용이 발생할 수 있음)
 * - 확인 자체가 실패하면 호출하지 않습니다. (fail-closed)
 */

export type QuotaDecision = "OK" | "DAILY_LIMIT" | "CLIENT_LIMIT" | "TOO_SOON";

/** Supabase rpc 호출을 감싼 함수 (테스트에서 가짜로 교체) */
export type QuotaRpc = (args: {
  p_client_hash: string;
  p_daily_limit: number;
}) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;

const DECISIONS: readonly string[] = ["OK", "DAILY_LIMIT", "CLIENT_LIMIT", "TOO_SOON"];

export type QuotaResult = { ok: true } | { ok: false; code: Extract<AiFailureCode, "AI_QUOTA_EXCEEDED" | "AI_CLIENT_LIMITED" | "AI_TOO_SOON" | "AI_QUOTA_CHECK_FAILED"> };

export async function consumeAiQuota(rpc: QuotaRpc, clientHash: string, dailyLimit: number): Promise<QuotaResult> {
  let decision: unknown;
  try {
    const { data, error } = await rpc({
      p_client_hash: clientHash,
      p_daily_limit: dailyLimit,
    });
    if (error) {
      console.error("[inventory-analysis] 사용량 확인 실패", { code: error.code, message: error.message });
      return { ok: false, code: "AI_QUOTA_CHECK_FAILED" };
    }
    decision = data;
  } catch {
    console.error("[inventory-analysis] 사용량 확인 실패", { code: "EXCEPTION" });
    return { ok: false, code: "AI_QUOTA_CHECK_FAILED" };
  }

  if (typeof decision !== "string" || !DECISIONS.includes(decision)) {
    console.error("[inventory-analysis] 사용량 확인 응답 형식 오류");
    return { ok: false, code: "AI_QUOTA_CHECK_FAILED" };
  }
  switch (decision as QuotaDecision) {
    case "OK":
      return { ok: true };
    case "DAILY_LIMIT":
      return { ok: false, code: "AI_QUOTA_EXCEEDED" };
    case "CLIENT_LIMIT":
      return { ok: false, code: "AI_CLIENT_LIMITED" };
    case "TOO_SOON":
      return { ok: false, code: "AI_TOO_SOON" };
  }
}

/** 한국 시간 기준 날짜 (YYYY-MM-DD) */
export function kstDate(now: Date): string {
  return new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * 요청자 익명 키: HMAC-SHA256(서버 비밀값, 한국 날짜 + 접속 IP) → 64자리 16진수
 * - IP 원문은 저장·기록하지 않습니다. 날짜가 바뀌면 키도 바뀌어 날짜 간 추적이 불가능합니다.
 * - IP 를 알 수 없으면 모두 같은 키("unknown")로 묶여 더 엄격하게 제한됩니다.
 */
export function clientHash(secret: string, ip: string | null, now: Date): string {
  return createHmac("sha256", secret)
    .update(`${kstDate(now)}|${ip ?? "unknown"}`)
    .digest("hex");
}

/**
 * 요청자 IP (익명 해시 재료로만 사용, 저장·로그 출력 안 함)
 *
 * - Vercel 에서만 헤더를 사용합니다. Vercel 공식 문서: x-real-ip 는 x-forwarded-for 와 같은 "요청한 클라이언트의 공인 IP"이며,
 *   Vercel 은 외부에서 들어온 X-Forwarded-For 를 덮어써 전달하지 않습니다(스푸핑 방지).
 *   → Vercel 이 설정하는 x-real-ip 만 읽고, 사용자가 넣을 수 있는 다른 헤더는 읽지 않습니다.
 * - Vercel 이 아닌 환경(로컬 개발 등)에서는 헤더를 누구나 조작할 수 있으므로 신뢰하지 않고 null 을 돌려줍니다.
 * - 헤더가 없거나 형식이 이상해도 null → 모든 요청이 같은 "unknown" 키로 묶여 더 엄격하게 제한됩니다.
 * - 한계: VPN·모바일 망 변경으로 IP 가 바뀌면 요청자별 제한은 우회됩니다. 비용 상한은 DB 의 하루 전체 30회 제한이 보장합니다.
 */
export function clientIpFrom(realIpHeader: string | null, onVercel: boolean): string | null {
  if (!onVercel) return null;
  const candidate = (realIpHeader ?? "").trim();
  if (!candidate || candidate.length > 45 || !/^[0-9a-fA-F:.]+$/.test(candidate)) return null;
  return candidate;
}

/** Vercel 런타임 여부 (Vercel 이 모든 배포 환경에 VERCEL=1 을 설정) */
export function isVercelRuntime(env: Record<string, string | undefined>): boolean {
  return env.VERCEL === "1";
}

/** 평가자 코드 입력 시도 1회 확보 (DB 함수 public.consume_evaluator_attempt). 실패하면 코드 확인을 하지 않음 */
export type AttemptRpc = (args: {
  p_client_hash: string;
}) => Promise<{ data: unknown; error: { code?: string; message?: string } | null }>;

export type AttemptResult = { ok: true } | { ok: false; reason: "ATTEMPT_LIMIT" | "CHECK_FAILED" };

/** 시도 상한(하루 5회)은 DB 함수 안의 고정값입니다. */
export async function consumeCodeAttempt(rpc: AttemptRpc, clientHash: string): Promise<AttemptResult> {
  try {
    const { data, error } = await rpc({ p_client_hash: clientHash });
    if (error) {
      console.error("[inventory-analysis] 코드 시도 확인 실패", { code: error.code, message: error.message });
      return { ok: false, reason: "CHECK_FAILED" };
    }
    if (data === "OK") return { ok: true };
    if (data === "ATTEMPT_LIMIT") return { ok: false, reason: "ATTEMPT_LIMIT" };
    console.error("[inventory-analysis] 코드 시도 확인 응답 형식 오류");
    return { ok: false, reason: "CHECK_FAILED" };
  } catch {
    console.error("[inventory-analysis] 코드 시도 확인 실패", { code: "EXCEPTION" });
    return { ok: false, reason: "CHECK_FAILED" };
  }
}
