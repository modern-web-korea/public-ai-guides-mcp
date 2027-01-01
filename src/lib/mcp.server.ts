// Server-only: the MCP address. Read-only tools without sign-in, for people who connect
// their own AI app. No model is called here; the caller's app writes the answer. Questions
// are never stored or logged, and no IP address is read. Every tool is refused while
// mcp_settings.enabled is false.
import { McpServer, createMcpHandler } from "@modelcontextprotocol/server";
import { z } from "zod";

import { SITE_NAME, TOPICS } from "./documents";
import { fetchDocument, fetchDocuments } from "./documents.server";
import {
  MCP_INSTRUCTIONS,
  guideText,
  listText,
  originAllowed,
  refusalText,
  searchText,
  type McpRefusal,
} from "./mcp";
import { MAX_QUERY_LENGTH } from "./search";
import { searchForMcp } from "./search.server";

const MAX_BODY_BYTES = 16 * 1024;

const text = (value: string) => ({ content: [{ type: "text" as const, text: value }] });
const refuse = (reason: McpRefusal) => ({ ...text(refusalText(reason)), isError: true });

// "Off" is remembered briefly so repeated calls do not read the database; "on" never is, so
// turning MCP off works at once.
const OFF_MS = 30_000;
let offUntil = 0;

/** Fails closed: a missing row or a failed read counts as off. */
async function mcpEnabled(): Promise<boolean> {
  if (Date.now() < offUntil) return false;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data, error } = await supabaseAdmin
    .from("mcp_settings")
    .select("enabled")
    .eq("id", 1)
    .maybeSingle();
  if (error) console.error("mcp settings read failed:", error.code);
  if (data?.enabled === true) return true;
  if (!error) offUntil = Date.now() + OFF_MS;
  return false;
}

/** Runs a tool; whatever goes wrong becomes a short refusal, and only the tool name is logged. */
async function guarded(name: string, run: () => Promise<string | McpRefusalResult>) {
  try {
    const result = await run();
    return typeof result === "string" ? text(result) : refuse(result.refusal);
  } catch {
    console.error("mcp tool failed:", name);
    return refuse("error");
  }
}
type McpRefusalResult = { refusal: McpRefusal };

const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

function createServer(): McpServer {
  const server = new McpServer(
    { name: "public-ai-guides", title: SITE_NAME, version: "1.0.0" },
    { instructions: MCP_INSTRUCTIONS },
  );
  server.registerTool(
    "search_guides",
    {
      title: "공공 AI 가이드 검색",
      description:
        "한국 공공기관의 AI 안내서와 여기에 자주 인용되는 법령·기준에서 질문과 관련된 쪽이나 조문을 찾습니다. 문서 제목, 기관, 위치(쪽 번호나 항목 이름), 이용 조건, 링크와 짧은 발췌를 최대 8개 돌려줍니다. 관련된 공공기관 무료 강의가 있으면 결과 끝에 함께 알려 줍니다. 한국어 질문이나 핵심 낱말로 검색하세요.",
      inputSchema: z.object({
        query: z
          .string()
          .trim()
          .min(1)
          .max(MAX_QUERY_LENGTH)
          .describe("찾을 내용(200자 이내). 개인정보는 넣지 않습니다."),
      }),
      annotations: READ_ONLY,
    },
    ({ query }) =>
      guarded("search_guides", async () => {
        const found = await searchForMcp(query);
        return found.status === "ok"
          ? searchText(found.hits, found.docs, query)
          : { refusal: found.status };
      }),
  );
  server.registerTool(
    "list_guides",
    {
      title: "공공 AI 가이드 목록",
      description:
        "자료실에 있는 안내서와 법령·기준의 제목, 기관, 발행 시기(법령은 시행일), 주제와 소개를 돌려줍니다. 주제나 기관으로 좁힐 수 있습니다.",
      inputSchema: z.object({
        topic: z.enum(TOPICS).optional().describe("주제"),
        publisher: z.string().max(100).optional().describe("기관 이름 또는 이름의 일부"),
      }),
      annotations: READ_ONLY,
    },
    (filter) =>
      guarded("list_guides", async () =>
        (await mcpEnabled()) ? listText(await fetchDocuments(), filter) : { refusal: "off" },
      ),
  );
  server.registerTool(
    "get_guide",
    {
      title: "공공 AI 가이드 문서 정보",
      description:
        "문서 키에 해당하는 안내서의 소개, 분량, 이용 조건과 링크를 돌려줍니다. 관련된 공공기관 무료 강의가 있으면 함께 알려 줍니다. 본문 전체는 제공하지 않습니다.",
      inputSchema: z.object({
        doc_key: z
          .string()
          .trim()
          .min(1)
          .max(100)
          .describe("search_guides나 list_guides가 알려 준 문서 키"),
      }),
      annotations: READ_ONLY,
    },
    ({ doc_key }) =>
      guarded("get_guide", async () => {
        if (!(await mcpEnabled())) return { refusal: "off" };
        const doc = await fetchDocument(doc_key);
        return doc ? guideText(doc) : { refusal: "not_found" };
      }),
  );
  return server;
}

const handler = createMcpHandler(createServer, {
  responseMode: "json",
  maxRequestBodySize: MAX_BODY_BYTES,
  maxSubscriptions: 0, // the tools never change while a client is connected
  onerror: () => console.error("mcp request failed"), // the message can echo the request
});

export async function handleMcpRequest(request: Request): Promise<Response> {
  if (!originAllowed(request.headers.get("origin"))) {
    return new Response("Forbidden", {
      status: 403,
      headers: { "Cache-Control": "no-store" },
    });
  }
  try {
    const response = await handler.fetch(request);
    response.headers.set("Cache-Control", "no-store");
    return response;
  } catch {
    console.error("mcp request failed");
    return Response.json(
      { jsonrpc: "2.0", id: null, error: { code: -32603, message: "Internal error" } },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }
}
