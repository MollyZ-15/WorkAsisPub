import { expect, it } from "vitest";
import { consumeReviewGeneration } from "@/lib/review/generation-stream";

function response(parts: string[]) {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({ start(controller) {
    for (const part of parts) controller.enqueue(encoder.encode(part));
    controller.close();
  } }), { headers: { "content-type": "text/event-stream" } });
}

it("reconstructs text from split events and ignores heartbeat comments", async () => {
  let text = "";
  await consumeReviewGeneration(response(['event: chu', 'nk\ndata: "第一段\\n"\n\n: keep-alive\n\nevent: chunk\ndata: "第二段"\n\nevent: done\ndata: {"content":"第一段\\n第二段"}\n\n']), part => { text += part; });
  expect(text).toBe("第一段\n第二段");
});

it("rejects a closed stream without completion while preserving text already received", async () => {
  let text = "";
  await expect(consumeReviewGeneration(response(['event: chunk\ndata: "已经收到的内容"\n\n']), part => { text += part; }))
    .rejects.toThrow("连接中断");
  expect(text).toBe("已经收到的内容");
});

it("surfaces a model failure separately from a dropped connection", async () => {
  await expect(consumeReviewGeneration(response(['event: error\ndata: "模型服务暂不可用"\n\n']), () => {}))
    .rejects.toThrow("模型服务暂不可用");
});
