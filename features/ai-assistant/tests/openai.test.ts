import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";
import { computeInventoryFacts } from "../../inventory-analysis/calc.ts";
import { row } from "../../inventory-analysis/tests/fixtures.ts";
import { requestAssistantReply } from "../openai.ts";
import { buildAssistantInput } from "../prompt.ts";
import { verifyAssistantReply } from "../validate.ts";

/**
 * AI 비서 — 실제 OpenAI 대신 로컬 가짜 서버(127.0.0.1)로 공식 SDK 요청·응답 구조를 검증합니다.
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

const rows = [row({ name: "원두", stock: 0, safety: 5 }), row({ name: "우유", stock: 9, safety: 3 })];
const input = buildAssistantInput(rows, computeInventoryFacts(rows), [
  { role: "user", content: "품절 상품 알려줘" },
  { role: "assistant", content: "원두가 품절이에요." },
  { role: "user", content: "왜 먼저야?" },
]);
const options = () => ({ apiKey: "sk-fake-test-key-000000", model: "gpt-6-luna", baseURL, timeoutMs: 300 });

function json(res: ServerResponse, status: number, data: unknown) {
  res.writeHead(status, { "content-type": "application/json", "x-request-id": "req_test_1" });
  res.end(JSON.stringify(data));
}

function responseWith(text: string, status = "completed", incomplete: unknown = null) {
  return {
    id: "resp_test",
    object: "response",
    created_at: 0,
    status,
    model: "gpt-6-luna",
    incomplete_details: incomplete,
    output: [{ type: "message", id: "msg_test", status: "completed", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }],
    usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 },
  };
}

describe("AI 비서 OpenAI SDK 연동 (가짜 서버)", () => {
  test("정상 응답 → 파싱·서버 검증 통과, 요청 형식 확인 (대화 내역·데이터 분리)", async () => {
    const reply = { answer: "원두는 재고 0개인 품절 상태라 먼저 확인이 필요해요.", product_refs: ["P1"], needs_clarification: false };
    handler = (_req, res) => json(res, 200, responseWith(JSON.stringify(reply)));
    const result = await requestAssistantReply(input, options());
    assert.equal(result.ok, true);
    assert.ok(result.ok && verifyAssistantReply(result.raw, input).ok);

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
    // 상품 데이터·질문은 지시문이 아니라 input 메시지로만 전달
    assert.ok(!body.instructions.includes("원두"));
    assert.equal(body.input.length, 4);
    assert.equal(body.input[0].role, "user");
    assert.ok(body.input[0].content.includes("\"name\":\"원두\""));
    assert.deepEqual(body.input.slice(1).map((m: { role: string }) => m.role), ["user", "assistant", "user"]);
    assert.equal(body.input[3].content, "왜 먼저야?");
  });

  const statusCases = [
    [401, "AI_AUTH_FAILED"],
    [429, "AI_RATE_LIMITED"],
    [500, "AI_UPSTREAM_ERROR"],
  ] as const;
  for (const [status, code] of statusCases) {
    test(`HTTP ${status} → ${code}, 자동 재시도 없음(요청 1회)`, async () => {
      handler = (_req, res) => json(res, status, { error: { message: "test error", type: "test" } });
      assert.deepEqual(await requestAssistantReply(input, options()), { ok: false, code });
      assert.equal(requests.length, 1);
    });
  }

  test("시간 초과 → AI_TIMEOUT", async () => {
    handler = (_req, res) => {
      setTimeout(() => {
        if (!res.writableEnded) json(res, 200, responseWith("{}"));
      }, 1500);
    };
    assert.deepEqual(await requestAssistantReply(input, options()), { ok: false, code: "AI_TIMEOUT" });
  });

  test("깨진 JSON / 불완전 응답 → AI_INVALID_RESPONSE", async () => {
    handler = (_req, res) => json(res, 200, responseWith("{\"answer\": 원두"));
    assert.deepEqual(await requestAssistantReply(input, options()), { ok: false, code: "AI_INVALID_RESPONSE" });
    handler = (_req, res) => json(res, 200, responseWith("{\"answer\":\"원", "incomplete", { reason: "max_output_tokens" }));
    assert.deepEqual(await requestAssistantReply(input, options()), { ok: false, code: "AI_INVALID_RESPONSE" });
  });
});
