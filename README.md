# CatalogPatch

**100% Browser-Local Shopify CSV Safe Patcher, Variant-Safe Catalog Builder & Pre-Flight CSV Validator.**

Live app: https://catalogpatch-jade.vercel.app

Zero backend, zero file uploads to any server, and zero Shopify OAuth required — all `.csv`, `.xlsx`, and `.xls` parsing, diffing, validation, and RFC 4180 UTF-8 CSV exports run completely client-side in the browser.

## Features

### 1. Safe Price & Stock Patcher (Primary)
Update prices, compare-at prices, costs, and inventory quantities from supplier spreadsheets (`.xlsx`, `.xls`, or `.csv`) without Excel sorting rows, breaking variant-to-image links, or altering option columns.
- **Safety Lock invariants**: Row count, row order, `Handle`, `Option1/2/3 Name & Value`, `Image Src` rows, and all unmapped columns stay 100% byte-for-byte identical to your original Shopify export.
- **Smart Column Mapping & Presets**: Auto-detects common store and supplier headers, with `localStorage` supplier preset saving/loading.
- **Pricing Rules**: Use supplier price directly or apply markup (Multiplier or Fixed Margin %), smart rounding (`.99`, `.95`, nearest whole dollar), optional auto compare-at price, and an OFF-by-default zero-unmatched-inventory toggle.
- **Live Dry-Run Diff Table**: KPI summary cards, filter pills (`All Changes`, `Price Up`, `Price Down`, `Out of Stock`, `New SKUs`, `Unmatched`), inline cell overrides, and CSV exports for patched Shopify import, new supplier SKUs, and change log.

### 2. Variant-Safe New Catalog Builder
Convert flat wholesale spreadsheets (`.xlsx`/`.xls`/`.csv`) or WooCommerce exports into Shopify's strict parent-row + child-variant-row product import format.
- **Smart Variant Grouping**: Group by Style Code, Parent SKU, Title, or any column; generates clean URL-safe Handles with parent fields only on the first row per Handle.
- **Duplicate Option Detection**: Flags colliding `Option1 + Option2 + Option3` combinations within the same Handle for instant inline resolution.
- **1,000-Variant Auto-Splitter**: Automatically splits catalogs exceeding Shopify's non-Plus 1,000-variant daily CSV limit into Day 1 / Day 2+ chunks without ever splitting a product's Handle across two files.

### 3. CSV Pre-Flight Validator & Auto-Fixer
Audit any Shopify product CSV before uploading to Shopify Admin across 9 checks:
1. Non-contiguous Handles (1-click safe regrouping)
2. Excel scientific-notation barcodes (e.g. `8.01E+12`)
3. Curly/smart quotes (`“ ” ‘ ’`) auto-converted to straight quotes
4. European decimal commas (`19,99` → `19.99`)
5. Invalid `Variant Inventory Policy` (`deny` / `continue`)
6. Blank `Variant Inventory Qty` when tracker is `shopify`
7. Duplicate option combinations within the same Handle
8. Invalid/missing Shopify headers or header whitespace
9. Malformed `Image Src` URLs

## Tech Stack
- **Next.js** (App Router, static export) + **TypeScript** + **Tailwind CSS**
- **PapaParse** (RFC 4180 CSV parsing & export)
- **SheetJS (`xlsx`)** (`.xlsx` / `.xls` supplier spreadsheets)
- **Lucide React** icons & **Vitest** unit tests

## Local Development

```bash
npm install
npm run dev
```

Open http://localhost:3000 in your browser.

## Scripts

```bash
npm test       # Run 23 Vitest invariant & engine tests
npm run lint   # Run ESLint
npm run build  # Build static production export into out/
```
