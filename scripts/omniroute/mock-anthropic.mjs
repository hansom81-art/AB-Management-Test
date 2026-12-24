// 가짜 Anthropic Messages 서버. 실제 모델이 아니며 정해진 응답만 돌려준다.
// 첫 요청에는 Read 도구 호출을, 도구 결과를 받으면 그 내용을 확인한 최종 답을 스트리밍한다.
import http from "node:http";
// 사용법: node mock-anthropic.mjs <포트> <로그 파일> <읽게 할 파일> <그 파일에 든 표식>
import { appendFileSync } from "node:fs";
const [port, log, target, marker] = process.argv.slice(2);
http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    let b = {};
    try { b = JSON.parse(raw); } catch {}
    const results = JSON.stringify((b.messages ?? []).flatMap((m) => Array.isArray(m.content) ? m.content : [])
      .filter((c) => c.type === "tool_result"));
    const hasTool = (b.tools ?? []).some((t) => t.name === "Read");
    appendFileSync(log, JSON.stringify({ path: req.url, model: b.model, stream: !!b.stream, hasTool,
      toolResultOk: results.includes(marker), key: req.headers["x-api-key"] ?? req.headers.authorization }) + "\n");
    if (req.method !== "POST" || !req.url.includes("/messages")) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ data: [{ id: "mock-model", type: "model", display_name: "mock" }] }));
    }
    const content = hasTool && results === "[]"
      ? { type: "tool_use", id: "toolu_mock1", name: "Read", input: { file_path: target } }
      : { type: "text", text: results.includes(marker) ? "MOCK_E2E_OK" : "MOCK_PLAIN" };
    const msg = { id: "msg_mock", type: "message", role: "assistant", model: b.model, content: [],
      stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } };
    const stop = content.type === "tool_use" ? "tool_use" : "end_turn";
    if (!b.stream) {
      res.writeHead(200, { "content-type": "application/json" });
      return res.end(JSON.stringify({ ...msg, content: [content], stop_reason: stop }));
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    const send = (type, d) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`);
    const tool = content.type === "tool_use";
    send("message_start", { message: msg });
    send("content_block_start", { index: 0, content_block: tool ? { ...content, input: {} } : { type: "text", text: "" } });
    send("content_block_delta", { index: 0, delta: tool
      ? { type: "input_json_delta", partial_json: JSON.stringify(content.input) }
      : { type: "text_delta", text: content.text } });
    send("content_block_stop", { index: 0 });
    send("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
    send("message_stop", {});
    res.end();
  });
}).listen(Number(port), "127.0.0.1");
