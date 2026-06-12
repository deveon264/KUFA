import express, { type Express } from "express";
import cors from "cors";
import router from "./routes";
import { db } from "@workspace/db";
import { listingsTable, categoriesTable } from "@workspace/db/schema";
import { eq } from "drizzle-orm";

const app: Express = express();

app.use(cors());
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ extended: true, limit: "50mb" }));

app.get("/listing/:id", async (req, res) => {
  try {
    const listingId = parseInt(req.params.id);
    if (isNaN(listingId)) {
      res.status(400).send("Invalid listing ID");
      return;
    }

    const [result] = await db
      .select({
        id: listingsTable.id,
        title: listingsTable.title,
        description: listingsTable.description,
        price: listingsTable.price,
        city: listingsTable.city,
        condition: listingsTable.condition,
        images: listingsTable.images,
        categoryName: categoriesTable.name,
      })
      .from(listingsTable)
      .leftJoin(categoriesTable, eq(listingsTable.categoryId, categoriesTable.id))
      .where(eq(listingsTable.id, listingId))
      .limit(1);

    if (!result) {
      res.status(404).send("Listing not found");
      return;
    }

    const protocol = req.headers["x-forwarded-proto"] || req.protocol || "https";
    const host = req.headers["x-forwarded-host"] || req.headers.host || "";
    const baseUrl = `${protocol}://${host}`;
    const price =
      result.price != null
        ? `N$${result.price.toLocaleString()}`
        : "Lost & Found";
    const ogTitle = `${result.title} — ${price}`;
    const ogDesc = [
      result.city,
      result.categoryName,
      result.condition,
      result.description?.substring(0, 200),
    ].filter(Boolean).join(" · ");
    const hasImage = result.images && result.images.length > 0;
    const ogImageUrl = hasImage ? `${baseUrl}/api/listings/${result.id}/og-image` : "";

    const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(ogTitle)} — KUFA Marketplace</title>
  <meta property="og:type" content="product" />
  <meta property="og:site_name" content="KUFA Marketplace" />
  <meta property="og:title" content="${escapeHtml(ogTitle)}" />
  <meta property="og:description" content="${escapeHtml(ogDesc)}" />
  ${ogImageUrl ? `<meta property="og:image" content="${ogImageUrl}" />` : ""}
  <meta property="og:url" content="${baseUrl}/listing/${result.id}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${escapeHtml(ogTitle)}" />
  <meta name="twitter:description" content="${escapeHtml(ogDesc)}" />
  ${ogImageUrl ? `<meta name="twitter:image" content="${ogImageUrl}" />` : ""}
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; background: #1A1F1E; color: #fff; display: flex; align-items: center; justify-content: center; min-height: 100vh; }
    .card { max-width: 420px; width: 90%; background: #242928; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 24px rgba(0,0,0,0.3); }
    .card img { width: 100%; height: 280px; object-fit: cover; }
    .card .body { padding: 20px; }
    .card h1 { font-size: 20px; margin-bottom: 8px; }
    .price { color: #F49B4D; font-size: 22px; font-weight: 700; margin-bottom: 8px; }
    .meta { color: #999; font-size: 14px; margin-bottom: 12px; }
    .desc { color: #ccc; font-size: 14px; line-height: 1.5; }
    .badge { display: inline-block; background: linear-gradient(135deg, #4ECDC4, #44B3A9); color: #fff; padding: 8px 20px; border-radius: 20px; font-weight: 600; font-size: 14px; margin-top: 16px; text-decoration: none; }
  </style>
</head>
<body>
  <div class="card">
    ${ogImageUrl ? `<img src="${ogImageUrl}" alt="${escapeHtml(result.title)}" />` : ""}
    <div class="body">
      <div class="price">${escapeHtml(price)}</div>
      <h1>${escapeHtml(result.title)}</h1>
      <div class="meta">${escapeHtml(result.city)}${result.categoryName ? ` · ${escapeHtml(result.categoryName)}` : ""}${result.condition ? ` · ${escapeHtml(result.condition)}` : ""}</div>
      ${result.description ? `<div class="desc">${escapeHtml(result.description.substring(0, 300))}</div>` : ""}
      <a class="badge" href="#">View on KUFA</a>
    </div>
  </div>
</body>
</html>`;

    res.set("Content-Type", "text/html");
    res.set("Cache-Control", "public, max-age=3600");
    res.send(html);
  } catch (error) {
    console.error("OG listing page error:", error);
    res.status(500).send("Internal server error");
  }
});

app.use("/api", router);

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

export default app;
