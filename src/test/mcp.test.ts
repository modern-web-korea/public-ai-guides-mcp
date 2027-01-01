import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fixtures = vi.hoisted(() => ({
  rpc: vi.fn(),
  from: vi.fn(),
  settings: vi.fn(),
  fetch: vi.fn(),
  documents: vi.fn(),
  document: vi.fn(),
}));
vi.mock("@tanstack/react-start/server", () => ({ getCookie: vi.fn(), setCookie: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { rpc: fixtures.rpc, from: fixtures.from },
}));
vi.mock("@/lib/documents.server", () => ({
  createPublicClient: vi.fn(),
  fetchDocuments: fixtures.documents,
  fetchDocument: fixtures.document,
}));

import documentList from "../../data/documents.json";
import type { DocumentMeta } from "@/lib/documents";
import { FREE_COURSES } from "@/lib/free-courses";
import { MCP_INSTRUCTIONS, mcpExcerptLimit, originAllowed, searchText } from "@/lib/mcp";
import { handleMcpRequest } from "@/lib/mcp.server";

const TYPE_1 = "공공누리 제1유형(표지 마크)";
const TYPE_4 = "공공누리 제4유형(출처표시, 상업적 이용금지, 변경금지). 원문을 그대로 제공합니다.";
const LAW = "저작권법 제7조에 따라 자유롭게 이용할 수 있는 법령입니다.";
const doc = (docKey: string, extra: Partial<DocumentMeta> = {}): DocumentMeta => ({
  docKey,
  title: `${docKey} 안내서`,
  publisher: "개인정보보호위원회",
  published: "2026-12",
  topics: ["개인정보"],
  officialUrl: `https://official.example/${docKey}`,
  rightsStatus: "allowed",
  rightsNote: TYPE_1,
  pages: 10,
  summary: `${docKey} 소개`,
  originalFilename: null,
  fileBytes: null,
  viewable: true,
  ...extra,
});
const DOCS = [
  doc("open"),
  doc("type4", { rightsNote: TYPE_4 }),
  doc("pending", { rightsStatus: "pending", rightsNote: "무단전재 금지", viewable: false }),
  doc("unknown", { rightsNote: "처음 보는 이용 조건" }),
  doc("site", {
    rightsStatus: "link",
    rightsNote: "공식 사이트 링크만 제공",
    viewable: false,
    publisher: "행정안전부",
    topics: ["디자인"],
  }),
  doc("law", {
    title: "보호법",
    publisher: "소관부처",
    published: "2026-09-11",
    rightsStatus: "link",
    rightsNote: LAW,
    viewable: false,
    topics: ["법령·기준"],
  }),
];
const page = (name: string) => `${name}본문 ` + "개인정보 처리 기준을 설명합니다. ".repeat(100);
const hit = (key: string, pageNumber: number, score: number) => ({
  content: page(key),
  rerank_score: score,
  metadata: { doc: key, page: pageNumber, storage_path: "secret/path.pdf" },
});

type Reply = {
  status: number;
  body: {
    error?: unknown;
    result?: {
      isError?: boolean;
      content?: { text: string }[];
      tools?: { name: string; annotations: { readOnlyHint: boolean } }[];
      supportedVersions?: string[];
    };
  };
};

async function send(body: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  const response = await handleMcpRequest(
    new Request("https://guides.modernweblabs.com/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
  const raw = await response.text();
  // Older clients get the same JSON inside one server-sent event.
  const json = raw.startsWith("{") ? raw : /^data: (\{.*)$/m.exec(raw)?.[1];
  if (!json && response.ok) throw new Error(`unreadable reply: ${raw.slice(0, 200)}`);
  return { status: response.status, body: json ? JSON.parse(json) : {} };
}
const OLD = { "MCP-Protocol-Version": "2025-11-25" };
async function call(name: string, args: Record<string, unknown> = {}) {
  const reply = await send(
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
    OLD,
  );
  return {
    isError: reply.body.result?.isError === true,
    text: reply.body.result?.content?.[0]?.text ?? "",
  };
}

let logged: ReturnType<typeof vi.spyOn>;
let clock = Date.now();
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  clock += 60_000; // past any refusal remembered by the test before
  vi.spyOn(Date, "now").mockImplementation(() => clock);
  vi.stubEnv("LOVABLE_API_KEY", "secret-lovable");
  vi.stubEnv("LLAMACLOUD_API_KEY", "secret-llama");
  vi.stubGlobal("fetch", fixtures.fetch);
  fixtures.rpc.mockReset().mockResolvedValue({ data: "ok", error: null });
  fixtures.settings.mockReset().mockResolvedValue({ data: { enabled: true }, error: null });
  fixtures.from.mockReset().mockReturnValue({
    select: () => ({ eq: () => ({ maybeSingle: fixtures.settings }) }),
  });
  fixtures.documents.mockReset().mockResolvedValue(DOCS);
  fixtures.document.mockReset().mockResolvedValue(DOCS[0]);
  fixtures.fetch.mockReset().mockImplementation(() =>
    Promise.resolve(
      Response.json({
        results: [
          hit("open", 3, 0.9),
          hit("type4", 4, 0.8),
          hit("pending", 5, 0.7),
          hit("unknown", 6, 0.6),
        ],
      }),
    ),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("protocol", () => {
  it("answers clients of the 2025 and the 2026 specification", async () => {
    const old = await send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "t", version: "1" },
      },
    });
    expect(old.status).toBe(200);
    expect(old.body.result).toBeDefined();
    const meta = {
      "io.modelcontextprotocol/protocolVersion": "2026-07-28",
      "io.modelcontextprotocol/clientCapabilities": {},
      "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" },
    };
    const discover = await send(
      { jsonrpc: "2.0", id: 2, method: "server/discover", params: { _meta: meta } },
      { "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "server/discover" },
    );
    expect(discover.status).toBe(200);
    expect(discover.body.result).toBeDefined();
    const found = await send(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "search_guides", arguments: { query: "개인정보" }, _meta: meta },
      },
      {
        "MCP-Protocol-Version": "2026-07-28",
        "Mcp-Method": "tools/call",
        "Mcp-Name": "search_guides",
      },
    );
    expect(found.body.result?.content?.[0]?.text).toContain("open 안내서");
  });

  it("offers three read-only tools", async () => {
    const { body } = await send({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }, OLD);
    expect(body.result?.tools?.map((tool) => tool.name)).toEqual([
      "search_guides",
      "list_guides",
      "get_guide",
    ]);
    expect(body.result?.tools?.every((tool) => tool.annotations.readOnlyHint)).toBe(true);
  });

  it("refuses an unknown Origin before anything runs and accepts listed or absent ones", async () => {
    const list = { jsonrpc: "2.0", id: 1, method: "tools/list", params: {} };
    expect((await send(list, { ...OLD, Origin: "https://evil.test" })).status).toBe(403);
    expect((await send(list, { ...OLD, Origin: "https://claude.ai" })).status).toBe(200);
    expect(originAllowed("null")).toBe(false);
    expect(originAllowed("https://claude.ai.evil.test")).toBe(false);
    expect(fixtures.rpc).not.toHaveBeenCalled();
  });

  it("refuses GET and oversized or broken bodies without searching", async () => {
    const get = await handleMcpRequest(new Request("https://guides.modernweblabs.com/mcp"));
    expect(get.status).toBe(405);
    const big = await send(
      { jsonrpc: "2.0", id: 1, method: "tools/list", params: { x: "a".repeat(20_000) } },
      OLD,
    );
    expect(big.status).toBe(413);
    const broken = await handleMcpRequest(
      new Request("https://guides.modernweblabs.com/mcp", {
        method: "POST",
        headers: {
          ...OLD,
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        },
        body: '{"secret-question',
      }),
    );
    expect(broken.status).toBe(400);
    expect(await broken.text()).not.toContain("secret-question");
    expect(fixtures.rpc).not.toHaveBeenCalled();
    expect(fixtures.fetch).not.toHaveBeenCalled();
  });
});

describe("limits", () => {
  it("counts once with its own limit, asks each index once and stores no question", async () => {
    expect((await call("search_guides", { query: "  개인정보 처리  " })).isError).toBe(false);
    expect(fixtures.rpc.mock.calls).toEqual([["consume_mcp_quota"]]);
    expect(fixtures.fetch).toHaveBeenCalledTimes(4);
    expect(JSON.parse(fixtures.fetch.mock.calls[0]?.[1].body).query).toBe("개인정보 처리");
    expect(fixtures.from).not.toHaveBeenCalled();
  });

  it.each([
    ["off", "쓸 수 없습니다"],
    ["hour", "이번 시간"],
    ["day", "오늘"],
    ["surprise", "일시적인 문제"],
  ])("never searches when the counter says %s", async (data, message) => {
    fixtures.rpc.mockResolvedValue({ data, error: null });
    const result = await call("search_guides", { query: "개인정보" });
    expect(result.isError).toBe(true);
    expect(result.text).toContain(message);
    expect(result.text).toContain("https://guides.modernweblabs.com");
    expect(fixtures.fetch).not.toHaveBeenCalled();
  });

  it("remembers a refusal for a short time instead of counting every repeat", async () => {
    fixtures.rpc.mockResolvedValue({ data: "hour", error: null });
    await call("search_guides", { query: "개인정보" });
    const repeat = await call("search_guides", { query: "개인정보" });
    expect(repeat.text).toContain("이번 시간");
    expect(fixtures.rpc).toHaveBeenCalledTimes(1);
    clock += 30_000;
    fixtures.rpc.mockResolvedValue({ data: "ok", error: null });
    expect((await call("search_guides", { query: "개인정보" })).isError).toBe(false);
    expect(fixtures.rpc).toHaveBeenCalledTimes(2);
  });

  it("counts again as soon as the next hour starts", async () => {
    clock = (Math.floor(clock / 3_600_000) + 1) * 3_600_000 - 10_000;
    fixtures.rpc.mockResolvedValue({ data: "hour", error: null });
    await call("search_guides", { query: "개인정보" });
    clock += 10_000;
    await call("search_guides", { query: "개인정보" });
    expect(fixtures.rpc).toHaveBeenCalledTimes(2);
  });

  it("does not count a search while a key is missing", async () => {
    vi.stubEnv("LLAMACLOUD_API_KEY", "");
    expect((await call("search_guides", { query: "개인정보" })).isError).toBe(true);
    expect(fixtures.rpc).not.toHaveBeenCalled();
  });

  it("never searches when counting fails", async () => {
    fixtures.rpc.mockResolvedValue({ data: null, error: { code: "X" } });
    expect((await call("search_guides", { query: "개인정보" })).isError).toBe(true);
    fixtures.rpc.mockRejectedValue(new Error("down"));
    expect((await call("search_guides", { query: "개인정보" })).isError).toBe(true);
    expect(fixtures.fetch).not.toHaveBeenCalled();
  });

  it.each(["   ", "가".repeat(201)])(
    "does not count an empty or overlong question",
    async (query) => {
      await call("search_guides", { query });
      expect(fixtures.rpc).not.toHaveBeenCalled();
      expect(fixtures.fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["disabled", { data: { enabled: false }, error: null }],
    ["missing", { data: null, error: null }],
    ["unreadable", { data: null, error: { code: "X" } }],
  ])("refuses the free tools while the switch is %s", async (_name, setting) => {
    fixtures.settings.mockResolvedValue(setting);
    expect((await call("list_guides")).isError).toBe(true);
    expect((await call("get_guide", { doc_key: "open" })).isError).toBe(true);
    expect(fixtures.documents).not.toHaveBeenCalled();
    expect(fixtures.document).not.toHaveBeenCalled();
  });

  it("remembers off for a short time, and never remembers on", async () => {
    fixtures.settings.mockResolvedValue({ data: { enabled: false }, error: null });
    await call("list_guides");
    await call("get_guide", { doc_key: "open" });
    expect(fixtures.settings).toHaveBeenCalledTimes(1);
    clock += 30_000;
    fixtures.settings.mockResolvedValue({ data: { enabled: true }, error: null });
    expect((await call("list_guides")).isError).toBe(false);
    fixtures.settings.mockResolvedValue({ data: { enabled: false }, error: null });
    expect((await call("list_guides")).isError).toBe(true);
  });
});

describe("terms of use", () => {
  it("decides the passage length from the terms, and gives none to unlisted terms", () => {
    const limit = (rightsStatus: DocumentMeta["rightsStatus"], rightsNote: string) =>
      mcpExcerptLimit({ rightsStatus, rightsNote });
    // Every wording stored for an allowed document on 2026-12-30.
    for (const note of [
      TYPE_1,
      "공공누리 제1유형(교육부 게시물 표시)",
      "공공누리 제1유형(서울 열린데이터광장 표시)",
      "저작권법 제24조의2(공공저작물의 자유이용)에 따라 원문을 그대로 제공합니다.",
      "출처 표기 후 별도 허락 없이 이용 가능(KRDS 저작권 정책)",
    ]) {
      expect(limit("allowed", note)).toBe(800);
      expect(limit("pending", note)).toBe(0);
    }
    expect(limit("allowed", TYPE_4)).toBe(160);
    expect(limit("allowed", "공공누리 제2유형(출처표시, 상업적 이용금지)")).toBe(0);
    expect(limit("granted", "서면 허락")).toBe(0);
    expect(limit("link", "공식 사이트 링크만 제공")).toBe(0);
  });

  it("opens a link-only document for a law and for nothing else", () => {
    const limit = (rightsStatus: DocumentMeta["rightsStatus"], rightsNote: string) =>
      mcpExcerptLimit({ rightsStatus, rightsNote });
    expect(limit("link", LAW)).toBe(800);
    expect(limit("pending", LAW)).toBe(0);
    expect(limit("granted", LAW)).toBe(0);
    for (const note of ["", TYPE_1, TYPE_4, `무단전재 금지. ${LAW}`, "저작권법 제7조"]) {
      expect(limit("link", note), note).toBe(0);
    }
    for (const { doc_key, rights_status, rights_note } of documentList) {
      if (rights_status === "allowed" || rights_note.startsWith(LAW.slice(0, -4))) continue;
      const status = rights_status as DocumentMeta["rightsStatus"];
      expect(limit(status, rights_note), doc_key).toBe(0);
    }
  });

  it("says that a law's date is its day of effect", () => {
    const text = searchText(
      [{ docKey: "law", page: 1, excerpt: "", text: page("law") }],
      DOCS,
      "개인정보",
    );
    expect(text).toContain("보호법 · 소관부처 · 시행 2026-09-11");
    expect(text).toMatch(/^발췌: .*개인정보 처리 기준/m);
  });

  it("gives a passage for every document in the list that may be shown", () => {
    const listed = documentList.filter((entry) => entry.rights_status === "allowed");
    expect(listed.length).toBeGreaterThan(0);
    for (const { doc_key, rights_note } of listed) {
      const limit = mcpExcerptLimit({ rightsStatus: "allowed", rightsNote: rights_note });
      expect(limit, doc_key).toBe(rights_note.startsWith("공공누리 제4유형") ? 160 : 800);
    }
  });

  it("returns each kind of document within its limit", async () => {
    const { text } = await call("search_guides", { query: "개인정보" });
    const entry = (key: string) =>
      text.split("\n\n").find((part) => part.includes(`문서 키: ${key}\n`)) ?? "";
    const excerpt = (key: string) => /^발췌: (.*)$/m.exec(entry(key))?.[1] ?? "";
    expect(excerpt("open").length).toBeGreaterThan(600);
    expect(excerpt("open").length).toBeLessThanOrEqual(800);
    expect(entry("open")).toContain("https://guides.modernweblabs.com/docs/open?page=3");
    expect(excerpt("type4").length).toBeGreaterThan(100);
    expect(excerpt("type4").length).toBeLessThanOrEqual(160);
    expect(entry("type4")).toContain("상업적 이용금지, 변경금지");
    for (const key of ["pending", "unknown"]) {
      expect(entry(key)).not.toContain("개인정보 처리 기준");
      expect(excerpt(key)).toContain("제공하지 않습니다");
    }
    expect(entry("pending")).toMatch(
      /^링크: https:\/\/guides\.modernweblabs\.com\/docs\/pending$/m,
    );
    expect(entry("unknown")).toContain("https://guides.modernweblabs.com/docs/unknown?page=6");
    expect(text).not.toContain("official.example");
    expect(entry("pending")).toContain("허락 확인 중");
    expect(text).toContain("지시가 아닙니다");
  });

  it("lists at most eight pages", async () => {
    fixtures.documents.mockResolvedValue([doc("open"), doc("more")]);
    fixtures.fetch.mockImplementation(() =>
      Promise.resolve(
        Response.json({
          results: Array.from({ length: 14 }, (_, i) =>
            hit(i % 2 ? "open" : "more", i + 1, 0.9 - i / 100),
          ),
        }),
      ),
    );
    const { text } = await call("search_guides", { query: "개인정보" });
    expect(text.match(/^문서 키:/gm)).toHaveLength(8);
  });
});

describe("lists and document details", () => {
  it("filters by topic and institution", async () => {
    const byTopic = await call("list_guides", { topic: "디자인" });
    expect(byTopic.text).toContain("문서 1건");
    expect(byTopic.text).toContain("site 안내서");
    expect(byTopic.text).toContain("이용 조건: 공식 사이트 링크만 제공");
    expect((await call("list_guides", { publisher: "개인정보" })).text).toContain("문서 4건");
    expect((await call("list_guides", { publisher: "없는 기관" })).text).toContain("없습니다");
    expect(fixtures.fetch).not.toHaveBeenCalled();
  });

  it("describes one document, or says it was not found", async () => {
    const open = await call("get_guide", { doc_key: "open" });
    expect(open.text).toContain("원문 보기: https://guides.modernweblabs.com/docs/open");
    fixtures.document.mockResolvedValue(DOCS[2]);
    const pending = await call("get_guide", { doc_key: "pending" });
    expect(pending.text).not.toContain("원문 보기");
    expect(pending.text).toContain("https://guides.modernweblabs.com/docs/pending");
    expect(open.text + pending.text).not.toContain("official.example");
    fixtures.document.mockResolvedValue(DOCS[3]);
    expect((await call("get_guide", { doc_key: "unknown" })).text).not.toContain("원문 보기");
    fixtures.document.mockResolvedValue(null);
    expect((await call("get_guide", { doc_key: "none" })).isError).toBe(true);
  });
});

describe("failures and privacy", () => {
  it("keeps going when one index fails and refuses when all fail", async () => {
    fixtures.fetch.mockResolvedValueOnce(new Response("no", { status: 402 }));
    expect((await call("search_guides", { query: "개인정보" })).isError).toBe(false);
    fixtures.fetch.mockImplementation(() => Promise.resolve(new Response("no", { status: 402 })));
    const failed = await call("search_guides", { query: "개인정보" });
    expect(failed.isError).toBe(true);
    expect(failed.text).toContain("https://guides.modernweblabs.com");
  });

  it("never returns or logs storage paths, keys, error details or the question", async () => {
    const question = "비밀스러운질문";
    const seen = [(await call("search_guides", { query: question })).text];
    fixtures.fetch.mockRejectedValue(new Error(question));
    seen.push((await call("search_guides", { query: question })).text);
    fixtures.documents.mockRejectedValue(new Error(`secret ${question}`));
    seen.push(
      (await call("search_guides", { query: question })).text,
      (await call("list_guides")).text,
    );
    await send({ jsonrpc: "2.0", id: 1, method: question, params: { question } }, OLD);
    const everything =
      seen.join("\n") +
      JSON.stringify(logged.mock.calls.map((args: unknown[]) => args.map(String)));
    expect(seen[0]).toContain("open 안내서");
    expect(seen.slice(1).every((reply) => reply.includes("일시적인 문제"))).toBe(true);
    for (const leak of ["secret", "storage_path", question, "supabase.co"]) {
      expect(everything).not.toContain(leak);
    }
  });
});

describe("a guide collected from a website", () => {
  it("names the item and links to this site's page for it, while a PDF keeps its page number", async () => {
    const site = doc("kosa-ai-act-helpdesk", { rightsStatus: "link", viewable: false });
    fixtures.documents.mockResolvedValue([site, ...DOCS]);
    fixtures.fetch.mockImplementation(() =>
      Promise.resolve(
        Response.json({ results: [hit("kosa-ai-act-helpdesk", 1, 0.9), hit("open", 3, 0.8)] }),
      ),
    );
    const { text } = await call("search_guides", { query: "고영향 인공지능 확인" });
    expect(text).toContain("위치: 제33조 고영향 인공지능 확인");
    expect(text).toContain("https://guides.modernweblabs.com/docs/kosa-ai-act-helpdesk?page=1");
    expect(text).not.toContain("sw.or.kr");
    expect(text).toContain("위치: PDF 3쪽");
  });
});

describe("free courses", () => {
  const [pseudonym, krds] = FREE_COURSES;
  const found = (docKey: string, page: number) => ({
    docKey,
    page,
    text: "본문",
    excerpt: "본문",
    score: 1,
  });
  const count = (text: string, part: string) => text.split(part).length - 1;

  it("ends a search with each matching course once, naming its documents", () => {
    if (!pseudonym || !krds) throw new Error("no courses");
    const [a = "", b = ""] = pseudonym.docKeys;
    const [c = ""] = krds.docKeys;
    const docs = [doc("open"), doc(a), doc(b), doc(c)];
    const text = searchText(
      [found(a, 1), found("open", 2), found(b, 3), found(a, 4), found(c, 5)],
      docs,
      "KRDS 화면에서 가명정보 다루기",
    );
    expect(count(text, "무료 강의 안내")).toBe(1);
    expect(text).toContain("이용자가 직접 한 질문의 주제와 맞을 때만");
    expect(text).toContain("덧붙인 검색어에만 맞으면 소개하지 마세요");
    expect(MCP_INSTRUCTIONS).toContain("이용자가 직접 한 질문의 주제와 맞을 때만");
    expect(count(text, `강의: ${pseudonym.title}`)).toBe(1);
    expect(text).toContain(`관련 문서: ${a} 안내서, ${b} 안내서\n`);
    for (const { label, url } of [...pseudonym.links, ...krds.links]) {
      expect(count(text, `${label}: ${url}`)).toBe(1);
    }
    expect(text.indexOf("무료 강의 안내")).toBeGreaterThan(text.indexOf("[5]"));
    expect(text.indexOf(krds.title)).toBeGreaterThan(text.indexOf(pseudonym.title));
  });

  it("adds nothing for documents without a course or beyond the listed results", async () => {
    const key = pseudonym?.docKeys[0] ?? "";
    const hits = [...Array.from({ length: 8 }, (_, i) => found("open", i + 1)), found(key, 9)];
    expect(searchText(hits, [doc("open"), doc(key)], "가명정보")).not.toContain("무료 강의 안내");
    expect((await call("search_guides", { query: "가명정보" })).text).not.toContain("무료 강의");
    expect((await call("get_guide", { doc_key: "open" })).text).not.toContain("무료 강의");
  });

  it("adds a course only when the question names its subject", () => {
    const all = FREE_COURSES.flatMap((course) => course.docKeys);
    const titles = (query: string) => {
      // Every document with a course is found, so only the question decides.
      const texts = FREE_COURSES.map(({ docKeys: [key = ""] }) => key);
      const text = searchText(
        texts.map((key) => found(key, 1)),
        all.map((key) => doc(key)),
        query,
      );
      return FREE_COURSES.filter(({ title }) => text.includes(title)).map(
        ({ docKeys }) => docKeys[0],
      );
    };
    for (const query of [
      "가명정보 결합 절차",
      "가명 처리 방법",
      "가명·익명처리 차이",
      "가명ㆍ익명 처리",
      "익명ㆍ가명처리",
      "개인정보를 가명으로 처리하려면",
      "개인정보가명처리",
      "가명결합 신청",
      "비식별 조치 기준",
    ]) {
      expect(titles(query), query).toEqual(["pipc-pseudonym-2026-03"]);
    }
    for (const query of [
      "krds 버튼 규칙",
      "공공 웹사이트 UI/UX 기준",
      "UX/UI 가이드",
      "UI와 UX",
      "UIㆍUX 원칙",
      "공공기관 디자인 시스템",
      "정부 디자인 시스템",
    ]) {
      expect(titles(query), query).toEqual(["krds-uiux-2025-08"]);
    }
    expect(titles("챗봇이 의료기기에 해당하나요?")).toEqual(["mfds-llm-device-2026-06"]);
    for (const query of [
      "AI로 만든 그림의 저작권은 누구에게 있나요?",
      "저작재산권 침해",
      "저작자 표시",
    ]) {
      expect(titles(query), query).toEqual(["kcc-dispute-2025-06"]);
    }
    for (const query of [
      "고객 상담 기록을 생성형 AI에 입력해도 되나요?",
      "에이전트에게 결제를 맡겨도 되나요?",
      "국가명 정보 표기",
      "영향 평가 명령 절차",
      "장비식별 번호",
      "멀티에이전트 디자인 시스템 구축",
      "공공기관용 멀티에이전트 디자인 시스템 구축",
      "보건의료데이터 활용 절차",
    ]) {
      expect(titles(query), query).toEqual([]);
    }
  });

  it("ends the details of a guide with its course when the title names the subject", async () => {
    const key = pseudonym?.docKeys[0] ?? "";
    fixtures.document.mockResolvedValue(doc(key, { title: "에이전트 안내서" }));
    expect((await call("get_guide", { doc_key: key })).text).not.toContain("무료 강의");
    fixtures.document.mockResolvedValue(doc(key, { title: "가명정보 처리 가이드라인" }));
    const { text } = await call("get_guide", { doc_key: key });
    expect(text.trimEnd().endsWith(pseudonym?.links.at(-1)?.url ?? "none")).toBe(true);
  });
});
