import express from "express";
import { WebSocketServer } from "ws";
import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const PORT = Number(process.env.PORT || 8787);
const MCP_TOKEN = process.env.MCP_TOKEN || "";
const BRIDGE_TOKEN = process.env.BRIDGE_TOKEN || "";
if (!MCP_TOKEN || !BRIDGE_TOKEN) {
  console.error("Set MCP_TOKEN and BRIDGE_TOKEN environment variables.");
  process.exit(1);
}

const app = express();
app.use(express.json({ limit: "1mb" }));
const wss = new WebSocketServer({ noServer: true });
let bridge = null;
const pending = new Map();

function auth(value, expected) {
  return typeof value === "string" && value === `Bearer ${expected}`;
}
function sendToBridge(action, args = {}) {
  if (!bridge || bridge.readyState !== 1) {
    throw new Error("TurboWarp extension is offline. Open TurboWarp and check the extension connection.");
  }
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("Browser bridge timeout (15s)."));
    }, 15000);
    pending.set(id, { resolve, reject, timer });
    bridge.send(JSON.stringify({ type: "command", id, action, args }));
  });
}
function makeMcpServer() {
  const server = new McpServer({ name: "turbowarp-control", version: "0.1.0" });
  const tool = (name, description, schema, action) => server.tool(name, description, schema, async (args) => {
    try {
      const result = await sendToBridge(action, args);
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: error.message }] };
    }
  });

  tool("tw_status", "Проверить, подключено ли расширение и открыт ли TurboWarp.", {}, "status");
  tool("tw_list_sprites", "Получить список спрайтов и сцены в открытом проекте.", {}, "list_sprites");
  tool("tw_move_sprite", "Переместить спрайт по координатам сцены.", {
    name: z.string().min(1), x: z.number().min(-10000).max(10000), y: z.number().min(-10000).max(10000)
  }, "move_sprite");
  tool("tw_set_sprite_size", "Установить размер спрайта в процентах.", {
    name: z.string().min(1), size: z.number().min(1).max(1000)
  }, "set_size");
  tool("tw_create_variable", "Создать переменную в текущем проекте.", {
    name: z.string().min(1).max(100), isCloud: z.boolean().optional()
  }, "create_variable");
  tool("tw_create_block", "Экспериментально создать Scratch VM block model для указанного спрайта/сцены. Передавайте корректный opcode и поля/inputs формата VM.", {
    target: z.string().default("Stage"),
    opcode: z.string().min(1),
    fields: z.record(z.any()).optional(),
    inputs: z.record(z.any()).optional(),
    x: z.number().optional(),
    y: z.number().optional()
  }, "create_block");
  return server;
}

app.get("/health", (_req, res) => res.json({ ok: true, bridgeConnected: !!bridge }));
app.post("/mcp", async (req, res) => {
  if (!auth(req.headers.authorization, MCP_TOKEN)) return res.status(401).json({ error: "Unauthorized" });
  const server = makeMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => { transport.close(); server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP request failed:", error);
    if (!res.headersSent) res.status(500).json({ error: "MCP request failed" });
  }
});
const httpServer = app.listen(PORT, () => console.log(`TurboWarp MCP bridge listening on :${PORT}`));
httpServer.on("upgrade", (req, socket, head) => {
  if (req.url?.split("?")[0] !== "/bridge") {
    socket.write("HTTP/1.1 404 Not Found\r\n\r\n"); socket.destroy(); return;
  }
  wss.handleUpgrade(req, socket, head, ws => wss.emit("connection", ws, req));
});
wss.on("connection", ws => {
  let authenticated = false;
  const authTimer = setTimeout(() => ws.close(4001, "Authentication timeout"), 5000);
  ws.on("message", raw => {
    let msg; try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (!authenticated) {
      if (msg.type !== "auth" || msg.token !== BRIDGE_TOKEN) {
        ws.close(4003, "Invalid bridge token"); return;
      }
      authenticated = true;
      clearTimeout(authTimer);
      if (bridge && bridge.readyState === 1) bridge.close();
      bridge = ws;
      ws.send(JSON.stringify({ type: "connected" }));
      return;
    }
    if (msg.type !== "result" || !pending.has(msg.id)) return;
    const task = pending.get(msg.id); pending.delete(msg.id); clearTimeout(task.timer);
    if (msg.error) task.reject(new Error(msg.error)); else task.resolve(msg.result);
  });
  ws.on("close", () => {
    clearTimeout(authTimer);
    if (bridge === ws) bridge = null;
  });
});
