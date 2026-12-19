import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  FileCheck2,
  Lock,
  PackageCheck,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import { LandingShell } from "@/components/LandingShell";

const PAGE_URL = "https://www.skupatch.com/shopify-csv-validator";

export const metadata: Metadata = {
  title: "Shopify CSV Pre-Flight Validator & Auto-Fixer — SkuPatch",
  description:
    "Catch Shopify Product CSV import rejections before upload: invalid Status or booleans, currency symbols, comma decimals, non-contiguous Handles, option collisions, duplicate SKUs, negative stock, and multi-location inventory.",
  alternates: {
    canonical: "/shopify-csv-validator",
  },
  openGraph: {
    title: "Shopify CSV Pre-Flight Validator & Auto-Fixer — SkuPatch",
    description:
      "Run 10 automated Shopify Product CSV pre-flight checks locally in your browser. 1-click auto-fix for Excel corruption, currency symbols, invalid statuses, and broken Handles.",
    url: PAGE_URL,
    siteName: "SkuPatch",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Shopify CSV Pre-Flight Validator & Auto-Fixer — SkuPatch",
    description:
      "Browser-local Shopify CSV validator and 1-click auto-fixer for Product CSV imports and Multi-Location Inventory CSV exports.",
  },
};

const REJECTION_CHECKS = [
  {
    code: "INVALID_STATUS & POLICY",
    title: "Invalid Status, booleans, and uppercase inventory policies",
    detail:
      "Shopify Admin rejects uppercase Active, published, bogus_status, uppercase DENY, or backorder. SkuPatch normalizes known status/policy aliases to lowercase active/draft/archived and deny/continue, and lets you edit unrecognized values inline.",
    mode: "Auto-Fix + Inline",
  },
  {
    code: "PRICE & NUMBER FORMATTING",
    title: "Currency symbols & European decimal commas",
    detail:
      "Prices formatted as $199.00, 199.00 USD, 39,95, or 1.299,50 fail Shopify numeric parsing across Variant Price, Variant Compare At Price, Cost per item, and Variant Grams. Auto-fixed to plain dot-decimal numbers in 1 click.",
    mode: "1-Click Auto-Fix",
  },
  {
    code: "HANDLES, OPTIONS & SKUS",
    title: "Non-contiguous Handles, option collisions & header gaps",
    detail:
      "Detects Excel-sorted rows that split a Handle across blocks (1-click stable regrouping with parent Title row first), flags duplicate (Option1, Option2, Option3) variant tuples within a Handle, and audits missing Handle/Title headers or stray whitespace.",
    mode: "Auto-Fix + Inline",
  },
  {
    code: "INVENTORY & MULTI-LOCATION",
    title: "Negative/blank/text stock & multi-location inventory",
    detail:
      "Flags blank, negative (-3), or text (Out of Stock) Variant Inventory Qty on shopify-tracked rows. When Variant Inventory Qty is present, exports a separate 13-column Products > Inventory CSV for multi-warehouse stores.",
    mode: "Auto-Fix + Export",
  },
  {
    code: "EXCEL CORRUPTION",
    title: "Scientific-notation barcodes & smart/curly quotes",
    detail:
      "Flags Excel-truncated UPC/EAN barcodes (e.g. 8.01235E+12) with exact CSV row numbers for inline restoration, and converts typographic smart quotes (“ ” ‘ ’) in titles, HTML bodies, and headers to straight ASCII quotes.",
    mode: "Hybrid",
  },
  {
    code: "MEDIA URLS",
    title: "Malformed Image Src & Variant Image URLs",
    detail:
      "Ensures every image URL starts with http:// or https:// with no whitespace. Auto-prepends https:// for bare domains and protocol-relative // URLs, and flags broken paths for inline repair.",
    mode: "Hybrid",
  },
] as const;

const FAQS = [
  {
    question: "Why does Shopify reject a Product CSV edited in Excel?",
    answer:
      "Excel silently mutates Shopify CSVs in four common ways: converting 12–13 digit barcodes into scientific notation (8.01E+12), formatting prices with currency symbols or regional commas (39,95), re-sorting rows so a single Handle is split across non-contiguous blocks, and introducing curly smart quotes. SkuPatch detects all of these before you upload to Shopify Admin.",
  },
  {
    question:
      "What values does Shopify accept in Status and Variant Inventory Policy?",
    answer:
      "Shopify Product CSV requires exact lowercase 'active', 'draft', or 'archived' in the Status column (blank on child variant rows) and exact lowercase 'deny' or 'continue' in Variant Inventory Policy. Uppercase values like 'Active' or 'DENY' or custom values like 'published' or 'backorder' trigger import errors—SkuPatch catches and fixes them automatically.",
  },
  {
    question:
      "Why didn't my validated Product CSV update stock quantities in Shopify?",
    answer:
      "If your Shopify store has 2 or more locations (warehouses, retail stores, or 3PL fulfillment apps), Shopify's Product CSV importer ignores Variant Inventory Qty. Use the Multi-Location Inventory export right inside SkuPatch Validator to download a 13-column skupatch-inventory.csv file and upload it under Products > Inventory.",
  },
  {
    question: "Are my CSV files uploaded to a server during validation?",
    answer:
      "No. Every audit check, 1-click auto-fix, inline cell edit, and CSV export executes 100% locally in your browser with zero server uploads and no Shopify store connection required.",
  },
] as const;

export default function ShopifyCsvValidatorPage() {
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
      ctaHref="/?mode=validator"
      ctaLabel="Open CSV Pre-Flight Validator"
    >
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqSchema) }}
      />

      {/* Hero */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 sm:p-8 shadow-xs">
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-emerald-800">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5">
            <FileCheck2 className="h-3.5 w-3.5" />
            Mode 3 • 10-Check CSV Pre-Flight Validator
          </span>
          <span className="font-data text-slate-500">
            Instant audit + 1-click auto-fix
          </span>
        </div>

        <h1 className="mt-4 text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 max-w-3xl">
          Shopify CSV Pre-Flight Validator: Catch Import Rejections Before
          Upload
        </h1>

        <p className="mt-3 text-sm sm:text-base text-slate-600 leading-relaxed max-w-3xl">
          Audit any Shopify Product CSV locally before importing into Shopify
          Admin. Catch invalid{" "}
          <span className="font-data text-slate-800">Status</span> and{" "}
          <span className="font-data text-slate-800">
            Variant Inventory Policy
          </span>{" "}
          values, currency symbols, comma decimals, split{" "}
          <span className="font-data text-slate-800">Handle</span> blocks,
          duplicate option tuples, negative/text stock, and Excel-truncated
          barcodes—with 1-click auto-fixes and inline manual repair.
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Link
            href="/?mode=validator"
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-3 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 transition-colors"
          >
            <span>Open CSV Pre-Flight Validator</span>
            <ArrowRight className="h-4 w-4" />
          </Link>

          <Link
            href="/shopify-supplier-price-stock-updater"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
          >
            <span>Updating Prices from Supplier Sheets?</span>
          </Link>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
            10 automated Shopify schema &amp; data checks
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Wrench className="h-3.5 w-3.5 text-emerald-600" />
            1-click auto-fix + inline cell editor
          </span>
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-emerald-600" />
            100% browser-local execution
          </span>
        </div>
      </section>

      {/* Rejection Checks Matrix */}
      <section className="mt-8 space-y-4">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-slate-900">
            Exact Shopify Product CSV Errors Checked &amp; Repaired
          </h2>
          <p className="mt-1 text-sm text-slate-600">
            Every rule maps to a real Shopify Admin CSV import failure or silent
            catalog corruption bug.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {REJECTION_CHECKS.map((check) => (
            <article
              key={check.code}
              className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-data text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  {check.code}
                </span>
                <span className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                  {check.mode}
                </span>
              </div>
              <h3 className="text-sm font-semibold text-slate-900">
                {check.title}
              </h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                {check.detail}
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* Multi-Location Callout + CTA */}
      <section className="mt-8 rounded-2xl border border-amber-200 bg-amber-50/70 p-6 shadow-xs">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800 border border-amber-200">
              <PackageCheck className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-semibold text-amber-950">
                Multi-Location Inventory CSV Built Right Into Pre-Flight
              </h2>
              <p className="mt-1 text-xs sm:text-sm text-amber-900 leading-relaxed max-w-2xl">
                When your CSV includes{" "}
                <span className="font-data font-semibold">
                  Variant Inventory Qty
                </span>
                , SkuPatch alerts you to Shopify&apos;s multi-warehouse Product
                CSV limit and exports a clean 13-column{" "}
                <span className="font-data font-semibold">
                  skupatch-inventory.csv
                </span>{" "}
                for <span className="font-semibold">Products &gt; Inventory</span>
                .
              </p>
            </div>
          </div>

          <Link
            href="/?mode=validator"
            className="inline-flex items-center gap-1.5 self-start sm:self-center shrink-0 rounded-xl bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <ShieldAlert className="h-4 w-4 text-emerald-400" />
            <span>Audit Your CSV Now</span>
          </Link>
        </div>
      </section>

      {/* FAQ */}
      <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
        <div className="flex items-center gap-2">
          <AlertCircle className="h-4 w-4 text-emerald-600" />
          <h2 className="text-lg font-bold tracking-tight text-slate-900">
            Technical FAQ
          </h2>
        </div>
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
