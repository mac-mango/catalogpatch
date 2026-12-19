import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FileDiff,
  ImageOff,
  Lock,
  PackageCheck,
  ShieldCheck,
} from "lucide-react";
import { LandingShell } from "@/components/LandingShell";

const PAGE_URL = "https://www.skupatch.com/shopify-supplier-price-stock-updater";

export const metadata: Metadata = {
  title:
    "Shopify Supplier Price & Stock CSV Updater (No Image Duplication) — SkuPatch",
  description:
    "Patch Shopify Variant Price, Compare At Price, Cost per item, and stock from supplier .xlsx/.csv sheets locally in your browser without duplicating product images or breaking Variant IDs. Includes Multi-Location Inventory CSV export.",
  alternates: {
    canonical: "/shopify-supplier-price-stock-updater",
  },
  openGraph: {
    title:
      "Shopify Supplier Price & Stock CSV Updater (No Image Duplication) — SkuPatch",
    description:
      "Update Shopify prices, compare-at prices, costs, and inventory from messy supplier sheets without breaking row order, duplicating media URLs, or losing multi-location stock.",
    url: PAGE_URL,
    siteName: "SkuPatch",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title:
      "Shopify Supplier Price & Stock CSV Updater (No Image Duplication) — SkuPatch",
    description:
      "Browser-local Shopify CSV patcher with Strip Image Columns safe overwrite mode and 13-column Multi-Location Inventory CSV export.",
  },
};

const FAILURE_MODES = [
  {
    icon: ImageOff,
    title: "Product image duplication on overwrite",
    error:
      "Re-importing Image Src, Image Position, Image Alt Text, or Variant Image triggers Shopify media reprocessing and duplicate gallery images.",
    fix: "SkuPatch enables Strip Image Columns by default: all 4 media columns are excluded and pure image-only rows are dropped so existing Shopify media stays untouched.",
  },
  {
    icon: ShieldCheck,
    title: "Broken Variant IDs from Excel sorting",
    error:
      "Opening a Shopify export in Excel to run VLOOKUP often re-sorts rows, alters Handle grouping, or mangles Option1/2/3 columns—destroying Variant IDs and order history links.",
    fix: "Safety Lock mutates only mapped numeric cells on matched SKU/Barcode rows. Row order, Handles, Option1/2/3 values, and multi-line Body (HTML) stay byte-for-byte identical.",
  },
  {
    icon: AlertTriangle,
    title: "Silent overwrites from messy supplier spreadsheets",
    error:
      "Supplier .xlsx/.csv files mix currency symbols ($199.00, 52.00 USD), European decimal commas (45,50), blank cells, negative stock (-5), and duplicate SKUs.",
    fix: "SkuPatch normalizes currency and comma decimals, never wipes existing prices/stock on blank or negative price cells, clamps negative stock to 0, and flags duplicate supplier SKUs.",
  },
  {
    icon: PackageCheck,
    title: "Multi-location stores ignoring Variant Inventory Qty",
    error:
      "On Shopify stores with 2+ warehouses or 3PL fulfillment locations, the Product CSV importer silently ignores Variant Inventory Qty updates.",
    fix: "Whenever stock changes are detected, SkuPatch generates a separate 13-column Shopify Inventory CSV (Products > Inventory) with your exact Location name and raw string SKUs preserved.",
  },
] as const;

const WORKFLOW_STEPS = [
  {
    step: "01",
    title: "Load File A (Shopify export) + File B (Supplier .xlsx / .csv)",
    detail:
      "Both files are parsed 100% locally in browser memory via PapaParse and SheetJS. Nothing is uploaded and no Shopify OAuth app access is required.",
  },
  {
    step: "02",
    title: "Verify SKU/Barcode match & optional markup rules",
    detail:
      "Auto-detect prioritizes Price/Retail/MSRP columns over Cost. Apply direct supplier prices or wholesale cost markup/margin rules with .99, .95, or whole-dollar rounding, and save supplier presets in localStorage.",
  },
  {
    step: "03",
    title: "Audit the dry-run diff & export safe Shopify CSVs",
    detail:
      "Filter by Price Up, Price Down, Out of Stock, New SKUs, or Unmatched; override individual cells inline; then download skupatch-patched.csv (image columns stripped) and skupatch-inventory.csv for multi-location warehouses.",
  },
] as const;

const FAQS = [
  {
    question:
      "Why does overwriting a Shopify Product CSV duplicate product images?",
    answer:
      "When you check 'Overwrite products with matching handles' in Shopify Admin and your CSV still includes Image Src, Image Position, Image Alt Text, or Variant Image columns, Shopify re-fetches image URLs and can append duplicate media. SkuPatch's Strip Image Columns toggle (enabled by default) removes all four image columns and drops pure image-only rows so existing media is never reprocessed.",
  },
  {
    question:
      "How do I update inventory if my Shopify store has multiple warehouses or 3PL locations?",
    answer:
      "Shopify's Product CSV ignores Variant Inventory Qty when a store has 2 or more locations. When SkuPatch detects stock quantity changes, it shows a Location field (defaulting to 'Shop location') and an 'Export Inventory-Only CSV' button that outputs Shopify's 13-column Inventory CSV (Handle, Title, Option1-3, SKU, HS Code, COO, Location, Available) ready for Products > Inventory.",
  },
  {
    question:
      "Will blank cells or negative prices in a supplier spreadsheet wipe my existing Shopify prices?",
    answer:
      "No. Blank supplier cells leave your existing Shopify Variant Price and Variant Inventory Qty untouched. Invalid negative prices (such as -15.00) and non-numeric text (such as 'N/A' or 'Out of Stock') are ignored with a cleaning note instead of overwriting store prices to 0.00.",
  },
  {
    question:
      "Does SkuPatch upload my supplier cost sheet or require Shopify API permissions?",
    answer:
      "No. SkuPatch runs 100% client-side in your browser with zero backend and zero Shopify OAuth. Your store exports, wholesale costs, and supplier spreadsheets never leave your machine.",
  },
] as const;

export default function ShopifySupplierPriceStockUpdaterPage() {
  const faqSchema = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: FAQS.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };

  return (
    <LandingShell
      ctaHref="/?mode=patcher"
      ctaLabel="Open Price & Stock Patcher"
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />

      {/* Hero */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-emerald-800">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5">
            <FileDiff className="h-3.5 w-3.5" />
            Mode 1 • Safe Price &amp; Stock Patcher
          </span>
          <span className="font-data text-slate-500">
            .csv / .xlsx / .xls → RFC 4180 UTF-8
          </span>
        </div>

        <h1 className="mt-4 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 max-w-3xl">
          Shopify Supplier Price &amp; Stock Updater Without Image Duplication
          or Broken Variants
        </h1>

        <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed max-w-3xl">
          Patch <span className="font-data text-slate-800">Variant Price</span>,{" "}
          <span className="font-data text-slate-800">
            Variant Compare At Price
          </span>
          , <span className="font-data text-slate-800">Cost per item</span>, and{" "}
          <span className="font-data text-slate-800">
            Variant Inventory Qty
          </span>{" "}
          directly from supplier spreadsheets in your browser. Row order,{" "}
          <span className="font-data text-slate-800">Handle</span> grouping, and{" "}
          <span className="font-data text-slate-800">Option1/2/3</span> columns
          stay locked; media columns are stripped by default.
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link
            href="/?mode=patcher"
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 transition-colors"
          >
            <span>Open Safe Price &amp; Stock Patcher</span>
            <ArrowRight className="h-4 w-4" />
          </Link>

          <Link
            href="/shopify-csv-validator"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <span>Need CSV Pre-Flight Validation?</span>
          </Link>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            Strip Image Columns ON by default
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            13-column Multi-Location Inventory CSV
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-emerald-600" />
            Zero uploads • Zero Shopify OAuth
          </span>
        </div>
      </section>

      {/* Exact Shopify Overwrite Failure Modes */}
      <section className="mt-8 space-y-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-slate-900">
            4 Shopify CSV Overwrite Bugs SkuPatch Prevents
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Built around the exact failure modes that break production catalogs
            during monthly supplier price and stock updates.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {FAILURE_MODES.map((item) => {
            const Icon = item.icon;
            return (
              <article
                key={item.title}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-3"
              >
                <div className="flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                    <Icon className="h-4 w-4" />
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {item.title}
                  </h3>
                </div>
                <p className="text-xs text-rose-900 bg-rose-50/70 border border-rose-200/70 rounded-lg px-3 py-2 leading-relaxed">
                  <strong className="font-semibold">Failure mode:</strong>{" "}
                  {item.error}
                </p>
                <p className="text-xs text-slate-700 leading-relaxed">
                  <strong className="font-semibold text-emerald-800">
                    SkuPatch safeguard:
                  </strong>{" "}
                  {item.fix}
                </p>
              </article>
            );
          })}
        </div>
      </section>

      {/* Workflow */}
      <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <h2 className="text-lg font-bold tracking-tight text-slate-900">
          3-Step Browser-Local Patching Flow
        </h2>
        <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
          {WORKFLOW_STEPS.map((item) => (
            <div
              key={item.step}
              className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4"
            >
              <span className="font-data text-xs font-bold text-emerald-700">
                STEP {item.step}
              </span>
              <h3 className="mt-1 text-sm font-semibold text-slate-900">
                {item.title}
              </h3>
              <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                {item.detail}
              </p>
            </div>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
          <p className="text-xs sm:text-sm font-medium text-emerald-950">
            Test instantly with the embedded 18-row Northwind Outdoor Gear store
            + Q1 supplier update sheet—no files needed.
          </p>
          <Link
            href="/?mode=patcher"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors whitespace-nowrap"
          >
            <span>Launch Patcher</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>
      </section>

      {/* FAQ */}
      <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <h2 className="text-lg font-bold tracking-tight text-slate-900">
          Technical FAQ
        </h2>
        <dl className="mt-4 divide-y divide-slate-100">
          {FAQS.map((faq) => (
            <div key={faq.question} className="py-4 first:pt-0 last:pb-0">
              <dt className="text-sm font-semibold text-slate-900">
                {faq.question}
              </dt>
              <dd className="mt-1.5 text-xs sm:text-sm text-slate-600 leading-relaxed">
                {faq.answer}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    </LandingShell>
  );
}
