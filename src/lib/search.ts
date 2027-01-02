// Pure search-result processing. Runs on the server; kept free of I/O so it can be tested.

import { webPage } from "./web-pages";

export const MAX_QUERY_LENGTH = 200;
export const MAX_EXCERPT_LENGTH = 160;
export const MIN_RERANK_SCORE = 0.1;
/** Measured: with three, the page holding the answer was often a document's fourth to seventh hit. */
export const MAX_RESULTS_PER_DOCUMENT = 7;

export type SearchHit = { docKey: string; page: number; excerpt: string };
/** A listed hit with its page text (markdown removed). The text never leaves the server. */
export type SearchHitWithText = SearchHit & { text: string };

export type SearchResultItem = SearchHit & {
  title: string;
  publisher: string;
  officialUrl: string;
  /** True when the viewer may open this document at the page. */
  viewable: boolean;
  /** Only for a law: the day the indexed version took effect. */
  effective?: string;
};

export type SearchResponse =
  | {
      status: "ok";
      results: SearchResultItem[];
      /** Id of the stored question, when it was stored. */
      searchId?: string;
      /** Only when the first lookup used an accepted correction. */
      correctedQuestion?: string;
    }
  | { status: "rate_limited" }
  | { status: "error" };

/** Match public titles and the official short names in parentheses, ignoring spacing. */
function namedLaws(
  query: string,
  laws: ReadonlyMap<string, string>,
  nearestOnly = false,
): Set<string> {
  const compact = query.replace(/[\s「」『』“”‘’"']/g, "");
  const matches = new Map<string, number>();
  for (const [key, title] of laws) {
    // "…법령" can refer to both the act and its implementing decree.
    const names = title
      .replace(/\s/g, "")
      .split(/[()]/)
      .filter(Boolean)
      .flatMap((name) =>
        name.endsWith("법시행령") ? [name, name.replace(/시행령$/, "령")] : [name],
      );
    for (const name of names) {
      for (let i = compact.indexOf(name); i >= 0; i = compact.indexOf(name, i + name.length)) {
        if (/^(시행령|시행규칙|고시)/.test(compact.slice(i + name.length))) continue;
        matches.set(key, Math.max(i, matches.get(key) ?? -1));
      }
    }
  }
  const nearest = Math.max(...matches.values());
  return new Set([...matches.keys()].filter((key) => !nearestOnly || matches.get(key) === nearest));
}

/** Keep the public list in score order. Reserve space within the model's existing budget
 * for retrieved articles, never adding a page that failed the score or visibility checks.
 * Return the original one-based list numbers, which need not be consecutive. */
export function answerSourceNumbers(
  hits: readonly SearchHit[],
  laws: ReadonlyMap<string, string>,
  query: string,
  limit: number,
): Set<number> {
  const named = namedLaws(query, laws);
  const relevant = new Set(named);
  const otherRule = /시행규칙|(?<![가-힣])고시/;
  if (!named.size && !otherRule.test(query)) {
    for (const hit of hits.slice(0, limit)) {
      if (laws.has(hit.docKey)) continue;
      for (const key of namedLaws(hit.excerpt, laws)) {
        const title = laws.get(key)?.split("(")[0];
        if (query.includes("시행령") && title && !title.endsWith("시행령")) {
          for (const decree of namedLaws(`${title} 시행령`, laws)) relevant.add(decree);
        } else relevant.add(key);
      }
    }
    if (
      !relevant.size &&
      /법령|법률|법적|시행령|제\s*\d+\s*조|위법|합법|처벌|의무(?!기록)/.test(query)
    ) {
      for (const [key, title] of laws) {
        if (!query.includes("시행령") || title.includes("시행령")) relevant.add(key);
      }
    }
  }
  // Bind each article to the law named just before it. Consecutive articles
  // without a new title refer to the same law.
  const requested = new Set<string>();
  let start = 0;
  let scope = named.size > 1 ? new Set<string>() : relevant;
  // Distinguish 제31조의2 from a possessive 의 followed by a count or paragraph.
  const articles =
    /(?<!\d)제?\s*(\d+\s*조(?!건|치|사|직|정|성)(?:\s*의\s*\d+(?!\d|\s*(?:항(?!목)|호|목|가지|년|월|번째|단계|[일명건개](?=\s|$|[를의가는]))))?)/g;
  for (const match of query.matchAll(articles)) {
    if (
      !match[0].startsWith("제") &&
      /^\s*원(?!문|칙)/.test(query.slice(match.index + match[0].length))
    )
      continue;
    const context = query.slice(start, match.index);
    const names = namedLaws(context, laws, true);
    if (names.size || otherRule.test(context)) scope = names;
    // An unlisted act's decree must not inherit the previous act's articles.
    if (!names.size && /(?<!같은\s*|동\s*)법(?:률)?[」』"’”']?\s*시행령/.test(context))
      scope = new Set();
    if (/시행령(?:의|상)?\s*$/.test(context) && scope.size === 1) {
      const [parent] = scope;
      const title = laws.get(parent!)?.split("(")[0];
      if (title && !title.endsWith("시행령")) {
        scope = namedLaws(`${title} 시행령`, laws);
        for (const key of scope) relevant.add(key);
      }
    }
    const article = "제" + match[1]!.replace(/\s/g, "");
    for (const key of scope) requested.add(`${key}#${article}`);
    start = match.index + match[0].length;
  }
  const firstByArticle = new Map<string, number>();
  const firstByLaw = new Map<string, number>();
  const exact: number[] = [];
  const candidates: number[] = [];
  hits.forEach(({ docKey, page }, i) => {
    if (!relevant.has(docKey)) return;
    candidates.push(i + 1);
    if (!firstByLaw.has(docKey)) firstByLaw.set(docKey, i + 1);
    // The page index is not the article number. A single article can span several hits.
    const article = webPage(docKey, page)?.label.split("(")[0];
    const key = `${docKey}#${article}`;
    if (requested.has(key)) {
      exact.push(i + 1);
      if (!firstByArticle.has(key)) firstByArticle.set(key, i + 1);
    }
  });
  // Cover distinct requested articles before continuations, then distinct named laws.
  const priority = [...firstByArticle.values(), ...exact, ...firstByLaw.values(), ...candidates];
  const selected = new Set<number>();
  // Without a title, a number alone may match many unrelated statutes. Only
  // expand the reservation when all matching articles point to the same law.
  const oneLaw = new Set(exact.map((n) => hits[n - 1]?.docKey)).size === 1;
  const reserve = Math.max(
    named.size ? 2 : 1,
    named.size || oneLaw ? firstByArticle.size : 0,
    named.size && !requested.size ? firstByLaw.size : 0,
  );
  for (const n of priority) {
    if (selected.size >= Math.min(limit, reserve)) break;
    selected.add(n);
  }
  for (let n = 1; selected.size < limit && n <= hits.length; n++) selected.add(n);
  return selected;
}

/**
 * What follows a picture description on the same line. The description itself is always
 * dropped; text is kept only when the description ends in a word such as "badge" and
 * Korean text follows ("Q2 badge 에이전트가 ..." keeps the question).
 */
function textAfterDescription(rest: string): string {
  const match = /^[\x20-\x7E]*?(?:badge|logo|bubble|icon)\s+((?:\*\*|__|["'‘“(])*[가-힣].*)$/.exec(
    rest,
  );
  return match?.[1] ?? "";
}

/** Turns retrieved markdown into plain running text. */
export function stripMarkdown(markdown: string): string {
  let text = markdown.replace(/\r\n?/g, "\n");
  // Fenced code and diagram blocks carry no readable prose.
  text = text.replace(/(```|~~~)[\s\S]*?(\1|$)/g, " ");
  text = text.replace(/<!--[\s\S]*?-->/g, " ");
  // Descriptions of pictures the parser leaves behind ("icon: Q2 badge", "logo: ...").
  text = text.replace(
    /(^|[\n|>])([ \t]*(?:#{1,6}[ \t]*)?(?:[-*+•][ \t]+)?)(?:icon|logo|photo|image):[ \t]*([^\n|<]*)/g,
    (_match, before: string, lead: string, rest: string) =>
      before + lead + textAfterDescription(rest),
  );
  text = text.replace(/<[^>\n]+>/g, " ");
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1");
  const lines = text.split("\n").map((line) => {
    let l = line.trim();
    if (/^\d{1,4}$/.test(l)) return ""; // a bare page number
    if (/^\|?[\s:|-]+\|?$/.test(l) && l.includes("-")) return ""; // table rule or hr
    l = l.replace(/^#{1,6}\s*/, "");
    l = l.replace(/^(>\s*)+/, "");
    l = l.replace(/^([-*+•]|\d+[.)])\s+/, "");
    l = l.replace(/\|/g, " ");
    return l;
  });
  text = lines.join(" ");
  text = text.replace(/(\*\*|__|~~|`)/g, "");
  text = text.replace(/(^|\s)[*_]+(?=\S)/g, "$1").replace(/(?<=\S)[*_]+(?=\s|$)/g, "");
  text = text.replace(/\\([!-/:-@[-`{-~])/g, "$1"); // escaped punctuation
  text = text.replace(/(?<!:)\\[nt](?![a-z])/g, " "); // a line break written out as "\n"
  // Any other backslash is a leftover, unless it sits inside a path such as C:\GPKI.
  text = text.replace(/(?<![A-Za-z0-9:])\\|\\(?![A-Za-z0-9가-힣])/g, "");
  return text.replace(/\s+/g, " ").trim();
}

function queryTokens(query: string): string[] {
  const tokens = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return [...new Set(tokens.filter((t) => t.length >= 2))];
}

/** Positions where a token, or its longest prefix of two or more characters, occurs. */
function tokenPositions(haystack: string, token: string): number[] {
  for (let len = token.length; len >= 2; len--) {
    const needle = token.slice(0, len);
    const positions: number[] = [];
    let from = 0;
    while (positions.length < 20) {
      const at = haystack.indexOf(needle, from);
      if (at === -1) break;
      positions.push(at);
      from = at + needle.length;
    }
    if (positions.length > 0) return positions;
  }
  return [];
}

/**
 * Cuts an excerpt of at most `max` characters around the place where the most query
 * words occur together. Ellipses count toward the limit.
 */
export function makeExcerpt(text: string, query: string, max = MAX_EXCERPT_LENGTH): string {
  const plain = text.replace(/\s+/g, " ").trim();
  if (plain.length <= max) return plain;

  const haystack = plain.toLowerCase();
  const perToken = queryTokens(query).map((t) => tokenPositions(haystack, t));
  const lead = Math.floor(max / 4);
  const body = max - 2; // room for a leading and a trailing ellipsis

  let bestStart = 0;
  let bestScore = 0;
  for (const positions of perToken) {
    for (const position of positions) {
      const start = Math.max(0, position - lead);
      const end = start + body;
      let score = 0;
      for (const other of perToken) {
        if (other.some((p) => p >= start && p < end)) score++;
      }
      if (score > bestScore || (score === bestScore && score > 0 && start < bestStart)) {
        bestScore = score;
        bestStart = start;
      }
    }
  }

  let start = Math.min(bestStart, plain.length - body);
  if (start > 0) {
    // Begin on a word boundary when one is near.
    const space = plain.indexOf(" ", start);
    if (space !== -1 && space - start < 20) start = space + 1;
  }
  let end = Math.min(plain.length, start + body);
  if (end < plain.length) {
    const space = plain.lastIndexOf(" ", end);
    if (space > start + body / 2) end = space;
  }
  // Never split a surrogate pair.
  if (start > 0 && /[\uDC00-\uDFFF]/.test(plain.charAt(start))) start++;
  if (end < plain.length && /[\uD800-\uDBFF]/.test(plain.charAt(end - 1))) end--;

  const excerpt =
    (start > 0 ? "…" : "") + plain.slice(start, end).trim() + (end < plain.length ? "…" : "");
  return excerpt.length > max ? excerpt.slice(0, max - 1) + "…" : excerpt;
}

/**
 * Filters and merges raw retrieval results: drops weak matches (rerank_score below 0.1)
 * and unknown documents, keeps one entry per document page (the strongest hit), keeps at
 * most MAX_RESULTS_PER_DOCUMENT pages per document (its strongest) so one long guide cannot fill the list,
 * and returns excerpts only — never the full content.
 */
export function processResults(
  raw: unknown,
  knownDocKeys: ReadonlySet<string>,
  query: string,
): SearchHit[] {
  return processResultsWithText(raw, knownDocKeys, query).map(({ docKey, page, excerpt }) => ({
    docKey,
    page,
    excerpt,
  }));
}

/** The same list in the same order, each hit with the page text the answer is written from. */
export function processResultsWithText(
  raw: unknown,
  knownDocKeys: ReadonlySet<string>,
  query: string,
): SearchHitWithText[] {
  if (!Array.isArray(raw)) return [];
  const best = new Map<string, { docKey: string; page: number; score: number; content: string }>();
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const record = item as Record<string, unknown>;
    const score = record["rerank_score"];
    const content = record["content"];
    const metadata = record["metadata"];
    if (typeof score !== "number" || !Number.isFinite(score) || score < MIN_RERANK_SCORE) continue;
    if (typeof content !== "string" || typeof metadata !== "object" || metadata === null) continue;
    const meta = metadata as Record<string, unknown>;
    const docKey = meta["doc"];
    const page = Number(meta["page"]);
    if (typeof docKey !== "string" || !knownDocKeys.has(docKey)) continue;
    if (!Number.isInteger(page) || page < 1) continue;
    const key = `${docKey}#${page}`;
    const existing = best.get(key);
    if (!existing || score > existing.score) best.set(key, { docKey, page, score, content });
  }
  const perDocument = new Map<string, number>();
  return [...best.values()]
    .sort((a, b) => b.score - a.score)
    .filter((hit) => {
      const shown = perDocument.get(hit.docKey) ?? 0;
      perDocument.set(hit.docKey, shown + 1);
      return shown < MAX_RESULTS_PER_DOCUMENT;
    })
    .map((hit) => {
      const text = stripMarkdown(hit.content);
      return { docKey: hit.docKey, page: hit.page, excerpt: makeExcerpt(text, query), text };
    })
    .filter((hit) => hit.excerpt.length > 0);
}
