import React from "react";
import Link from "next/link";
import { ArrowRight, Layers, Lock, Mail } from "lucide-react";

export interface LandingShellProps {
  ctaHref: string;
  ctaLabel: string;
  children: React.ReactNode;
}

export function LandingShell({
  ctaHref,
  ctaLabel,
  children,
}: LandingShellProps) {
  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900 overflow-x-hidden">
      {/* Compact Top Studio Service Bar (visible on desktop & mobile) */}
      <div
        id="studio-service-bar"
        className="border-b border-slate-800 bg-slate-900 text-slate-100"
      >
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 py-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
          <p className="text-xs sm:text-[13px] text-slate-200 leading-snug">
            Migrating a messy 500+ SKU catalog or distributor .xlsx? Get a free
            25-SKU dev-store-tested sample overnight.
          </p>
          <a
            id="studio-service-email-link"
            href="mailto:parshant@skupatch.com?subject=25-SKU%20Sample%20Catalog"
            className="inline-flex items-center gap-1.5 shrink-0 rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors whitespace-nowrap"
          >
            <Mail className="h-3.5 w-3.5 shrink-0" />
            <span>Email parshant@skupatch.com</span>
          </a>
        </div>
      </div>

      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div className="flex flex-wrap items-center gap-3">
              <Link href="/" className="flex items-center gap-2.5 group">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-xs group-hover:bg-emerald-700 transition-colors">
                  <Layers className="h-5 w-5" />
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-lg font-bold tracking-tight text-slate-900">
                    SkuPatch
                  </span>
                  <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-600">
                    Free Beta
                  </span>
                </div>
              </Link>

              <div className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/80 px-3 py-1 text-xs font-medium text-emerald-800">
                <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                <span>100% Browser-Local • No Store Access Required</span>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <Link
                href={ctaHref}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors"
              >
                <span>{ctaLabel}</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </div>
        </div>
      </header>

      <main className="flex-1 mx-auto w-full max-w-[1120px] px-4 sm:px-6 lg:px-8 py-8 sm:py-10">
        {children}
      </main>

      {/* Footer */}
      <footer className="mt-10 border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Link
              href="/"
              className="font-semibold text-slate-700 hover:text-slate-900"
            >
              SkuPatch
            </Link>
            <span className="text-slate-300">•</span>
            <span>
              100% client-side Shopify CSV toolkit — files never leave your
              browser.
            </span>
          </div>

          <nav
            aria-label="Footer navigation"
            className="flex flex-wrap items-center gap-x-4 gap-y-1"
          >
            <Link
              href="/shopify-supplier-price-stock-updater"
              className="text-slate-600 hover:text-slate-900 transition-colors"
            >
              Price &amp; Stock Updater
            </Link>
            <Link
              href="/shopify-csv-validator"
              className="text-slate-600 hover:text-slate-900 transition-colors"
            >
              CSV Validator
            </Link>
            <a
              href="https://migrate.skupatch.com"
              target="_blank"
              rel="noopener noreferrer"
              className="text-slate-600 hover:text-slate-900 transition-colors"
            >
              WooCommerce &amp; Supplier Migration Tool
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
