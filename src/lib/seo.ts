// Extract of the site's seo.ts: the public address and document links.

/** The one public address of the site. Canonical links never follow the host of the request. */
export const SITE_URL = "https://guides.modernweblabs.com";

/** A document page's address without query or hash. */
export function documentUrl(docKey: string): string {
  return `${SITE_URL}/docs/${encodeURIComponent(docKey)}`;
}
