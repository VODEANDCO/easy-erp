-- ═══════════════════════════════════════════════════════════════
-- [초안 v3 · 미실행] 006_ai_usage_quota.sql — AI 재고 분석 호출량·평가자 코드 시도 제한
--
-- ⚠️ 실행 승인 전입니다. Supabase SQL Editor 에서 직접 실행하기 전에 반드시 별도 승인을 받습니다.
--    같은 파일을 개발용 Easy-erp → (검증 후) 평가용 easy-erp-preview 순서로 한 번씩 실행합니다.
--    개발용 동시성 테스트는 별도 파일 006_dev_concurrency_test.sql (개발 DB 전용, 끝나면 삭제) 로 합니다.
--
-- v3 변경: 핵심 함수를 기존 private 스키마가 아닌 AI 전용 스키마 ai_quota 에 둡니다.
--   → SQL 004 의 private 스키마·함수 5개·권한은 전혀 건드리지 않습니다.
--
-- 제한 (모두 DB 함수 안의 고정값 → 앱이 다른 값을 보내도 바뀌지 않음)
--   - 하루 전체 AI 호출 최대 30회  (앱 설정 AI_DAILY_LIMIT 은 이보다 "낮추는" 용도로만 반영)
--   - 요청자(익명 키)별 하루 AI 호출 최대 5회
--   - 요청자별 AI 호출 최소 간격 30초
--   - 요청자별 하루 평가자 코드 입력 최대 5회
--   - 날짜는 한국 시간(Asia/Seoul) 기준, 자정에 새 날짜 행으로 자동 초기화
--
-- 구조
--   - public 함수 2개 (서버가 RPC 로 호출, 기존 v2 와 같은 이름·인자 → 앱 코드 변경 없음)
--       날짜·시각을 받지 않고 항상 "지금"을 씁니다. → 모든 환경에서 API 로는 테스트 날짜를 지정할 수 없습니다.
--   - ai_quota 핵심 함수 2개: 날짜·시각을 인자로 받는 실제 로직.
--       ai_quota 스키마는 Data API 노출 목록에 없으므로 RPC 로 호출할 수 없고,
--       SQL Editor(DB 소유자)에서 테스트 날짜(2000년)로 검증할 때만 직접 씁니다.
--       테스트 날짜는 2000-01-01 ~ 2000-12-31 만 허용 → 실제 날짜 기록을 테스트로 조작할 수 없음.
--
-- 동작 원칙
--   - OpenAI 호출 "전"에 consume_ai_quota 로 1회를 확보합니다. 'OK' 일 때만 호출합니다.
--   - 평가자 코드는 확인 "전"에 consume_evaluator_attempt 로 시도 1회를 확보합니다. (맞든 틀리든 1회)
--   - 확인 + 증가를 한 트랜잭션에서 행 잠금(FOR UPDATE)으로 처리 → 동시 요청에도 상한 초과 불가
--   - 확보한 횟수는 OpenAI 호출이 실패해도 되돌리지 않습니다. (실패한 요청도 비용이 발생할 수 있음)
--   - 함수 호출이 실패하면 서버는 OpenAI 호출·코드 확인을 하지 않습니다. (fail-closed)
--
-- 날짜 변경 시점
--   - 자정 직전 요청은 "어제" 행, 직후 요청은 "오늘" 행을 잠급니다. 서로 다른 행이라 기다리지 않습니다.
--   - 요청자 기록 정리는 "어제보다 오래된" 실제 날짜 행만 지웁니다 → 자정 전후 진행 중인 요청의 행과 겹치지 않음.
--   - 테스트 날짜(2000년) 행은 자동 정리 대상에서 제외 (테스트 정리 SQL 로만 삭제)
--
-- 적용 원자성
--   - 전체를 begin … commit 으로 감쌉니다. 중간에 하나라도 실패하면 아무것도 만들어지지 않습니다.
--   - 이미 적용된 DB 에 다시 실행하면 create schema 에서 오류 → 전체 취소 (기존 기록 영향 없음)
--
-- 접근 권한 (최소 권한)
--   - 테이블 2개: RLS 켜고 정책 없음 + public/anon/authenticated 권한 회수, service_role 만 읽기·쓰기
--   - ai_quota 스키마: public/anon/authenticated 사용 권한 회수, service_role 만 USAGE
--   - 함수 4개: 만든 직후 public/anon/authenticated 실행 권한 회수, service_role 만 실행
--   - 모든 함수 SECURITY INVOKER (SECURITY DEFINER 없음), search_path = '' + 모든 객체를 스키마까지 적음
--
-- 개인정보 최소화: IP 원문 없이 HMAC-SHA256(비밀값, 한국 날짜|IP) 64자 해시만 저장
--
-- 기존 객체 영향: 없음 (products·profiles·businesses·memberships·private 스키마·SQL 004 함수·버킷 변경 없음)
-- 전제: PostgreSQL 15 이상, SQL Editor(postgres 역할)
-- ═══════════════════════════════════════════════════════════════


-- ── [0] 실행 전 읽기 전용 확인 (이 블록만 먼저 실행 · 아무것도 바꾸지 않음) ──
--   select
--     not exists (select 1 from pg_namespace where nspname = 'ai_quota')                 as ai_quota_schema_absent,   -- true 여야 함
--     to_regclass('public.ai_usage_daily')   is null                                     as daily_table_absent,       -- true 여야 함
--     to_regclass('public.ai_usage_clients') is null                                     as clients_table_absent,     -- true 여야 함
--     not exists (select 1 from pg_proc where proname in
--       ('consume_ai_quota','consume_evaluator_attempt','consume_ai_quota_at','consume_evaluator_attempt_at')) as functions_absent, -- true 여야 함
--     (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--       where n.nspname = 'private')                                                     as private_function_count,   -- 5 (변경 전 기준값, 실행 후에도 5)
--     has_schema_privilege('service_role', 'private', 'usage')                           as service_role_private_usage; -- false (실행 후에도 false)

begin;

-- ── 1. AI 전용 스키마 ───────────────────────────────────────────
create schema ai_quota;
comment on schema ai_quota is 'AI 재고 분석 사용량 제한 핵심 함수 (Data API 비노출, 서버 service_role 전용)';
revoke all on schema ai_quota from public, anon, authenticated;
grant usage on schema ai_quota to service_role;


-- ── 2. 테이블 ──────────────────────────────────────────────────
create table public.ai_usage_daily (
  usage_date  date        primary key,                 -- 한국 날짜 (2000년 날짜 = 테스트 기록)
  calls       integer     not null default 0,
  updated_at  timestamptz not null default now(),
  constraint ai_usage_daily_calls_range check (calls between 0 and 30)
);
comment on table public.ai_usage_daily is 'AI 재고 분석 하루 전체 호출 수 (한국 시간, 2000년 날짜는 테스트). 서버 전용';

create table public.ai_usage_clients (
  usage_date      date        not null,
  client_hash     text        not null,                -- HMAC-SHA256 hex 64자 (IP 원문 아님)
  calls           integer     not null default 0,      -- AI 호출 수 (최대 5)
  last_called_at  timestamptz,                         -- 마지막 AI 호출 확보 시각
  code_attempts   integer     not null default 0,      -- 평가자 코드 입력 시도 수 (최대 5)
  primary key (usage_date, client_hash),
  constraint ai_usage_clients_hash_format    check (client_hash ~ '^[0-9a-f]{64}$'),
  constraint ai_usage_clients_calls_range    check (calls between 0 and 5),
  constraint ai_usage_clients_attempts_range check (code_attempts between 0 and 5)
);
comment on table public.ai_usage_clients is 'AI 재고 분석 요청자별 호출·코드 시도 수 (익명 해시, 어제보다 오래된 기록은 자동 삭제). 서버 전용';


-- ── 3. 테이블 권한: 공개 사용자 차단, 서버(service_role)만 ─────────
alter table public.ai_usage_daily   enable row level security;
alter table public.ai_usage_clients enable row level security;
-- 정책 없음 → RLS 를 따르는 역할(anon, authenticated)은 행을 볼 수도 바꿀 수도 없음
revoke all on table public.ai_usage_daily   from public, anon, authenticated;
revoke all on table public.ai_usage_clients from public, anon, authenticated;
grant select, insert, update, delete on table public.ai_usage_daily   to service_role;
grant select, insert, update, delete on table public.ai_usage_clients to service_role;


-- ── 4. 핵심 로직 (ai_quota, 날짜·시각을 인자로 받음) ──────────────
-- 반환값: 'OK' | 'DAILY_LIMIT' | 'CLIENT_LIMIT' | 'TOO_SOON'
create function ai_quota.consume_ai_quota_at(
  p_client_hash  text,
  p_daily_limit  integer,
  p_day          date,
  p_now          timestamptz
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_daily_max     constant integer := 30;   -- 하루 전체 상한 (고정)
  c_client_max    constant integer := 5;    -- 요청자별 하루 상한 (고정)
  c_interval_secs constant integer := 30;   -- 요청자별 최소 간격 (고정)
  v_real_today    date    := (now() at time zone 'Asia/Seoul')::date;
  v_daily_limit   integer := least(greatest(coalesce(p_daily_limit, c_daily_max), 1), c_daily_max);
  v_daily_calls   integer;
  v_client_calls  integer;
  v_last_called   timestamptz;
begin
  if p_client_hash is null or p_client_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid client hash' using errcode = '22023';
  end if;
  -- 날짜는 "실제 오늘" 또는 "2000년 테스트 날짜"만 허용
  if p_day is null or (p_day <> v_real_today and p_day not between date '2000-01-01' and date '2000-12-31') then
    raise exception 'usage date must be today or a test date in year 2000' using errcode = '22023';
  end if;
  if p_now is null then
    raise exception 'timestamp required' using errcode = '22023';
  end if;

  -- (1) 그날 전체 행 생성 후 잠금 → 같은 날 요청은 여기서 한 줄로 줄 섬
  insert into public.ai_usage_daily (usage_date) values (p_day) on conflict (usage_date) do nothing;
  select calls into v_daily_calls from public.ai_usage_daily where usage_date = p_day for update;
  if v_daily_calls >= v_daily_limit then
    return 'DAILY_LIMIT';
  end if;

  -- (2) 요청자 행 (항상 전체 행 다음에 잠금 → 잠금 순서가 같아 교착 상태 없음)
  insert into public.ai_usage_clients (usage_date, client_hash) values (p_day, p_client_hash)
    on conflict (usage_date, client_hash) do nothing;
  select calls, last_called_at into v_client_calls, v_last_called
    from public.ai_usage_clients where usage_date = p_day and client_hash = p_client_hash for update;
  if v_client_calls >= c_client_max then
    return 'CLIENT_LIMIT';
  end if;
  if v_last_called is not null and p_now - v_last_called < make_interval(secs => c_interval_secs) then
    return 'TOO_SOON';
  end if;

  -- (3) 확보: 두 행을 함께 증가 (같은 트랜잭션)
  update public.ai_usage_clients set calls = calls + 1, last_called_at = p_now
   where usage_date = p_day and client_hash = p_client_hash;
  update public.ai_usage_daily set calls = calls + 1, updated_at = p_now
   where usage_date = p_day;

  -- (4) 정리: 실제 날짜 호출일 때만, 어제보다 오래된 실제 날짜 행 삭제 (2000년 테스트 행·어제 행은 남김)
  if p_day = v_real_today then
    delete from public.ai_usage_clients
     where usage_date < p_day - 1
       and usage_date > date '2000-12-31';
  end if;

  return 'OK';
end;
$$;

-- 반환값: 'OK' | 'ATTEMPT_LIMIT'  (요청자 행 하나만 잠금 → AI 호출 함수와 교착 상태 없음)
create function ai_quota.consume_evaluator_attempt_at(
  p_client_hash  text,
  p_day          date
)
returns text
language plpgsql
security invoker
set search_path = ''
as $$
declare
  c_attempt_max constant integer := 5;   -- 요청자별 하루 코드 입력 상한 (고정)
  v_real_today  date := (now() at time zone 'Asia/Seoul')::date;
  v_attempts    integer;
begin
  if p_client_hash is null or p_client_hash !~ '^[0-9a-f]{64}$' then
    raise exception 'invalid client hash' using errcode = '22023';
  end if;
  if p_day is null or (p_day <> v_real_today and p_day not between date '2000-01-01' and date '2000-12-31') then
    raise exception 'usage date must be today or a test date in year 2000' using errcode = '22023';
  end if;

  insert into public.ai_usage_clients (usage_date, client_hash) values (p_day, p_client_hash)
    on conflict (usage_date, client_hash) do nothing;
  select code_attempts into v_attempts
    from public.ai_usage_clients where usage_date = p_day and client_hash = p_client_hash for update;
  if v_attempts >= c_attempt_max then
    return 'ATTEMPT_LIMIT';
  end if;

  update public.ai_usage_clients set code_attempts = code_attempts + 1
   where usage_date = p_day and client_hash = p_client_hash;
  return 'OK';
end;
$$;


-- ── 5. 서버가 호출하는 함수 (public, v2 와 같은 이름·인자, 날짜·시각 인자 없음) ─
create function public.consume_ai_quota(p_client_hash text, p_daily_limit integer)
returns text
language sql
security invoker
set search_path = ''
as $$
  select ai_quota.consume_ai_quota_at(p_client_hash, p_daily_limit, (now() at time zone 'Asia/Seoul')::date, now());
$$;

create function public.consume_evaluator_attempt(p_client_hash text)
returns text
language sql
security invoker
set search_path = ''
as $$
  select ai_quota.consume_evaluator_attempt_at(p_client_hash, (now() at time zone 'Asia/Seoul')::date);
$$;


-- ── 6. 함수 권한 (만든 직후 PUBLIC 기본 실행 권한 회수 → service_role 만) ─
revoke all on function ai_quota.consume_ai_quota_at(text, integer, date, timestamptz) from public, anon, authenticated;
revoke all on function ai_quota.consume_evaluator_attempt_at(text, date)             from public, anon, authenticated;
revoke all on function public.consume_ai_quota(text, integer)                        from public, anon, authenticated;
revoke all on function public.consume_evaluator_attempt(text)                        from public, anon, authenticated;
grant execute on function ai_quota.consume_ai_quota_at(text, integer, date, timestamptz) to service_role;
grant execute on function ai_quota.consume_evaluator_attempt_at(text, date)             to service_role;
grant execute on function public.consume_ai_quota(text, integer)                        to service_role;
grant execute on function public.consume_evaluator_attempt(text)                        to service_role;

commit;


-- ═══════════════════════════════════════════════════════════════
-- 실행 후 확인 (SQL Editor) — 블록별로 하나씩 실행합니다.
--
-- [A] 권한·구조 확인 (읽기 전용, 데이터 변경 없음)
--   A-1 테이블 권한 — 기대: 0행
--   select grantee, table_name, privilege_type from information_schema.role_table_grants
--    where table_name in ('ai_usage_daily','ai_usage_clients') and grantee in ('anon','authenticated','PUBLIC');
--
--   A-2 함수 — 기대: 4행, security_definer 모두 false, service_role_exec 모두 true, 나머지 실행 권한 모두 false
--   select n.nspname as schema, p.proname as name, p.prosecdef as security_definer,
--          has_function_privilege('service_role',  p.oid, 'execute') as service_role_exec,
--          has_function_privilege('authenticated', p.oid, 'execute') as authenticated_exec,
--          has_function_privilege('anon',          p.oid, 'execute') as anon_exec,
--          p.proconfig as config
--     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--    where p.proname in ('consume_ai_quota','consume_evaluator_attempt','consume_ai_quota_at','consume_evaluator_attempt_at')
--    order by 1, 2;
--   -- config 는 모두 {search_path=""}
--
--   A-3 스키마 — 기대: service_role true, anon false, authenticated false
--   select has_schema_privilege('service_role',  'ai_quota', 'usage') as service_role_usage,
--          has_schema_privilege('anon',          'ai_quota', 'usage') as anon_usage,
--          has_schema_privilege('authenticated', 'ai_quota', 'usage') as authenticated_usage;
--
--   A-4 기존 객체 무변경 — 기대: 5 / false / products 5, profiles 0, businesses 0, memberships 0
--   select (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'private') as private_function_count,
--          has_schema_privilege('service_role', 'private', 'usage') as service_role_private_usage,
--          (select count(*) from public.products) as products, (select count(*) from public.profiles) as profiles,
--          (select count(*) from public.businesses) as businesses, (select count(*) from public.memberships) as memberships;
--
-- [B] 정상 동작 테스트 (테스트 날짜 2000-01-01, begin … rollback → 끝나면 기록이 남지 않음)
--   begin;
--   select ai_quota.consume_ai_quota_at(repeat('a',64), 30, '2000-01-01', '2000-01-01 10:00:00+09') as t1;  -- OK
--   select ai_quota.consume_ai_quota_at(repeat('a',64), 30, '2000-01-01', '2000-01-01 10:00:10+09') as t2;  -- TOO_SOON (10초 뒤)
--   select ai_quota.consume_ai_quota_at(repeat('a',64), 30, '2000-01-01', '2000-01-01 10:01:00+09') as t3;  -- OK
--   select ai_quota.consume_ai_quota_at(repeat('a',64), 30, '2000-01-01', '2000-01-01 10:02:00+09') as t4;  -- OK
--   select ai_quota.consume_ai_quota_at(repeat('a',64), 30, '2000-01-01', '2000-01-01 10:03:00+09') as t5;  -- OK
--   select ai_quota.consume_ai_quota_at(repeat('a',64), 30, '2000-01-01', '2000-01-01 10:04:00+09') as t6;  -- OK (요청자 5회째)
--   select ai_quota.consume_ai_quota_at(repeat('a',64), 30, '2000-01-01', '2000-01-01 10:05:00+09') as t7;  -- CLIENT_LIMIT
--   select ai_quota.consume_ai_quota_at(repeat('b',64), 5,  '2000-01-01', '2000-01-01 10:06:00+09') as t8;  -- DAILY_LIMIT (앱 상한 5, 이미 5회)
--   select ai_quota.consume_ai_quota_at(repeat('c',64), 99, '2000-01-01', '2000-01-01 10:07:00+09') as t9;  -- OK (99 → 30 고정)
--   select ai_quota.consume_evaluator_attempt_at(repeat('d',64), '2000-01-01') as e1;  -- OK
--   select ai_quota.consume_evaluator_attempt_at(repeat('d',64), '2000-01-01') as e2;  -- OK
--   select ai_quota.consume_evaluator_attempt_at(repeat('d',64), '2000-01-01') as e3;  -- OK
--   select ai_quota.consume_evaluator_attempt_at(repeat('d',64), '2000-01-01') as e4;  -- OK
--   select ai_quota.consume_evaluator_attempt_at(repeat('d',64), '2000-01-01') as e5;  -- OK (5회째)
--   select ai_quota.consume_evaluator_attempt_at(repeat('d',64), '2000-01-01') as e6;  -- ATTEMPT_LIMIT
--   select calls from public.ai_usage_daily where usage_date = '2000-01-01';          -- 6
--   rollback;
--   select count(*) from public.ai_usage_daily;   -- rollback 확인: 0
--
-- [C] 예상 오류 테스트 (한 줄씩 따로 실행 — 각각 오류 22023 이 나야 정상, 데이터 변경 없음)
--   select ai_quota.consume_ai_quota_at('not-a-hash', 30, '2000-01-01', now());
--   select ai_quota.consume_ai_quota_at(repeat('a',64), 30, '2026-01-01', now());   -- 오늘도 2000년도 아닌 날짜
--   select ai_quota.consume_evaluator_attempt_at(repeat('a',64), '1999-12-31');
--
-- [D] 한국 시간: select (now() at time zone 'Asia/Seoul')::date;   → 오늘 한국 날짜와 같은지
--
-- 테스트 기록 정리 (승인 후 · 2000년 날짜 행만 삭제 → 실제 사용 기록은 건드리지 않음)
--   delete from public.ai_usage_clients where usage_date between '2000-01-01' and '2000-12-31';
--   delete from public.ai_usage_daily   where usage_date between '2000-01-01' and '2000-12-31';
--
-- 롤백 (승인 후에만 · 한 트랜잭션 · CASCADE 사용 안 함)
--   - 006 이 만든 객체만 이름을 지정해 지웁니다. private 스키마·SQL 004 함수·기존 테이블은 대상이 아닙니다.
--   - drop schema 는 CASCADE 없이 실행 → ai_quota 안에 예상 밖 객체가 있으면 오류로 멈추고 전체 취소됩니다.
--   begin;
--   drop function public.consume_evaluator_attempt(text);
--   drop function public.consume_ai_quota(text, integer);
--   drop function ai_quota.consume_evaluator_attempt_at(text, date);
--   drop function ai_quota.consume_ai_quota_at(text, integer, date, timestamptz);
--   drop table public.ai_usage_clients;
--   drop table public.ai_usage_daily;
--   drop schema ai_quota;
--   commit;
-- ═══════════════════════════════════════════════════════════════
