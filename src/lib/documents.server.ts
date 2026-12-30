// Extract of the site's documents.server.ts: reading the document list. The code that serves
// original PDFs is not part of this repository.
import { createClient } from "@supabase/supabase-js";

import type { Database } from "@/integrations/supabase/types";
import { rightsAllowOriginal, type DocumentMeta, type RightsStatus } from "./documents";

// Every public column. storage_path is deliberately absent: the public role has no
// privilege on it, and it must never reach the browser.
const PUBLIC_COLUMNS =
  "doc_key,title,publisher,published,topics,official_url,rights_status,rights_note,pages,summary,original_filename,has_file";

type PublicRow = Pick<
  Database["public"]["Tables"]["documents"]["Row"],
  | "doc_key"
  | "title"
  | "publisher"
  | "published"
  | "topics"
  | "official_url"
  | "rights_status"
  | "rights_note"
  | "pages"
  | "summary"
  | "original_filename"
  | "has_file"
>;

/** Publishable-key client: reads exactly what an anonymous visitor may read. */
export function createPublicClient() {
  const url = process.env["SUPABASE_URL"];
  const key = process.env["SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) throw new Error("Backend is not configured");
  return createClient<Database>(url, key, {
    auth: { storage: undefined, persistSession: false, autoRefreshToken: false },
    global: {
      // Opaque sb_ keys are not JWTs: send apikey only, not the default bearer.
      fetch: (input, init) => {
        const headers = new Headers(init?.headers);
        if (key.startsWith("sb_") && headers.get("Authorization") === `Bearer ${key}`) {
          headers.delete("Authorization");
        }
        headers.set("apikey", key);
        return fetch(input, { ...init, headers });
      },
    },
  });
}

function toMeta(row: PublicRow): DocumentMeta {
  return {
    docKey: row.doc_key,
    title: row.title,
    publisher: row.publisher,
    published: row.published,
    topics: row.topics,
    officialUrl: row.official_url,
    rightsStatus: row.rights_status as RightsStatus,
    rightsNote: row.rights_note,
    pages: row.pages,
    summary: row.summary,
    originalFilename: row.original_filename,
    fileBytes: null,
    viewable: rightsAllowOriginal(row.rights_status) && row.has_file === true,
  };
}

export async function fetchDocuments(): Promise<DocumentMeta[]> {
  const { data, error } = await createPublicClient()
    .from("documents")
    .select(PUBLIC_COLUMNS)
    .order("doc_key");
  if (error) {
    console.error("documents list failed:", error.code);
    throw new Error("Could not load documents");
  }
  return data.map(toMeta);
}

export async function fetchDocument(docKey: string): Promise<DocumentMeta | null> {
  if (!/^[a-z0-9][a-z0-9-]{0,99}$/.test(docKey)) return null;
  const { data, error } = await createPublicClient()
    .from("documents")
    .select(PUBLIC_COLUMNS)
    .eq("doc_key", docKey)
    .maybeSingle();
  if (error) {
    console.error("document read failed:", error.code);
    throw new Error("Could not load document");
  }
  if (!data) return null;
  const meta = toMeta(data);
  if (!meta.viewable) return meta;
  // The file size is not a public column; the server adds it for documents whose
  // original may be shown, for the download button.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const { data: file } = await supabaseAdmin
    .from("documents")
    .select("file_bytes")
    .eq("doc_key", docKey)
    .maybeSingle();
  return { ...meta, fileBytes: file?.file_bytes ?? null };
}
