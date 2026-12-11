-- ═══════════════════════════════════════════════════════════════
-- [초안 v3 · 미실행 · 개발 DB 전용] 006_dev_concurrency_test.sql — SQL 006 동시성 검증용 임시 함수
--
-- ⚠️ 개발용 Easy-erp 에서만 실행합니다. 평가용 easy-erp-preview 에는 절대 실행하지 않습니다.
-- ⚠️ SQL 006 v3 적용·검증 후, 별도 승인을 받고 실행합니다. 검증이 끝나면 맨 아래 "삭제" 블록으로 바로 지웁니다.
--
-- 목적: 서로 다른 연결 40개가 동시에 호출해도 하루 30회를 넘지 않는지 확인
--   - 서버 스크립트가 service_role 로 이 함수를 40번 동시에 호출합니다. (테스트 해시 40개, 모두 다름)
--   - 기록은 테스트 날짜 2000-01-02 에만 남습니다. → 오늘 실제 사용 기록과 섞이지 않음
--   - 기대: 'OK' 정확히 30건, 'DAILY_LIMIT' 10건, ai_usage_daily(2000-01-02).calls = 30
-- ═══════════════════════════════════════════════════════════════

begin;
create function public.ai_quota_concurrency_test(p_client_hash text)
returns text
language sql
security invoker
set search_path = ''
as $$
  select ai_quota.consume_ai_quota_at(p_client_hash, 30, date '2000-01-02', now());
$$;
revoke all on function public.ai_quota_concurrency_test(text) from public, anon, authenticated;
grant execute on function public.ai_quota_concurrency_test(text) to service_role;
commit;

-- 확인 (테스트 후, 읽기 전용)
--   select calls from public.ai_usage_daily where usage_date = '2000-01-02';                     -- 30
--   select count(*) from public.ai_usage_clients where usage_date = '2000-01-02' and calls = 1;  -- 30

-- 삭제 (테스트 직후 실행 · 이 임시 함수만 삭제, CASCADE 없음)
--   drop function public.ai_quota_concurrency_test(text);
-- 테스트 기록 정리는 006 파일의 "테스트 기록 정리" (2000년 행만) 를 승인 후 실행
