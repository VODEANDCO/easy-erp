-- ═══════════════════════════════════════════════════════════════
-- [초안 · 미실행] 007_seed_eval_products.sql — 평가용(easy-erp-preview) 테스트 상품 5개
--
-- ⚠️ 실행 승인 전입니다. 개발 환경 AI 기능 검증 이후, 승인을 받고 SQL Editor 에서 직접 실행합니다.
-- ⚠️ 실행 전 대시보드 왼쪽 위 프로젝트 이름이 "easy-erp-preview" 인지 반드시 확인합니다. (개발용 Easy-erp 에 실행하지 않음)
--
-- 원칙
--   - 기존 데이터는 삭제·수정·덮어쓰기 하지 않습니다. (INSERT 만 사용)
--   - 중복 실행 안전: SKU 가 이미 있으면 그 행은 건너뜁니다. (on conflict (sku) do nothing)
--     → 같은 SKU 의 기존 상품이 있으면 내용이 달라도 바꾸지 않습니다.
--   - 이미지 없음(image_path null), 판매중(active), 원가 미입력(null)
--   - 기존 products 제약조건 준수: 상품명 1~100자, SKU 대문자·숫자·-·_ 2~40자, 가격 원 단위 정수, 재고 0 이상,
--     카테고리는 앱 목록 값, 상품 최대 300개(트리거)
--   - is_low_stock 은 DB 가 자동 계산하므로 넣지 않습니다.
--
-- 예상 상태 (서버 분류 기준: 재고 0 = 품절, 재고 ≤ 안전재고 = 재고 부족, 그 외 = 정상)
--   EVAL-BODY-LOTION  데일리 바디로션   0 / 20  → 품절,     부족 20
--   EVAL-MOIST-CREAM  수분 보습크림     5 / 30  → 재고 부족, 부족 25
--   EVAL-BODY-WASH    저자극 바디워시  10 / 10  → 재고 부족, 부족 0 (안전재고 도달, 경계 사례)
--   EVAL-GREEN-TEA    녹차 티백        80 / 20  → 정상
--   EVAL-HAND-CREAM   데일리 핸드크림  50 / 15  → 정상
-- ═══════════════════════════════════════════════════════════════

-- ── 0. 실행 전 기록 (읽기 전용) ──
--   select count(*) from public.products;
--   select id, sku, name from public.products where sku like 'EVAL-%';   -- 이미 있는 EVAL 상품 (있으면 이번 실행에서 건너뜀)

-- ── 1. 등록 ──
-- returning 결과는 "이번 실행에서 실제로 새로 들어간 행"만 보여 줍니다. (이미 있던 SKU 는 나오지 않음)
-- ⚠️ 결과의 id 5개(또는 그 이하)를 그대로 복사해 보관합니다. 되돌리기는 이 id 로만 합니다.
insert into public.products (name, sku, category, price, cost, stock_quantity, safety_stock, status, description, image_path)
values
  ('데일리 바디로션',  'EVAL-BODY-LOTION', '생활용품', 12000, null,  0, 20, 'active', '평가용 테스트 상품입니다. (품절 예시)', null),
  ('수분 보습크림',    'EVAL-MOIST-CREAM', '생활용품', 18000, null,  5, 30, 'active', '평가용 테스트 상품입니다. (재고 부족 예시)', null),
  ('저자극 바디워시',  'EVAL-BODY-WASH',   '생활용품', 11000, null, 10, 10, 'active', '평가용 테스트 상품입니다. (재고 = 안전재고 예시)', null),
  ('녹차 티백',        'EVAL-GREEN-TEA',   '식품',      6500, null, 80, 20, 'active', '평가용 테스트 상품입니다. (정상 재고 예시)', null),
  ('데일리 핸드크림',  'EVAL-HAND-CREAM',  '생활용품',  8000, null, 50, 15, 'active', '평가용 테스트 상품입니다. (정상 재고 예시)', null)
on conflict (sku) do nothing
returning id, sku, name, stock_quantity, safety_stock, created_at;


-- ═══════════════════════════════════════════════════════════════
-- 2. 실행 후 확인 (읽기 전용)
--   select id, sku, name, category, price, stock_quantity, safety_stock, status, is_low_stock, image_path, created_at
--     from public.products
--    where sku like 'EVAL-%'
--    order by sku;
--   → 5행, 모두 status = active, image_path = null
--     is_low_stock: BODY-LOTION·MOIST-CREAM·BODY-WASH = true, GREEN-TEA·HAND-CREAM = false
--   select count(*) from public.products;   -- 실행 전 개수 + returning 행 수
--
-- 3. 되돌리기 (별도 승인 후에만)
--   - 1번 returning 으로 받은 id 만 넣습니다. SKU 만으로 지우지 않습니다. (같은 SKU 의 기존 상품 보호)
--   - id 와 SKU 를 함께 조건으로 걸어, 잘못 복사한 id 가 다른 상품을 지우지 않게 합니다.
--   - 먼저 select 로 대상 행을 확인한 뒤 같은 조건으로 delete 합니다.
--
--   select id, sku, name, created_at from public.products
--    where id in ('<returning id 1>', '<returning id 2>', '<returning id 3>', '<returning id 4>', '<returning id 5>')
--      and sku in ('EVAL-BODY-LOTION','EVAL-MOIST-CREAM','EVAL-BODY-WASH','EVAL-GREEN-TEA','EVAL-HAND-CREAM');
--
--   delete from public.products
--    where id in ('<returning id 1>', '<returning id 2>', '<returning id 3>', '<returning id 4>', '<returning id 5>')
--      and sku in ('EVAL-BODY-LOTION','EVAL-MOIST-CREAM','EVAL-BODY-WASH','EVAL-GREEN-TEA','EVAL-HAND-CREAM')
--   returning id, sku;   -- 삭제된 행 확인 (returning 으로 받은 개수와 같아야 함)
-- ═══════════════════════════════════════════════════════════════
