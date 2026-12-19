import type { MetadataRoute } from "next";

export const dynamic = "force-static";

const SITE_URL = "https://www.skupatch.com";

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();

  return [
    {
      url: `${SITE_URL}/`,
      lastModified,
      changeFrequency: "weekly",
      priority: 1,
    },
    {
      url: `${SITE_URL}/shopify-supplier-price-stock-updater`,
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: `${SITE_URL}/shopify-csv-validator`,
      lastModified,
      changeFrequency: "weekly",
      priority: 0.9,
    },
  ];
}
