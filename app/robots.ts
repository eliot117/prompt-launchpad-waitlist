import type { MetadataRoute } from "next";

const SITE_URL = "https://prompt-launchpad-waitlist.vercel.app";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // /verify, /confirm and /unsubscribe carry single-use tokens in the query string.
      // GET only renders a form (it never consumes a token) and the pages send noindex,
      // so this is defence in depth: there is nothing here to index.
      disallow: ["/verify", "/confirm", "/unsubscribe"],
    },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}
