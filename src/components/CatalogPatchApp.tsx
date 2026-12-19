"use client";

import React, { Suspense, useCallback, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  CheckCircle2,
  Database,
  FileCheck2,
  FileDiff,
  Layers,
  Lock,
  Mail,
  MessageSquare,
  ShieldCheck,
  Table2,
  X,
} from "lucide-react";
import { ParsedSheet } from "@/lib/shopifySchema";
import { FeedbackModal } from "@/components/FeedbackModal";
import {
  PatcherWorkspace,
  PatcherWorkspaceHandle,
} from "@/components/PatcherWorkspace";
import {
  CatalogBuilderWorkspace,
  CatalogBuilderWorkspaceHandle,
} from "@/components/CatalogBuilderWorkspace";
import {
  ValidatorWorkspace,
  ValidatorWorkspaceHandle,
} from "@/components/ValidatorWorkspace";

type WorkspaceMode = "patcher" | "builder" | "validator";

interface ModeTabConfig {
  id: WorkspaceMode;
  domId: string;
  label: string;
  stepTag: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}

const MODE_TABS: ModeTabConfig[] = [
  {
    id: "patcher",
    domId: "tab-patcher",
    label: "Safe Price & Stock Patcher",
    stepTag: "Primary",
    description:
      "Update prices and inventory from supplier sheets without touching row order, Handles, options, or images.",
    icon: FileDiff,
  },
  {
    id: "builder",
    domId: "tab-builder",
    label: "New Catalog Builder",
    stepTag: "Mode 2",
    description:
      "Convert flat wholesale sheets or WooCommerce exports into Shopify parent + child variant CSVs with 1,000-row splitting.",
    icon: Table2,
  },
  {
    id: "validator",
    domId: "tab-validator",
    label: "CSV Pre-Flight Validator",
    stepTag: "Mode 3",
    description:
      "Audit Shopify CSVs for Excel sorting damage, scientific barcodes, smart quotes, comma decimals, and duplicate options.",
    icon: FileCheck2,
  },
];

function CatalogPatchAppInner({
  urlMode,
}: {
  urlMode: WorkspaceMode | null;
}) {
  const [selectedMode, setSelectedMode] = useState<WorkspaceMode | null>(null);
  const activeMode: WorkspaceMode = selectedMode ?? urlMode ?? "patcher";
  const setActiveMode = useCallback((mode: WorkspaceMode) => {
    setSelectedMode(mode);
  }, []);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const patcherRef = useRef<PatcherWorkspaceHandle>(null);
  const builderRef = useRef<CatalogBuilderWorkspaceHandle>(null);
  const validatorRef = useRef<ValidatorWorkspaceHandle>(null);

  const notify = useCallback((message: string) => {
    setToastMessage(message);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  const handleLoadSampleForActiveMode = () => {
    if (activeMode === "patcher") {
      patcherRef.current?.loadSample();
    } else if (activeMode === "builder") {
      builderRef.current?.loadSample();
    } else {
      validatorRef.current?.loadSample();
    }
  };

  const handleOpenNewSkusInBuilder = useCallback(
    (sheet: ParsedSheet) => {
      builderRef.current?.loadExternalSheet(sheet);
      setActiveMode("builder");
      notify(
        `Loaded ${sheet.rows.length} new supplier SKU${sheet.rows.length === 1 ? "" : "s"} into New Catalog Builder`
      );
    },
    [notify, setActiveMode]
  );

  const activeTabConfig =
    MODE_TABS.find((tab) => tab.id === activeMode) ?? MODE_TABS[0];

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
            {/* Brand + Trust Pill */}
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-600 text-white shadow-xs">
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
              </div>

              <div
                id="trust-pill"
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50/80 px-3 py-1 text-xs font-medium text-emerald-800"
              >
                <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
                <span>100% Browser-Local • No Store Access Required</span>
              </div>
            </div>

            {/* Right Actions */}
            <div className="flex items-center gap-2.5">
              <button
                id="navbar-load-sample-btn"
                type="button"
                onClick={handleLoadSampleForActiveMode}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:border-emerald-400 hover:bg-emerald-50 hover:text-emerald-800 transition-colors cursor-pointer"
              >
                <Database className="h-3.5 w-3.5 text-emerald-600" />
                <span>Load Sample Data</span>
              </button>

              <button
                id="navbar-feedback-btn"
                type="button"
                onClick={() => setFeedbackOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>Feedback / Pro Access</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main className="flex-1 mx-auto w-full max-w-[1440px] px-4 sm:px-6 lg:px-8 py-6">
        {/* Mode Switcher Bar */}
        <section
          aria-label="Workspace mode switcher"
          className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 shadow-xs"
        >
          <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900">
                {activeTabConfig.label}
              </h1>
              <p className="mt-1 text-sm text-slate-600 max-w-3xl leading-relaxed">
                {activeTabConfig.description}
              </p>
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-500 shrink-0">
              <ShieldCheck className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>Zero server uploads • RFC 4180 UTF-8 CSV output</span>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="SkuPatch Tools"
            className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-2.5 rounded-xl bg-slate-100/90 p-1.5 border border-slate-200/70"
          >
            {MODE_TABS.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeMode === tab.id;
              return (
                <button
                  key={tab.id}
                  id={tab.domId}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveMode(tab.id)}
                  className={`flex items-center justify-between gap-2 rounded-lg px-4 py-2.5 text-left transition-all cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-1 ${
                    isActive
                      ? "bg-white text-slate-900 shadow-xs ring-1 ring-slate-200"
                      : "text-slate-600 hover:bg-white/60 hover:text-slate-900"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div
                      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
                        isActive
                          ? "bg-emerald-600 text-white"
                          : "bg-slate-200/80 text-slate-600"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <span className="text-sm font-semibold">{tab.label}</span>
                  </div>
                  <span
                    className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                      isActive
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                        : "bg-slate-200/70 text-slate-600"
                    }`}
                  >
                    {tab.stepTag}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* Keep all three workspaces mounted so state persists cleanly across tab switches */}
        <div
          role="tabpanel"
          aria-labelledby="tab-patcher"
          className={activeMode === "patcher" ? "block" : "hidden"}
        >
          <PatcherWorkspace
            ref={patcherRef}
            onNotify={notify}
            onOpenNewSkusInBuilder={handleOpenNewSkusInBuilder}
          />
        </div>

        <div
          role="tabpanel"
          aria-labelledby="tab-builder"
          className={activeMode === "builder" ? "block" : "hidden"}
        >
          <CatalogBuilderWorkspace ref={builderRef} onNotify={notify} />
        </div>

        <div
          role="tabpanel"
          aria-labelledby="tab-validator"
          className={activeMode === "validator" ? "block" : "hidden"}
        >
          <ValidatorWorkspace ref={validatorRef} onNotify={notify} />
        </div>
      </main>

      {/* Footer */}
      <footer className="mt-10 border-t border-slate-200 bg-white">
        <div className="mx-auto max-w-[1440px] px-4 sm:px-6 lg:px-8 py-4 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-semibold text-slate-700">SkuPatch</span>
            <span className="text-slate-300">•</span>
            <span>
              100% client-side Shopify CSV toolkit — files never leave your browser.
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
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
            <span className="text-slate-300 hidden sm:inline">•</span>
            <button
              type="button"
              onClick={() => setFeedbackOpen(true)}
              className="font-semibold text-emerald-700 hover:text-emerald-800 underline underline-offset-2 cursor-pointer"
            >
              Feedback / Pro Access
            </button>
          </div>
        </div>
      </footer>

      {/* Toast Notification */}
      {toastMessage ? (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-40 flex items-center gap-2.5 rounded-xl border border-emerald-200 bg-slate-900 px-4 py-3 text-xs font-medium text-white shadow-lg max-w-md"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span className="leading-snug">{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            aria-label="Dismiss notification"
            className="ml-1 rounded p-0.5 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ) : null}

      {/* Feedback / Pro Access Modal */}
      <FeedbackModal
        isOpen={feedbackOpen}
        onClose={() => setFeedbackOpen(false)}
      />
    </div>
  );
}

function CatalogPatchAppWithSearchParams() {
  const searchParams = useSearchParams();
  const modeParam = searchParams.get("mode");
  const urlMode: WorkspaceMode | null =
    modeParam === "patcher" ||
    modeParam === "builder" ||
    modeParam === "validator"
      ? modeParam
      : null;

  return <CatalogPatchAppInner urlMode={urlMode} />;
}

export function CatalogPatchApp() {
  return (
    <Suspense fallback={<CatalogPatchAppInner urlMode={null} />}>
      <CatalogPatchAppWithSearchParams />
    </Suspense>
  );
}
