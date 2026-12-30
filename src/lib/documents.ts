// Client-safe document types, copy and rules. No secrets, no server imports.

export const SITE_NAME = "공공 AI 가이드 모음집";

export const TOPIC_ALL = "전체";
export const TOPICS = [
  "에이전트",
  "개발·보안",
  "개인정보",
  "업무 활용",
  "저작권",
  "교육",
  "용어·입문",
  "디자인",
  "사회복지",
  "금융",
  "보건의료",
] as const;

export const SORT_LATEST = "latest";
export const SORT_PUBLISHER = "publisher";

export type RightsStatus = "allowed" | "pending" | "granted" | "link";

export type DocumentMeta = {
  docKey: string;
  title: string;
  publisher: string;
  /** YYYY-MM-DD, YYYY-MM, YYYY or "": as precise as the institution's own page confirms */
  published: string;
  topics: string[];
  officialUrl: string;
  rightsStatus: RightsStatus;
  rightsNote: string;
  pages: number | null;
  summary: string;
  originalFilename: string | null;
  /** Size of the stored PDF; filled in on a viewable document's own page only. */
  fileBytes: number | null;
  /** Rights allow showing the original AND a file is stored. */
  viewable: boolean;
};

/** Rights statuses under which the original PDF may be shown. */
export function rightsAllowOriginal(status: string): boolean {
  return status === "allowed" || status === "granted";
}

/**
 * Which badge a document carries: '원문 보기 가능' only when the rights allow it AND a file
 * is stored, '원문은 공식 사이트에서' while permission is pending, otherwise none.
 */
export function rightsBadge(rightsStatus: string, hasFile: boolean): "original" | "pending" | null {
  if (rightsAllowOriginal(rightsStatus)) return hasFile ? "original" : null;
  return rightsStatus === "pending" ? "pending" : null;
}

/** A count with a thousands separator: 1181 → "1,181". */
export function formatCount(count: number): string {
  return count.toLocaleString("en-US");
}

/** A file size as shown beside a download: 4132474 → "4.1MB". */
export function formatFileSize(bytes: number): string {
  return `${(bytes / 1_000_000).toFixed(1)}MB`;
}

export type PdfAccess = "ok" | "forbidden" | "unavailable";

/**
 * The rule that decides whether a PDF may be served. Rights are checked first:
 * 'pending' and 'link' are always refused, whether or not a file exists.
 */
export function pdfAccess(rightsStatus: string, storagePath: string | null | undefined): PdfAccess {
  if (!rightsAllowOriginal(rightsStatus)) return "forbidden";
  if (!storagePath) return "unavailable";
  return "ok";
}

/** How many days, counting the day of publication, a document carries the NEW badge. */
export const NEW_DAYS = 7;

/** The calendar date in Korea, YYYY-MM-DD, whatever time zone the server runs in. */
export function koreaDate(now: number): string {
  return new Date(now + 9 * 3_600_000).toISOString().slice(0, 10);
}

/** Published within the last NEW_DAYS days. A date without a day is never new: its age is unknown. */
export function isNewDocument(published: string, today: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(published)) return false;
  const age = (Date.parse(today) - Date.parse(published)) / 86_400_000;
  return age >= 0 && age < NEW_DAYS;
}

export function sortDocuments(docs: DocumentMeta[], sort: string): DocumentMeta[] {
  const byLatest = (a: DocumentMeta, b: DocumentMeta) => {
    // Undated documents go last; within a month, a date without a day follows the full dates.
    if (a.published !== b.published) {
      if (!a.published) return 1;
      if (!b.published) return -1;
      return a.published < b.published ? 1 : -1;
    }
    return a.title.localeCompare(b.title, "ko");
  };
  const sorted = [...docs];
  if (sort === SORT_PUBLISHER) {
    sorted.sort((a, b) => a.publisher.localeCompare(b.publisher, "ko") || byLatest(a, b));
  } else {
    sorted.sort(byLatest);
  }
  return sorted;
}

export function filterByTopic(docs: DocumentMeta[], topic: string | undefined): DocumentMeta[] {
  if (!topic || !(TOPICS as readonly string[]).includes(topic)) return docs;
  return docs.filter((d) => d.topics.includes(topic));
}

/** File name offered on download: the original Korean name, never the stored UUID name. */
export function downloadName(doc: Pick<DocumentMeta, "originalFilename" | "title">): string {
  if (doc.originalFilename) return doc.originalFilename;
  return `${doc.title.replace(/[\\/:*?"<>|]/g, " ").trim()}.pdf`;
}
