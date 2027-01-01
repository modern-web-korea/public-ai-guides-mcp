// Extract of the site's search.server.ts: the MCP search only. The website search, which has
// its own limit and stores questions, is not part of this repository.
import type { DocumentMeta } from "./documents";
import { fetchDocuments } from "./documents.server";
import { processResultsWithText, type SearchHitWithText } from "./search";

const GATEWAY_URL = "https://connector-gateway.lovable.dev/llamacloud";

// The fourth holds laws and standards only: apart, so they use none of the TOP_K pages asked of the
// guides' indexes. Merged results are ordered by score, so an article can rank above a guide.
// Changed for this repository: the site lists its index ids here. Without any, searches fail.
const INDEX_IDS = (process.env["LLAMACLOUD_INDEX_IDS"] ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);

// Measured on real questions: 20 per index missed pages that hold the answer; 40 finds them.
const TOP_K = 40;

const TIMEOUT_MS = 8000;

export type McpSearch =
  | { status: "ok"; hits: SearchHitWithText[]; docs: DocumentMeta[] }
  | { status: "off" | "hour" | "day" | "error" };

// Counting locks one row, so a refusal is remembered briefly: someone who keeps asking after
// the limit does not reach the database each time. Turning MCP on takes this long to show.
const MCP_REFUSAL_MS = 30_000;

let mcpRefusal: { status: "off" | "hour" | "day"; until: number } | null = null;

/**
 * One search for the MCP address (src/lib/mcp.server.ts). It has its own limit, so it can
 * never use up the website's, and it stores no question. The page texts stay on the
 * server; src/lib/mcp.ts decides how much of each may be returned.
 */
export async function searchForMcp(rawQuery: string): Promise<McpSearch> {
  const query = rawQuery.trim();
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const connectionKey = process.env["LLAMACLOUD_API_KEY"];
  if (!query) return { status: "error" };
  if (!lovableKey || !connectionKey) {
    console.error("mcp search is not configured");
    return { status: "error" };
  }
  if (mcpRefusal && Date.now() < mcpRefusal.until) return { status: mcpRefusal.status };

  // Count before spending anything. If counting fails, refuse.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const quota = await supabaseAdmin.rpc("consume_mcp_quota");
  if (quota.error) {
    console.error("mcp quota check failed:", quota.error.code);
    return { status: "error" };
  }
  if (quota.data === "off" || quota.data === "hour" || quota.data === "day") {
    // Never past the hour, when a new limit opens (Korean days also start on a UTC hour).
    const now = Date.now();
    const nextHour = (Math.floor(now / 3_600_000) + 1) * 3_600_000;
    mcpRefusal = { status: quota.data, until: Math.min(now + MCP_REFUSAL_MS, nextHour) };
    return { status: quota.data };
  }
  if (quota.data !== "ok") {
    console.error("mcp quota check returned an unknown answer");
    return { status: "error" };
  }

  const docs = await fetchDocuments();
  const raw = await queryIndexes(query, lovableKey, connectionKey);
  if (!raw) return { status: "error" };
  return {
    status: "ok",
    hits: processResultsWithText(raw, new Set(docs.map((doc) => doc.docKey)), query),
    docs,
  };
}

/** The only retrieval calls: one per index. Null when every index failed. */
async function queryIndexes(
  query: string,
  lovableKey: string,
  connectionKey: string,
): Promise<unknown[] | null> {
  // One quota charge by the caller, one independent request per index here. Merge before the
  // deduplication, ranking and per-document cap so no index gets priority.
  const indexes = await Promise.all(
    INDEX_IDS.map(async (indexId, position) => {
      let status: number | string = "network_error";
      try {
        const response = await fetch(`${GATEWAY_URL}/api/v1/retrieval/retrieve`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${lovableKey}`,
            "X-Connection-Api-Key": connectionKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ index_id: indexId, query, top_k: TOP_K }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        status = response.status;
        if (response.ok) {
          const payload: unknown = await response.json();
          const results =
            typeof payload === "object" && payload !== null
              ? (payload as Record<string, unknown>)["results"]
              : undefined;
          if (Array.isArray(results)) return { ok: true, results } as const;
          status = "invalid_response";
        } else {
          // Do not read or log the response body: it can echo the query.
          await response.body?.cancel();
        }
      } catch (error) {
        const name = typeof error === "object" && error !== null && "name" in error ? error.name : null;
        if (name === "TimeoutError" || name === "AbortError") {
          status = "timeout";
        } else if (typeof status === "number" && status >= 200 && status < 300) {
          status = "invalid_response";
        }
      }
      // Only the 1-based index position and a safe status, never an error or query text.
      console.error("search index", position + 1, "status", status);
      return { ok: false, results: [] } as const;
    }),
  );
  if (indexes.every((index) => !index.ok)) return null;
  return indexes.flatMap((index) => index.results);
}
