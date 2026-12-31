// Guides collected from a website instead of a PDF. Each indexed "page" is one item of the
// site, so results show the item's name and open the address where it can be read.
// data/web-pages.json is written by docs/library/build/helpdesk_pages.mjs. Client-safe and pure.
import webPages from "../../data/web-pages.json";

type WebPage = { label: string; url: string };

/** The item of a website guide at that place; undefined for a PDF. */
export function webPage(docKey: string, page: number): WebPage | undefined {
  const pages: Record<string, WebPage[]> = webPages;
  return Object.hasOwn(pages, docKey) ? pages[docKey]?.[page - 1] : undefined;
}

/** Where in the guide a result is: "PDF 12쪽", or the item's name for a website. */
export function pageLabel(docKey: string, page: number): string {
  return webPage(docKey, page)?.label ?? `PDF ${page}쪽`;
}

/** The official address of that place: a website item has its own, a PDF has the document's. */
export function pageOfficialUrl(docKey: string, page: number, officialUrl: string): string {
  return webPage(docKey, page)?.url ?? officialUrl;
}
