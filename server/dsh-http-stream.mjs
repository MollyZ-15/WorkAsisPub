import { randomBytes } from "node:crypto";
import WebSocket from "ws";

const MAX_FRAME = 4 * 1024 * 1024;
const MAX_QUEUE = 16 * 1024 * 1024;

/** Authenticated HTTP carrier for the existing native read-stream mux only. */
export function createHttpStreamBridge({ upstreamAuthority, credential }) {
  const channels = new Map();
  let revision = 0;
  function answer(res, status, value) {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(status, {
      "content-type": "application/json",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    });
    res.end(value === undefined ? undefined : JSON.stringify(value));
  }
  function drop(id) {
    const channel = channels.get(id);
    if (!channel) return;
    channels.delete(id);
    channel.poll?.finish(410);
    channel.socket?.terminate();
  }
  function flush(channel) {
    if (!channel.poll || !channel.queue.length) return;
    const messages = [];
    let bytes = 0;
    while (channel.queue.length && bytes < MAX_FRAME) {
      const message = channel.queue.shift();
      const length = Buffer.byteLength(message);
      messages.push(message);
      bytes += length;
      channel.bytes -= length;
    }
    channel.poll.finish(200, { messages });
  }
  async function json(req) {
    const chunks = [];
    let bytes = 0;
    for await (const chunk of req) {
      bytes += chunk.length;
      if (bytes > MAX_FRAME) throw new Error("Invalid body");
      chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString() || "{}");
  }
  const cleanup = setInterval(() => {
    for (const [id, c] of channels) if (Date.now() - c.active > 60000) drop(id);
  }, 15000);
  cleanup.unref();
  return {
    async handle(req, res, owner) {
      const admitted = revision;
      const id = new URL(req.url, "http://localhost").searchParams.get("id");
      if (req.method === "POST" && !id) {
        let input;
        try {
          input = await json(req);
        } catch {
          answer(res, 400);
          return;
        }
        if (admitted !== revision || res.destroyed) {
          answer(res, 410);
          return;
        }
        if (
          !input ||
          Array.isArray(input) ||
          typeof input !== "object" ||
          Object.keys(input).length
        ) {
          answer(res, 400);
          return;
        }
        if (
          channels.size >= 32 ||
          [...channels.values()].filter((c) => c.owner === owner).length >= 4
        ) {
          answer(res, 429);
          return;
        }
        const channelId = randomBytes(24).toString("hex");
        // Reserve a slot before awaiting native admission to bound concurrent opens.
        const c = {
          owner,
          active: Date.now(),
          queue: [],
          bytes: 0,
          poll: undefined,
          socket: undefined,
        };
        channels.set(channelId, c);
        try {
          const cookie = await credential();
          if (channels.get(channelId) !== c || res.destroyed)
            throw new Error("Channel closed");
          const socket = new WebSocket(
            `ws://${upstreamAuthority}/api/remote.mux`,
            {
              headers: { cookie, origin: `http://${upstreamAuthority}` },
              maxPayload: MAX_FRAME,
              handshakeTimeout: 5000,
            },
          );
          c.socket = socket;
          socket.on("message", (data, binary) => {
            if (binary) {
              drop(channelId);
              return;
            }
            const text = data.toString();
            c.bytes += Buffer.byteLength(text);
            if (c.bytes > MAX_QUEUE) {
              drop(channelId);
              return;
            }
            c.queue.push(text);
            flush(c);
          });
          socket.on("close", () => drop(channelId));
          socket.on("error", () => drop(channelId));
          await new Promise((resolve, reject) => {
            socket.once("open", resolve);
            socket.once("error", reject);
            socket.once("close", () =>
              reject(new Error("Native stream closed")),
            );
          });
          if (channels.get(channelId) !== c || res.destroyed)
            throw new Error("Channel closed");
          answer(res, 201, { id: channelId });
        } catch {
          drop(channelId);
          answer(res, 503);
        }
        return;
      }
      const c = channels.get(id);
      if (!c || c.owner !== owner) {
        answer(res, 404);
        return;
      }
      c.active = Date.now();
      if (req.method === "DELETE") {
        drop(id);
        answer(res, 204);
        return;
      }
      if (req.method === "POST") {
        let input;
        try {
          input = await json(req);
        } catch {
          answer(res, 400);
          return;
        }
        if (
          !input ||
          Object.keys(input).some((k) => k !== "messages") ||
          !Array.isArray(input.messages) ||
          !input.messages.length ||
          input.messages.length > 16 ||
          input.messages.some(
            (m) => typeof m !== "string" || Buffer.byteLength(m) > MAX_FRAME,
          )
        ) {
          answer(res, 400);
          return;
        }
        if (
          c.socket?.readyState !== WebSocket.OPEN ||
          c.socket.bufferedAmount > MAX_QUEUE
        ) {
          drop(id);
          answer(res, 410);
          return;
        }
        for (const message of input.messages) c.socket.send(message);
        answer(res, 204);
        return;
      }
      if (req.method !== "GET") {
        answer(res, 405);
        return;
      }
      if (c.poll) {
        answer(res, 409);
        return;
      }
      const timer = setTimeout(() => poll.finish(200, { messages: [] }), 25000);
      const abandoned = () => poll.finish();
      const poll = {
        finish(status, value) {
          clearTimeout(timer);
          res.removeListener("close", abandoned);
          if (c.poll === poll) c.poll = undefined;
          if (status) answer(res, status, value);
        },
      };
      c.poll = poll;
      res.once("close", abandoned);
      flush(c);
    },
    closeAll() {
      revision++;
      for (const id of channels.keys()) drop(id);
    },
    dispose() {
      clearInterval(cleanup);
      this.closeAll();
    },
  };
}
