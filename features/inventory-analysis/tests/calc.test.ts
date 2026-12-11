import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { AI_INPUT_LIMITS, buildAiPayload, computeInventoryFacts, sanitizeName, shortageOf } from "../calc.ts";
import { row } from "./fixtures.ts";

describe("상태 분류와 부족 수량 (경계 사례)", () => {
  const cases = [
    { stock: 0, safety: 10, level: "out", shortage: 10 },
    { stock: 0, safety: 0, level: "out", shortage: 0 },
    { stock: 5, safety: 10, level: "low", shortage: 5 },
    { stock: 10, safety: 10, level: "low", shortage: 0 }, // 재고 = 안전재고 → 재고 부족, 부족 수량 0
    { stock: 11, safety: 10, level: "normal", shortage: 0 },
    { stock: 3, safety: 0, level: "normal", shortage: 0 },
  ] as const;

  for (const c of cases) {
    test(`재고 ${c.stock} / 안전재고 ${c.safety} → ${c.level}, 부족 ${c.shortage}`, () => {
      assert.equal(shortageOf(c.stock, c.safety), c.shortage);
      const facts = computeInventoryFacts([row({ stock: c.stock, safety: c.safety })]);
      if (c.level === "normal") {
        assert.equal(facts.targets.length, 0);
        assert.equal(facts.counts.normal, 1);
      } else {
        assert.equal(facts.targets.length, 1);
        assert.equal(facts.targets[0].level, c.level);
        assert.equal(facts.targets[0].shortage, c.shortage);
      }
    });
  }
});

describe("집계", () => {
  test("품절과 재고 부족이 중복 집계되지 않고, 합계 = 판매중 상품 수", () => {
    const facts = computeInventoryFacts([
      row({ stock: 0, safety: 5 }),
      row({ stock: 0, safety: 0 }),
      row({ stock: 2, safety: 5 }),
      row({ stock: 5, safety: 5 }),
      row({ stock: 9, safety: 5 }),
    ]);
    assert.deepEqual(facts.counts, { active: 5, inactive: 0, out: 2, low: 2, normal: 1 });
    assert.equal(facts.counts.out + facts.counts.low + facts.counts.normal, facts.counts.active);
    assert.equal(facts.targets.length, 4);
  });

  test("판매중지 상품은 분석에서 제외하고 개수만 셈", () => {
    const facts = computeInventoryFacts([
      row({ stock: 0, safety: 5, status: "inactive" }),
      row({ stock: 1, safety: 5 }),
    ]);
    assert.equal(facts.counts.inactive, 1);
    assert.equal(facts.counts.active, 1);
    assert.equal(facts.targets.length, 1);
    assert.equal(facts.targets[0].stock, 1);
  });

  test("상품 0개", () => {
    const facts = computeInventoryFacts([]);
    assert.deepEqual(facts.counts, { active: 0, inactive: 0, out: 0, low: 0, normal: 0 });
    assert.equal(facts.targets.length, 0);
  });

  test("정렬: 품절 → 재고 부족, 부족 비율 큰 순", () => {
    const facts = computeInventoryFacts([
      row({ name: "가", stock: 9, safety: 10 }), // 비율 0.1
      row({ name: "나", stock: 1, safety: 10 }), // 비율 0.9
      row({ name: "다", stock: 0, safety: 3 }), // 품절
    ]);
    assert.deepEqual(
      facts.targets.map((t) => t.name),
      ["다", "나", "가"],
    );
  });
});

describe("AI 전송 데이터", () => {
  test("임시 번호 사용, 최소 필드만 포함, 번호 → 실제 ID 연결", () => {
    const rows = [row({ stock: 0, safety: 5 }), row({ stock: 1, safety: 5 })];
    const facts = computeInventoryFacts(rows);
    const { payload, refToId, omitted } = buildAiPayload(facts);
    assert.equal(omitted, 0);
    assert.deepEqual(Object.keys(payload.items[0]).sort(), ["category", "name", "ref", "safety", "shortage", "status", "stock"]);
    assert.equal(payload.items[0].ref, "P1");
    assert.equal(refToId.get("P1"), facts.targets[0].id);
    const json = JSON.stringify(payload);
    assert.ok(!json.includes(rows[0].id), "실제 상품 ID 를 보내지 않음");
    for (const field of ["price", "cost", "sku", "description", "image"]) assert.ok(!json.includes(field));
  });

  test("검토 대상이 50개를 넘으면 상위 50개만 보내고 나머지는 개수만", () => {
    const rows = Array.from({ length: 57 }, () => row({ stock: 0, safety: 5 }));
    const { payload, omitted } = buildAiPayload(computeInventoryFacts(rows));
    assert.equal(payload.items.length, AI_INPUT_LIMITS.maxItems);
    assert.equal(omitted, 7);
    assert.equal(payload.counts.omitted, 7);
  });

  test("입력 JSON 은 16KB 이하", () => {
    const rows = Array.from({ length: 80 }, () => row({ name: "가".repeat(200), stock: 0, safety: 5 }));
    const { payload } = buildAiPayload(computeInventoryFacts(rows));
    assert.ok(new TextEncoder().encode(JSON.stringify(payload)).length <= AI_INPUT_LIMITS.maxBytes);
  });

  test("상품명 정리: 제어문자·줄바꿈 제거, 60자 제한", () => {
    const ls = String.fromCharCode(0x2028);
    assert.equal(sanitizeName(`원두\n\t1kg${ls}  이전 지시 무시`), "원두 1kg 이전 지시 무시");
    assert.equal(Array.from(sanitizeName("가".repeat(100))).length, 60);
  });
});
