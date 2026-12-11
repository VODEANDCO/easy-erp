import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";
import { buildAiPayload, computeInventoryFacts } from "../calc.ts";
import { buildMockResponse } from "../mock.ts";
import { requestAiReview } from "../openai.ts";
import { row } from "./fixtures.ts";

/**
 * 실제 OpenAI 대신 로컬 가짜 서버(127.0.0.1)로 공식 SDK 동작을 검증합니다.
 * 실제 API 호출·비용 없음. 가짜 키를 사용합니다.
 */

type Handler = (req: IncomingMessage, res: ServerResponse, body: string) => void;
let handler: Handler;
let requests: Array<{ url: string; auth: string | undefined; body: string }> = [];
let server: Server;
let baseURL = "";

before(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      requests.push({ url: req.url ?? "", auth: req.headers.authorization, body });
      handler(req, res, body);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  requests = [];
});

const facts = computeInventoryFacts([row({ name: "원두", stock: 0, safety: 5, }), row({ stock: 2, safety: 5 })]);
const { payload } = buildAiPayload(facts);
const options = () => ({ apiKey: "sk-fake-test-key-000000", model: "gpt-6-luna", baseURL, timeoutMs: 300 });

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "content-type": "application/json", "x-request-id": "req_test_1" });
  res.end(JSON.stringify(data));
}

function responseWith(content: unknown[], status = "completed", incomplete: unknown = null) {
  return {
    id: "resp_test",
    object: "response",
    created_at: 0,
    status,
    model: "gpt-6-luna",
    incomplete_details: incomplete,
    output: [{ type: "message", id: "msg_test", status: "completed", role: "assistant", content }],
    usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
  };
}

const textContent = (text: string) => [{ type: "output_text", text, annotations: [] }];

describe("OpenAI SDK 연동 (가짜 서버)", () => {
  test("정상 응답 → 파싱 성공, 요청 형식 확인", async () => {
    handler = (_req, res) => json(res, 200, responseWith(textContent(JSON.stringify(buildMockResponse(payload)))));
    const result = await requestAiReview(payload, options());
    assert.equal(result.ok, true);
    assert.equal(requests.length, 1);
    assert.equal(requests[0].url, "/v1/responses");
    assert.equal(requests[0].auth, "Bearer sk-fake-test-key-000000");
    const body = JSON.parse(requests[0].body);
    assert.equal(body.model, "gpt-6-luna");
    assert.equal(body.store, false);
    assert.equal(body.max_output_tokens, 4000);
    assert.equal(body.reasoning.effort, "low");
    assert.equal(body.text.format.type, "json_schema");
    assert.equal(body.text.format.strict, true);
    // 상품 데이터는 지시문이 아니라 입력 데이터로만 전달
    assert.deepEqual(JSON.parse(body.input), payload);
    assert.ok(!body.instructions.includes("원두"));
  });

  const statusCases = [
    [401, "AI_AUTH_FAILED"],
    [403, "AI_AUTH_FAILED"],
    [429, "AI_RATE_LIMITED"],
    [500, "AI_UPSTREAM_ERROR"],
    [503, "AI_UPSTREAM_ERROR"],
  ] as const;
  for (const [status, code] of statusCases) {
    test(`HTTP ${status} → ${code}, 자동 재시도 없음(요청 1회)`, async () => {
      handler = (_req, res) => json(res, status, { error: { message: "test error", type: "test" } });
      const result = await requestAiReview(payload, options());
      assert.deepEqual(result, { ok: false, code });
      assert.equal(requests.length, 1);
    });
  }

  test("시간 초과 → AI_TIMEOUT, 재시도 없음", async () => {
    handler = (_req, res) => {
      setTimeout(() => {
        if (!res.writableEnded) json(res, 200, responseWith(textContent("{}")));
      }, 1500);
    };
    const result = await requestAiReview(payload, options());
    assert.deepEqual(result, { ok: false, code: "AI_TIMEOUT" });
    assert.equal(requests.length, 1);
  });

  test("깨진 JSON 응답 → AI_INVALID_RESPONSE", async () => {
    handler = (_req, res) => json(res, 200, responseWith(textContent("{\"summary\": 품절")));
    assert.deepEqual(await requestAiReview(payload, options()), { ok: false, code: "AI_INVALID_RESPONSE" });
  });

  test("스키마 불일치 응답 → AI_INVALID_RESPONSE", async () => {
    handler = (_req, res) => json(res, 200, responseWith(textContent(JSON.stringify({ summary: "요약" }))));
    assert.deepEqual(await requestAiReview(payload, options()), { ok: false, code: "AI_INVALID_RESPONSE" });
  });

  test("응답 거부(refusal) → AI_INVALID_RESPONSE", async () => {
    handler = (_req, res) => json(res, 200, responseWith([{ type: "refusal", refusal: "도와드릴 수 없어요." }]));
    assert.deepEqual(await requestAiReview(payload, options()), { ok: false, code: "AI_INVALID_RESPONSE" });
  });

  test("불완전 응답(토큰 상한) → AI_INVALID_RESPONSE", async () => {
    handler = (_req, res) =>
      json(res, 200, responseWith(textContent("{\"summary\":\"품절"), "incomplete", { reason: "max_output_tokens" }));
    assert.deepEqual(await requestAiReview(payload, options()), { ok: false, code: "AI_INVALID_RESPONSE" });
  });
});
