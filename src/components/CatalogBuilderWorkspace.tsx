"use client";

import React, { useCallback, useImperativeHandle, useMemo, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileDown,
  FileSpreadsheet,
  Filter,
  Layers,
  Package,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Split,
  Wand2,
} from "lucide-react";
import {
  type ParsedSheet,
  type ShopifyBuilderHeader,
  SHOPIFY_BUILDER_HEADERS,
  SHOPIFY_DAILY_VARIANT_LIMIT,
  SHOPIFY_PARENT_ONLY_HEADERS,
  downloadCsvFile,
} from "@/lib/shopifySchema";
import {
  type CatalogBuilderDefaults,
  type CatalogBuilderMapping,
  type CatalogChunk,
  type OptionCellOverride,
  DEFAULT_BUILDER_DEFAULTS,
  autoDetectBuilderMapping,
  buildShopifyCatalog,
} from "@/lib/catalogBuilder";
import { getSampleMode2Sheet } from "@/lib/sampleData";
import { FileDropzone } from "@/components/FileDropzone";

export interface CatalogBuilderWorkspaceHandle {
  loadSample: () => void;
  loadExternalSheet: (sheet: ParsedSheet) => void;
}

export interface CatalogBuilderWorkspaceProps {
  ref?: React.Ref<CatalogBuilderWorkspaceHandle>;
  onNotify: (message: string) => void;
}

interface MapperSection {
  id: string;
  title: string;
  description: string;
  fields: readonly ShopifyBuilderHeader[];
}

const MAPPER_SECTIONS: readonly MapperSection[] = [
  {
    id: "core-product",
    title: "Core Product & Options",
    description: "Product identity, merchandising copy, status, and variant option pairs",
    fields: [
      "Handle",
      "Title",
      "Body (HTML)",
      "Vendor",
      "Product Category",
      "Type",
      "Tags",
      "Published",
      "Option1 Name",
      "Option1 Value",
      "Option2 Name",
      "Option2 Value",
      "Option3 Name",
      "Option3 Value",
      "Status",
    ],
  },
  {
    id: "pricing-inventory",
    title: "Pricing, Inventory & Identifiers",
    description: "SKU keys, retail/compare pricing, unit cost, stock tracking, and barcodes",
    fields: [
      "Variant SKU",
      "Variant Price",
      "Variant Compare At Price",
      "Cost per item",
      "Variant Inventory Tracker",
      "Variant Inventory Qty",
      "Variant Inventory Policy",
      "Variant Fulfillment Service",
      "Variant Barcode",
    ],
  },
  {
    id: "shipping-media",
    title: "Shipping, Tax & Media",
    description: "Variant weight, fulfillment flags, taxability, and product imagery",
    fields: [
      "Variant Grams",
      "Variant Requires Shipping",
      "Variant Taxable",
      "Image Src",
      "Image Alt Text",
    ],
  },
];

const ROWS_PER_PAGE = 100;

function createEmptyMapping(): CatalogBuilderMapping {
  return {
    groupByColumn: "",
    columns: {},
    defaults: { ...DEFAULT_BUILDER_DEFAULTS },
  };
}

function buildExportBaseName(fileName: string): string {
  const stem = fileName
    .replace(/\.(csv|xlsx|xls)$/i, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!stem) return "skupatch-catalog";
  return stem.startsWith("skupatch-") ? stem : `skupatch-${stem}`;
}

function formatRowNumberList(rowIndices: number[]): string {
  const oneBased = rowIndices.map((idx) => idx + 1);
  if (oneBased.length === 0) return "";
  if (oneBased.length === 1) return `row ${oneBased[0]}`;
  if (oneBased.length === 2) return `rows ${oneBased[0]} & ${oneBased[1]}`;
  const head = oneBased.slice(0, -1).join(", ");
  const last = oneBased[oneBased.length - 1];
  return `rows ${head} & ${last}`;
}

export function CatalogBuilderWorkspace({
  ref,
  onNotify,
}: CatalogBuilderWorkspaceProps) {
  const [sheet, setSheet] = useState<ParsedSheet | null>(null);
  const [mapping, setMapping] = useState<CatalogBuilderMapping>(createEmptyMapping);
  const [optionOverrides, setOptionOverrides] = useState<
    Record<number, OptionCellOverride>
  >({});
  const [isMapperOpen, setIsMapperOpen] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [showDuplicatesOnly, setShowDuplicatesOnly] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  const handleSheetLoaded = useCallback(
    (nextSheet: ParsedSheet) => {
      const detected = autoDetectBuilderMapping(nextSheet);
      setSheet(nextSheet);
      setMapping(detected);
      setOptionOverrides({});
      setSearchQuery("");
      setShowDuplicatesOnly(false);
      setCurrentPage(1);

      const mappedCount = Object.values(detected.columns).filter(Boolean).length;
      onNotify(
        `Loaded ${nextSheet.fileName} (${nextSheet.rows.length.toLocaleString()} rows) — auto-mapped ${mappedCount} Shopify columns.`
      );
    },
    [onNotify]
  );

  const handleLoadSample = useCallback(() => {
    const sampleSheet = getSampleMode2Sheet();
    const detected = autoDetectBuilderMapping(sampleSheet);
    setSheet(sampleSheet);
    setMapping(detected);
    setOptionOverrides({});
    setSearchQuery("");
    setShowDuplicatesOnly(false);
    setCurrentPage(1);
    onNotify(
      `Loaded sample wholesale apparel sheet (${sampleSheet.rows.length} rows across 4 styles with Color & Size variants).`
    );
  }, [onNotify]);

  useImperativeHandle(
    ref,
    () => ({
      loadSample: handleLoadSample,
      loadExternalSheet: handleSheetLoaded,
    }),
    [handleLoadSample, handleSheetLoaded]
  );

  const handleClearSheet = () => {
    setSheet(null);
    setMapping(createEmptyMapping());
    setOptionOverrides({});
    setSearchQuery("");
    setShowDuplicatesOnly(false);
    setCurrentPage(1);
  };

  const handleGroupByChange = (nextColumn: string) => {
    setMapping((prev) => ({
      ...prev,
      groupByColumn: nextColumn,
    }));
    setOptionOverrides({});
    setCurrentPage(1);
  };

  const handleDefaultChange = <K extends keyof CatalogBuilderDefaults>(
    key: K,
    value: CatalogBuilderDefaults[K]
  ) => {
    setMapping((prev) => ({
      ...prev,
      defaults: {
        ...prev.defaults,
        [key]: value,
      },
    }));
  };

  const handleColumnMappingChange = (
    shopifyHeader: ShopifyBuilderHeader,
    sourceColumn: string
  ) => {
    setMapping((prev) => {
      const nextColumns = { ...prev.columns };
      if (sourceColumn === "") {
        delete nextColumns[shopifyHeader];
      } else {
        nextColumns[shopifyHeader] = sourceColumn;
      }
      return {
        ...prev,
        columns: nextColumns,
      };
    });

    if (
      shopifyHeader === "Option1 Value" ||
      shopifyHeader === "Option2 Value" ||
      shopifyHeader === "Option3 Value"
    ) {
      setOptionOverrides({});
    }
  };

  const handleResetAutoDetect = () => {
    if (!sheet) return;
    const detected = autoDetectBuilderMapping(sheet);
    setMapping(detected);
    setOptionOverrides({});
    setCurrentPage(1);
    const mappedCount = Object.values(detected.columns).filter(Boolean).length;
    onNotify(`Re-detected ${mappedCount} Shopify column mappings from headers.`);
  };

  const handleOptionOverrideChange = (
    outputRowIndex: number,
    field: keyof OptionCellOverride,
    value: string
  ) => {
    setOptionOverrides((prev) => ({
      ...prev,
      [outputRowIndex]: {
        ...prev[outputRowIndex],
        [field]: value,
      },
    }));
  };

  const handleResetOptionOverrides = () => {
    setOptionOverrides({});
    onNotify("Cleared all inline Option1/2/3 edits.");
  };

  const result = useMemo(() => {
    if (!sheet) return null;
    return buildShopifyCatalog(
      sheet,
      mapping,
      optionOverrides,
      SHOPIFY_DAILY_VARIANT_LIMIT
    );
  }, [sheet, mapping, optionOverrides]);

  const mappedFieldCount = useMemo(() => {
    return SHOPIFY_BUILDER_HEADERS.filter((h) => Boolean(mapping.columns[h])).length;
  }, [mapping.columns]);

  const costColIndex = useMemo(() => {
    if (!result) return -1;
    return result.headers.indexOf("Cost per item");
  }, [result]);

  const opt1NameColIndex = useMemo(() => {
    if (!result) return -1;
    return result.headers.indexOf("Option1 Name");
  }, [result]);

  const opt2NameColIndex = useMemo(() => {
    if (!result) return -1;
    return result.headers.indexOf("Option2 Name");
  }, [result]);

  const opt3NameColIndex = useMemo(() => {
    if (!result) return -1;
    return result.headers.indexOf("Option3 Name");
  }, [result]);

  const displayOptionNames = useMemo(() => {
    const parentRows =
      result?.rows.filter((_, idx) => result.rowMeta[idx]?.isParentRow) ?? [];
    const pickParentName = (colIdx: number, fallback: string): string => {
      if (colIdx >= 0) {
        const nonDefault = parentRows.find((r) => {
          const v = (r[colIdx] ?? "").trim();
          return v !== "" && v !== "Title";
        });
        if (nonDefault) return nonDefault[colIdx].trim();
        const firstNonEmpty = parentRows.find(
          (r) => (r[colIdx] ?? "").trim() !== ""
        );
        if (firstNonEmpty) return firstNonEmpty[colIdx].trim();
      }
      return fallback.trim();
    };
    const opt1 = pickParentName(opt1NameColIndex, mapping.defaults.option1Name);
    const opt2 = pickParentName(opt2NameColIndex, mapping.defaults.option2Name);
    const opt3 = pickParentName(opt3NameColIndex, mapping.defaults.option3Name);
    return { opt1, opt2, opt3 };
  }, [
    result,
    mapping.defaults.option1Name,
    mapping.defaults.option2Name,
    mapping.defaults.option3Name,
    opt1NameColIndex,
    opt2NameColIndex,
    opt3NameColIndex,
  ]);

  const showOption3 = useMemo(() => {
    if (!result) return false;
    return Boolean(
      mapping.columns["Option3 Value"] ||
        mapping.columns["Option3 Name"] ||
        mapping.defaults.option3Name.trim() !== "" ||
        result.rowMeta.some((m) => m.option3Value !== "")
    );
  }, [
    result,
    mapping.columns,
    mapping.defaults.option3Name,
  ]);

  const hasOptionOverrides = Object.keys(optionOverrides).length > 0;
  const effectiveDuplicatesOnly =
    showDuplicatesOnly && (result?.duplicateIssues.length ?? 0) > 0;

  const filteredRowMeta = useMemo(() => {
    if (!result) return [];
    const q = searchQuery.trim().toLowerCase();
    return result.rowMeta.filter((meta) => {
      if (effectiveDuplicatesOnly && !meta.isDuplicateOption) {
        return false;
      }
      if (!q) return true;
      return (
        meta.handle.toLowerCase().includes(q) ||
        meta.title.toLowerCase().includes(q) ||
        meta.sku.toLowerCase().includes(q) ||
        meta.option1Value.toLowerCase().includes(q) ||
        meta.option2Value.toLowerCase().includes(q) ||
        meta.option3Value.toLowerCase().includes(q)
      );
    });
  }, [result, searchQuery, effectiveDuplicatesOnly]);

  const totalPages = Math.max(1, Math.ceil(filteredRowMeta.length / ROWS_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const pageStartIdx = (safePage - 1) * ROWS_PER_PAGE;
  const paginatedMeta = filteredRowMeta.slice(
    pageStartIdx,
    pageStartIdx + ROWS_PER_PAGE
  );

  const exportBaseName = sheet ? buildExportBaseName(sheet.fileName) : "skupatch-catalog";

  const handleDownloadSingleCsv = () => {
    if (
      !result ||
      result.variantRowCount === 0 ||
      result.duplicateIssues.length > 0
    ) {
      return;
    }
    const fileName = `${exportBaseName}-shopify-import.csv`;
    downloadCsvFile(result.csv, fileName);
    onNotify(
      `Downloaded ${fileName} (${result.variantRowCount.toLocaleString()} rows across ${result.productCount.toLocaleString()} products).`
    );
  };

  const handleDownloadChunk = (chunk: CatalogChunk) => {
    if (!result || result.duplicateIssues.length > 0) return;
    const fileName = `${exportBaseName}-day-${chunk.dayNumber}.csv`;
    downloadCsvFile(chunk.csv, fileName);
    onNotify(
      `Downloaded ${chunk.label} (${fileName} — ${chunk.rowCount.toLocaleString()} rows, ${chunk.productCount.toLocaleString()} products).`
    );
  };

  const handleDownloadAllChunks = () => {
    if (
      !result ||
      result.chunks.length === 0 ||
      result.duplicateIssues.length > 0
    ) {
      return;
    }
    result.chunks.forEach((chunk, idx) => {
      const fileName = `${exportBaseName}-day-${chunk.dayNumber}.csv`;
      if (idx === 0) {
        downloadCsvFile(chunk.csv, fileName);
      } else {
        window.setTimeout(() => {
          downloadCsvFile(chunk.csv, fileName);
        }, idx * 180);
      }
    });
    onNotify(
      `Started download of ${result.chunks.length} Handle-safe daily split CSVs (${result.variantRowCount.toLocaleString()} total variant rows).`
    );
  };

  const handleJumpToDuplicateHandle = (handle: string) => {
    setSearchQuery(handle);
    setShowDuplicatesOnly(false);
    setCurrentPage(1);
  };

  const limitUtilizationPct = result
    ? Math.min(
        100,
        Math.round((result.variantRowCount / SHOPIFY_DAILY_VARIANT_LIMIT) * 100)
      )
    : 0;

  return (
    <div className="w-full min-w-0 space-y-5">
      {/* 1. Upload Header & Dropzone */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 border border-emerald-200/80 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                <Layers className="h-3.5 w-3.5" />
                Mode 2
              </span>
              <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                Variant-Safe New Catalog Builder
              </h2>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed max-w-3xl">
              Convert flat supplier spreadsheets (
              <span className="font-data text-slate-800">.xlsx</span>,{" "}
              <span className="font-data text-slate-800">.xls</span>,{" "}
              <span className="font-data text-slate-800">.csv</span>) or
              WooCommerce exports into Shopify&apos;s strict parent-row +
              child-variant-row product import CSV — with automatic Handle
              grouping, duplicate option detection, and 1,000-variant daily
              splitting.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <button
              id="builder-load-sample-btn"
              type="button"
              onClick={handleLoadSample}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 transition-colors cursor-pointer"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              Load Sample Supplier Sheet
            </button>
          </div>
        </div>

        <div className="mt-5">
          <FileDropzone
            id="builder-upload"
            badge="Supplier / WooCommerce Sheet"
            label="Upload Flat Product or Wholesale Spreadsheet"
            sublabel="Drop a multi-variant vendor price sheet or WooCommerce CSV/Excel export. All parsing and grouping happens 100% locally in your browser."
            accept=".xlsx,.xls,.csv"
            acceptHint=".xlsx, .xls, .csv"
            sheet={sheet}
            onSheetLoaded={handleSheetLoaded}
            onClear={handleClearSheet}
          />
        </div>
      </section>

      {/* Empty State Guide before upload */}
      {!sheet || !result ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Built for Shopify&apos;s strict parent/child CSV rules
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Upload your supplier file above or load the 12-row wholesale
                apparel sample to inspect the live conversion pipeline.
              </p>
            </div>
            <button
              type="button"
              onClick={handleLoadSample}
              className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              Try 12-Row Apparel Sample
            </button>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
              <div className="flex items-center gap-2 text-slate-900">
                <Package className="h-4 w-4 text-emerald-600 shrink-0" />
                <h4 className="text-xs font-semibold uppercase tracking-wide">
                  1. Parent &amp; Child Grouping
                </h4>
              </div>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                Group flat rows by Style Code, Parent SKU, or Title. Product
                fields populate only on the first parent row while child
                variants cleanly inherit the Handle.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
              <div className="flex items-center gap-2 text-slate-900">
                <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
                <h4 className="text-xs font-semibold uppercase tracking-wide">
                  2. Inline Option Guard
                </h4>
              </div>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                Catches duplicate Option1/2/3 combinations within the same
                Handle before Shopify rejects your upload — edit colliding
                option cells directly in the preview grid.
              </p>
            </div>

            <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
              <div className="flex items-center gap-2 text-slate-900">
                <Split className="h-4 w-4 text-amber-600 shrink-0" />
                <h4 className="text-xs font-semibold uppercase tracking-wide">
                  3. 1,000-Variant Auto-Splitter
                </h4>
              </div>
              <p className="mt-2 text-xs text-slate-600 leading-relaxed">
                Catalogs over Shopify&apos;s non-Plus 1,000-variant daily CSV
                cap are automatically split into Day 1, Day 2… files without
                ever splitting a product Handle across two files.
              </p>
            </div>
          </div>
        </section>
      ) : (
        <>
          {/* 2. Smart Variant Grouping & Shopify Defaults Bar */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-5">
            <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between border-b border-slate-100 pb-5">
              <div className="w-full xl:max-w-lg space-y-1.5">
                <label
                  htmlFor="builder-group-by-select"
                  className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  <Layers className="h-3.5 w-3.5 text-emerald-600" />
                  Group Variants By
                </label>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <select
                    id="builder-group-by-select"
                    value={mapping.groupByColumn}
                    onChange={(e) => handleGroupByChange(e.target.value)}
                    className="w-full sm:w-72 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 shadow-2xs focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  >
                    <option value="">— Auto (Title / Individual Rows) —</option>
                    {sheet.headers.map((header, idx) => (
                      <option key={`${header}-${idx}`} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                  <div className="inline-flex flex-wrap items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-xs text-emerald-900">
                    <span className="font-data font-semibold">
                      {result.productCount.toLocaleString()}
                    </span>
                    <span>
                      {result.productCount === 1
                        ? "Product (Handle)"
                        : "Products (Handles)"}
                    </span>
                    <span className="text-emerald-400">•</span>
                    <span className="font-data font-semibold">
                      {result.variantRowCount.toLocaleString()}
                    </span>
                    <span>
                      {result.variantRowCount === 1
                        ? "Variant Row"
                        : "Variant Rows"}
                    </span>
                  </div>
                </div>
                <p className="text-xs text-slate-500">
                  Rows sharing the same value (e.g.{" "}
                  <span className="font-data text-slate-700">Style Code</span>,{" "}
                  <span className="font-data text-slate-700">Parent SKU</span>,
                  or <span className="font-data text-slate-700">Title</span>)
                  merge under one Shopify Handle.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetAutoDetect}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
                >
                  <Wand2 className="h-3.5 w-3.5 text-emerald-600" />
                  Auto-Detect Columns
                </button>
              </div>
            </div>

            {/* Shopify Defaults Grid */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Shopify Fallback Defaults
                </h3>
                <span className="text-xs text-slate-500">
                  Applied whenever a source column is unmapped or blank
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="space-y-1">
                  <label
                    htmlFor="builder-default-option1-name"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Option1 Name
                  </label>
                  <input
                    id="builder-default-option1-name"
                    type="text"
                    value={mapping.defaults.option1Name}
                    onChange={(e) =>
                      handleDefaultChange("option1Name", e.target.value)
                    }
                    placeholder="e.g. Color"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="builder-default-option2-name"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Option2 Name
                  </label>
                  <input
                    id="builder-default-option2-name"
                    type="text"
                    value={mapping.defaults.option2Name}
                    onChange={(e) =>
                      handleDefaultChange("option2Name", e.target.value)
                    }
                    placeholder="e.g. Size"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="builder-default-option3-name"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Option3 Name
                  </label>
                  <input
                    id="builder-default-option3-name"
                    type="text"
                    value={mapping.defaults.option3Name}
                    onChange={(e) =>
                      handleDefaultChange("option3Name", e.target.value)
                    }
                    placeholder="Optional"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="builder-default-status"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Status
                  </label>
                  <select
                    id="builder-default-status"
                    value={mapping.defaults.status}
                    onChange={(e) =>
                      handleDefaultChange(
                        "status",
                        e.target.value as CatalogBuilderDefaults["status"]
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  >
                    <option value="active">active</option>
                    <option value="draft">draft</option>
                    <option value="archived">archived</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="builder-default-policy"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Inventory Policy
                  </label>
                  <select
                    id="builder-default-policy"
                    value={mapping.defaults.inventoryPolicy}
                    onChange={(e) =>
                      handleDefaultChange(
                        "inventoryPolicy",
                        e.target.value as CatalogBuilderDefaults["inventoryPolicy"]
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  >
                    <option value="deny">deny (Stop at 0)</option>
                    <option value="continue">continue (Oversell)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="builder-default-tracker"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Inventory Tracker
                  </label>
                  <select
                    id="builder-default-tracker"
                    value={mapping.defaults.inventoryTracker}
                    onChange={(e) =>
                      handleDefaultChange("inventoryTracker", e.target.value)
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  >
                    <option value="shopify">shopify</option>
                    <option value="">Blank (Untracked)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="builder-default-published"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Published
                  </label>
                  <select
                    id="builder-default-published"
                    value={mapping.defaults.published}
                    onChange={(e) =>
                      handleDefaultChange("published", e.target.value)
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  >
                    <option value="TRUE">TRUE</option>
                    <option value="FALSE">FALSE</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor="builder-default-vendor"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Default Vendor
                  </label>
                  <input
                    id="builder-default-vendor"
                    type="text"
                    value={mapping.defaults.vendor ?? ""}
                    onChange={(e) =>
                      handleDefaultChange("vendor", e.target.value)
                    }
                    placeholder="Blank (optional)"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* 3. Official Shopify Column Mapper (All 29 SHOPIFY_BUILDER_HEADERS) */}
          <section className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 bg-slate-50/70 border-b border-slate-200/80">
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white border border-slate-200 text-slate-700">
                  <SlidersHorizontal className="h-4 w-4 text-emerald-600" />
                </div>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      Official Shopify Column Mapper
                    </h3>
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 font-data">
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-600" />
                      {mappedFieldCount} / {SHOPIFY_BUILDER_HEADERS.length} mapped
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Maps your spreadsheet columns to all{" "}
                    {SHOPIFY_BUILDER_HEADERS.length} official Shopify product CSV
                    headers. Unmapped fields use smart defaults or stay blank.
                  </p>
                </div>
              </div>

              <button
                id="builder-mapper-toggle"
                type="button"
                onClick={() => setIsMapperOpen((prev) => !prev)}
                aria-expanded={isMapperOpen}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer"
              >
                {isMapperOpen ? (
                  <>
                    Hide Mapper
                    <ChevronUp className="h-4 w-4" />
                  </>
                ) : (
                  <>
                    Show All 29 Columns
                    <ChevronDown className="h-4 w-4" />
                  </>
                )}
              </button>
            </div>

            {isMapperOpen ? (
              <div className="p-5 space-y-6">
                {MAPPER_SECTIONS.map((section) => {
                  const sectionMappedCount = section.fields.filter((f) =>
                    Boolean(mapping.columns[f])
                  ).length;
                  return (
                    <div key={section.id} className="space-y-3">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-800">
                            {section.title}
                          </h4>
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 font-data">
                            {sectionMappedCount}/{section.fields.length}
                          </span>
                        </div>
                        <p className="text-xs text-slate-500">
                          {section.description}
                        </p>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                        {section.fields.map((shopifyHeader) => {
                          const selectedSource =
                            mapping.columns[shopifyHeader] ?? "";
                          const isMapped = selectedSource !== "";
                          const isParentOnly =
                            SHOPIFY_PARENT_ONLY_HEADERS.has(shopifyHeader);
                          const selectId = `builder-map-${shopifyHeader
                            .toLowerCase()
                            .replace(/[^a-z0-9]+/g, "-")}`;

                          return (
                            <div
                              key={shopifyHeader}
                              className={`rounded-xl border p-2.5 transition-colors ${
                                isMapped
                                  ? "border-emerald-200/90 bg-emerald-50/30"
                                  : "border-slate-200 bg-white"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 mb-1.5">
                                <label
                                  htmlFor={selectId}
                                  className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 leading-snug"
                                >
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${
                                      isMapped
                                        ? "bg-emerald-500"
                                        : "bg-slate-300"
                                    }`}
                                    aria-hidden="true"
                                  />
                                  <span>{shopifyHeader}</span>
                                </label>
                                {isMapped ? (
                                  <span className="shrink-0 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-800">
                                    Mapped
                                  </span>
                                ) : isParentOnly ? (
                                  <span className="shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-500">
                                    Parent
                                  </span>
                                ) : null}
                              </div>

                              <select
                                id={selectId}
                                value={selectedSource}
                                onChange={(e) =>
                                  handleColumnMappingChange(
                                    shopifyHeader,
                                    e.target.value
                                  )
                                }
                                className={`w-full rounded-lg border px-2 py-1.5 text-xs focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20 ${
                                  isMapped
                                    ? "border-emerald-300/80 bg-white font-medium text-slate-900"
                                    : "border-slate-200 bg-slate-50/70 text-slate-600"
                                }`}
                              >
                                <option value="">— Auto / Default —</option>
                                {sheet.headers.map((col, idx) => (
                                  <option key={`${col}-${idx}`} value={col}>
                                    {col}
                                  </option>
                                ))}
                              </select>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </section>

          {/* 4. 1,000-Variant Auto-Splitter Banner & Export Bar */}
          {result.exceedsDailyLimit ? (
            <section
              role="status"
              className="rounded-2xl border border-amber-300 bg-amber-50/90 p-5 shadow-xs space-y-4"
            >
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-100 border border-amber-300 text-amber-800">
                    <Split className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-amber-950">
                        Shopify 1,000-Variant Daily Limit Reached — Auto-Split
                        into {result.chunks.length} Handle-Safe Files
                      </h3>
                      <span className="inline-flex items-center rounded-full bg-amber-200/80 px-2.5 py-0.5 text-xs font-semibold text-amber-950 font-data">
                        {result.variantRowCount.toLocaleString()} /{" "}
                        {SHOPIFY_DAILY_VARIANT_LIMIT.toLocaleString()} daily cap
                      </span>
                    </div>
                    <p className="text-xs text-amber-900 leading-relaxed max-w-3xl">
                      Non-Plus Shopify stores enforce a 1,000-variant CSV import
                      limit per 24 hours. SkuPatch automatically partitioned
                      your catalog into{" "}
                      <strong className="font-semibold">
                        {result.chunks.length} Handle-safe daily files
                      </strong>{" "}
                      — never splitting a single product across two files so
                      parent and child rows stay intact.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {result.duplicateIssues.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-800">
                      <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                      Fix {result.duplicateIssues.length} duplicate{" "}
                      {result.duplicateIssues.length === 1 ? "option" : "options"}{" "}
                      below first
                    </span>
                  ) : null}
                  <button
                    id="builder-download-chunks-btn"
                    type="button"
                    disabled={result.duplicateIssues.length > 0}
                    title={
                      result.duplicateIssues.length > 0
                        ? "Resolve all duplicate option combinations below before downloading"
                        : undefined
                    }
                    onClick={handleDownloadAllChunks}
                    className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-amber-700 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-600 focus-visible:ring-offset-2 transition-colors cursor-pointer"
                  >
                    <Download className="h-4 w-4 shrink-0" />
                    Download Split Chunks (Day 1, Day 2...)
                  </button>
                  <button
                    type="button"
                    disabled={result.duplicateIssues.length > 0}
                    onClick={handleDownloadSingleCsv}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 py-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-100/60 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    title={
                      result.duplicateIssues.length > 0
                        ? "Resolve all duplicate option combinations below before downloading"
                        : "For Shopify Plus stores without the 1,000-variant daily CSV cap"
                    }
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    Unsplit CSV (Plus)
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-amber-200/80">
                <span className="text-xs font-semibold text-amber-900 mr-1">
                  Individual Daily Files:
                </span>
                {result.chunks.map((chunk) => (
                  <button
                    key={chunk.dayNumber}
                    type="button"
                    disabled={result.duplicateIssues.length > 0}
                    title={
                      result.duplicateIssues.length > 0
                        ? "Resolve all duplicate option combinations below before downloading"
                        : undefined
                    }
                    onClick={() => handleDownloadChunk(chunk)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100 hover:border-amber-400 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5 text-amber-700 shrink-0" />
                    <span className="font-semibold">{chunk.label}</span>
                    <span className="font-data text-amber-800">
                      ({chunk.rowCount.toLocaleString()} rows,{" "}
                      {chunk.productCount.toLocaleString()}{" "}
                      {chunk.productCount === 1 ? "product" : "products"})
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ) : (
            <section className="rounded-2xl border border-emerald-200 bg-emerald-50/75 p-5 shadow-xs">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-100 border border-emerald-200 text-emerald-700">
                    <CheckCircle2 className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-semibold text-emerald-950">
                        <span className="font-data">
                          {result.variantRowCount.toLocaleString()} /{" "}
                          {SHOPIFY_DAILY_VARIANT_LIMIT.toLocaleString()}
                        </span>{" "}
                        daily variant limit &bull;{" "}
                        <span className="font-data">
                          {result.productCount.toLocaleString()}
                        </span>{" "}
                        {result.productCount === 1 ? "product" : "products"}{" "}
                        ready for single-file Shopify import
                      </p>
                    </div>
                    <div className="flex items-center gap-3 max-w-md">
                      <div className="h-1.5 flex-1 rounded-full bg-emerald-200/80 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-emerald-600 transition-all"
                          style={{ width: `${Math.max(limitUtilizationPct, result.variantRowCount > 0 ? 2 : 0)}%` }}
                        />
                      </div>
                      <span className="text-xs font-data font-medium text-emerald-800">
                        {limitUtilizationPct}% of 24h cap
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  {result.duplicateIssues.length > 0 ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-medium text-rose-800">
                      <AlertTriangle className="h-3.5 w-3.5 text-rose-600 shrink-0" />
                      Fix {result.duplicateIssues.length} duplicate{" "}
                      {result.duplicateIssues.length === 1 ? "option" : "options"}{" "}
                      below first
                    </span>
                  ) : null}
                  <button
                    id="builder-download-csv-btn"
                    type="button"
                    disabled={
                      result.variantRowCount === 0 ||
                      result.duplicateIssues.length > 0
                    }
                    title={
                      result.duplicateIssues.length > 0
                        ? "Resolve all duplicate option combinations below before downloading"
                        : undefined
                    }
                    onClick={handleDownloadSingleCsv}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 transition-colors cursor-pointer"
                  >
                    <Download className="h-4 w-4 shrink-0" />
                    Download Shopify Import CSV
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* 5a. Duplicate Option Combination Alert Banner */}
          {result.duplicateIssues.length > 0 ? (
            <section
              role="alert"
              className="rounded-2xl border border-rose-200 bg-rose-50/90 p-5 shadow-xs space-y-3"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-100 border border-rose-200 text-rose-700">
                    <AlertTriangle className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 space-y-1">
                    <h3 className="text-sm font-semibold text-rose-950">
                      {result.duplicateIssues.length} Duplicate Option{" "}
                      {result.duplicateIssues.length === 1
                        ? "Combination"
                        : "Combinations"}{" "}
                      Detected
                    </h3>
                    <p className="text-xs text-rose-900 leading-relaxed">
                      Shopify rejects product imports when two variants under
                      the same Handle have identical Option1 / Option2 / Option3
                      values. Edit any highlighted Option1, Option2, or Option3
                      cell inline below to resolve immediately.
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowDuplicatesOnly((prev) => !prev);
                      setCurrentPage(1);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      effectiveDuplicatesOnly
                        ? "border-rose-600 bg-rose-600 text-white"
                        : "border-rose-300 bg-white text-rose-800 hover:bg-rose-100"
                    }`}
                  >
                    <Filter className="h-3.5 w-3.5" />
                    {effectiveDuplicatesOnly
                      ? "Showing Collisions Only"
                      : "Filter Collisions"}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 pt-1">
                {result.duplicateIssues.map((issue) => (
                  <button
                    key={`${issue.handle}::${issue.optionCombo}`}
                    type="button"
                    onClick={() => handleJumpToDuplicateHandle(issue.handle)}
                    className="inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs text-rose-900 hover:border-rose-400 hover:bg-rose-50 transition-colors cursor-pointer text-left"
                  >
                    <span className="font-data font-semibold text-rose-950">
                      {issue.handle}
                    </span>
                    <span className="text-rose-300">•</span>
                    <span className="font-semibold text-rose-700">
                      {issue.optionCombo}
                    </span>
                    <span className="text-rose-700 font-data">
                      duplicated on {formatRowNumberList(issue.rowIndices)}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ) : null}

          {/* 5b. Summary Stat Strip */}
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-2xs">
              <p className="text-xs font-medium text-slate-500">
                Products (Handles)
              </p>
              <p className="mt-1 text-2xl font-bold tracking-tight text-slate-900 font-data">
                {result.productCount.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Unique parent product groups
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-2xs">
              <p className="text-xs font-medium text-slate-500">
                Total Variant Rows
              </p>
              <p className="mt-1 text-2xl font-bold tracking-tight text-slate-900 font-data">
                {result.variantRowCount.toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                Parent + child Shopify CSV rows
              </p>
            </div>

            <div
              className={`rounded-xl border px-4 py-3.5 shadow-2xs ${
                result.duplicateIssues.length > 0
                  ? "border-rose-200 bg-rose-50/70"
                  : "border-emerald-200 bg-emerald-50/50"
              }`}
            >
              <p
                className={`text-xs font-medium ${
                  result.duplicateIssues.length > 0
                    ? "text-rose-800"
                    : "text-emerald-800"
                }`}
              >
                Duplicate Option Combos
              </p>
              <p
                className={`mt-1 text-2xl font-bold tracking-tight font-data ${
                  result.duplicateIssues.length > 0
                    ? "text-rose-700"
                    : "text-emerald-700"
                }`}
              >
                {result.duplicateIssues.length.toLocaleString()}
              </p>
              <p
                className={`mt-0.5 text-[11px] ${
                  result.duplicateIssues.length > 0
                    ? "text-rose-700"
                    : "text-emerald-700"
                }`}
              >
                {result.duplicateIssues.length > 0
                  ? "Edit option cells below to clear"
                  : "All variant combinations unique"}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white px-4 py-3.5 shadow-2xs">
              <p className="text-xs font-medium text-slate-500">Export Files</p>
              <p className="mt-1 text-2xl font-bold tracking-tight text-slate-900 font-data">
                {(result.exceedsDailyLimit
                  ? result.chunks.length
                  : result.variantRowCount > 0
                    ? 1
                    : 0
                ).toLocaleString()}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {result.exceedsDailyLimit
                  ? "Handle-safe daily split CSVs"
                  : "Single Shopify import CSV"}
              </p>
            </div>
          </section>

          {/* 5c. Live Parent / Child Preview Table */}
          <section className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-slate-200/80 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Live Shopify Parent + Child Preview
                  </h3>
                  <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 font-data">
                    {filteredRowMeta.length.toLocaleString()} of{" "}
                    {result.variantRowCount.toLocaleString()} rows
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  Parent rows carry product metadata (Title, Vendor, Option
                  Names). Child rows leave parent-only cells blank and inherit
                  the Handle. Option values are editable inline.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    id="builder-preview-search"
                    type="text"
                    value={searchQuery}
                    onChange={(e) => {
                      setSearchQuery(e.target.value);
                      setCurrentPage(1);
                    }}
                    placeholder="Filter handle, title, SKU..."
                    className="w-52 rounded-lg border border-slate-200 bg-slate-50/70 pl-8 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20"
                  />
                </div>

                {result.duplicateIssues.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      setShowDuplicatesOnly((prev) => !prev);
                      setCurrentPage(1);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                      effectiveDuplicatesOnly
                        ? "border-rose-600 bg-rose-600 text-white"
                        : "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                    }`}
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    Duplicates Only
                  </button>
                ) : null}

                {hasOptionOverrides ? (
                  <button
                    type="button"
                    onClick={handleResetOptionOverrides}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Reset Edits
                  </button>
                ) : null}
              </div>
            </div>

            {filteredRowMeta.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <p className="text-sm font-medium text-slate-700">
                  {result.variantRowCount === 0
                    ? "No product rows found in the uploaded spreadsheet."
                    : "No preview rows match your current filter."}
                </p>
                {searchQuery || effectiveDuplicatesOnly ? (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setShowDuplicatesOnly(false);
                      setCurrentPage(1);
                    }}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    Clear Filters
                  </button>
                ) : null}
              </div>
            ) : (
              <div className="w-full overflow-x-auto data-scroll">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                      <th className="whitespace-nowrap px-2.5 py-3 text-right">
                        Row #
                      </th>
                      <th className="whitespace-nowrap px-2.5 py-3">
                        Row Type
                      </th>
                      <th className="whitespace-nowrap px-2.5 py-3">Handle</th>
                      <th className="whitespace-nowrap px-2.5 py-3">Title</th>
                      <th className="whitespace-nowrap px-2.5 py-3">
                        <span className="inline-flex items-center gap-1.5">
                          <span>Option1</span>
                          {displayOptionNames.opt1 ? (
                            <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium normal-case text-slate-700">
                              {displayOptionNames.opt1}
                            </span>
                          ) : null}
                        </span>
                      </th>
                      <th className="whitespace-nowrap px-2.5 py-3">
                        <span className="inline-flex items-center gap-1.5">
                          <span>Option2</span>
                          {displayOptionNames.opt2 ? (
                            <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium normal-case text-slate-700">
                              {displayOptionNames.opt2}
                            </span>
                          ) : null}
                        </span>
                      </th>
                      {showOption3 ? (
                        <th className="whitespace-nowrap px-2.5 py-3">
                          <span className="inline-flex items-center gap-1.5">
                            <span>Option3</span>
                            {displayOptionNames.opt3 ? (
                              <span className="rounded bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-medium normal-case text-slate-700">
                                {displayOptionNames.opt3}
                              </span>
                            ) : null}
                          </span>
                        </th>
                      ) : null}
                      <th className="whitespace-nowrap px-2.5 py-3">
                        Variant SKU
                      </th>
                      <th className="whitespace-nowrap px-2.5 py-3 text-right">
                        Variant Price
                      </th>
                      <th className="whitespace-nowrap px-2.5 py-3 text-right">
                        Cost
                      </th>
                      <th className="whitespace-nowrap px-2.5 py-3 text-right">
                        Qty
                      </th>
                      <th className="whitespace-nowrap px-2.5 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {paginatedMeta.map((meta, rowIdxOnPage) => {
                      const rowOverride = optionOverrides[meta.outputRowIndex];
                      const opt1InputValue =
                        rowOverride?.option1Value ?? meta.option1Value;
                      const opt2InputValue =
                        rowOverride?.option2Value ?? meta.option2Value;
                      const opt3InputValue =
                        rowOverride?.option3Value ?? meta.option3Value;
                      const costValue =
                        costColIndex >= 0
                          ? (result.rows[meta.outputRowIndex]?.[costColIndex] ??
                            "")
                          : "";

                      const isGroupBoundary =
                        meta.isParentRow && rowIdxOnPage > 0;

                      const rowBgClass = meta.isDuplicateOption
                        ? "bg-rose-50/70 hover:bg-rose-50"
                        : meta.isParentRow
                          ? "bg-white hover:bg-slate-50/70"
                          : "bg-slate-50/35 hover:bg-slate-50/80";

                      const inputClass = meta.isDuplicateOption
                        ? "w-24 rounded-md border border-rose-400 bg-white px-2 py-1 text-xs font-medium text-rose-950 focus:border-rose-600 focus:outline-none focus:ring-2 focus:ring-rose-500/20"
                        : "w-24 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-800 hover:border-slate-300 focus:border-emerald-600 focus:outline-none focus:ring-2 focus:ring-emerald-600/20";

                      return (
                        <tr
                          key={meta.outputRowIndex}
                          className={`border-b border-slate-100 transition-colors ${
                            isGroupBoundary ? "border-t-2 border-t-slate-200" : ""
                          } ${rowBgClass}`}
                        >
                          <td className="whitespace-nowrap px-2.5 py-2.5 text-right font-data text-slate-500">
                            {meta.outputRowIndex + 1}
                          </td>

                          <td className="whitespace-nowrap px-2.5 py-2.5">
                            {meta.isParentRow ? (
                              <span className="inline-flex items-center rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                                Parent
                              </span>
                            ) : (
                              <span className="inline-flex items-center rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600">
                                Child Variant
                              </span>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-2.5 py-2.5 font-data text-slate-800">
                            {meta.handle}
                          </td>

                          <td className="min-w-[160px] px-2.5 py-2.5">
                            {meta.isParentRow ? (
                              <span className="font-medium text-slate-900">
                                {meta.title}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 whitespace-nowrap text-slate-400 italic">
                                ↳ inherited
                              </span>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-2.5 py-2">
                            <input
                              type="text"
                              aria-label={`Row ${meta.outputRowIndex + 1} Option1 value`}
                              value={opt1InputValue}
                              onChange={(e) =>
                                handleOptionOverrideChange(
                                  meta.outputRowIndex,
                                  "option1Value",
                                  e.target.value
                                )
                              }
                              placeholder="—"
                              className={inputClass}
                            />
                          </td>

                          <td className="whitespace-nowrap px-2.5 py-2">
                            <input
                              type="text"
                              aria-label={`Row ${meta.outputRowIndex + 1} Option2 value`}
                              value={opt2InputValue}
                              onChange={(e) =>
                                handleOptionOverrideChange(
                                  meta.outputRowIndex,
                                  "option2Value",
                                  e.target.value
                                )
                              }
                              placeholder="—"
                              className={inputClass}
                            />
                          </td>

                          {showOption3 ? (
                            <td className="whitespace-nowrap px-2.5 py-2">
                              <input
                                type="text"
                                aria-label={`Row ${meta.outputRowIndex + 1} Option3 value`}
                                value={opt3InputValue}
                                onChange={(e) =>
                                  handleOptionOverrideChange(
                                    meta.outputRowIndex,
                                    "option3Value",
                                    e.target.value
                                  )
                                }
                                placeholder="—"
                                className={inputClass}
                              />
                            </td>
                          ) : null}

                          <td className="whitespace-nowrap px-2.5 py-2.5 font-data text-slate-800">
                            {meta.sku || (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-2.5 py-2.5 text-right font-data text-slate-900">
                            {meta.price || (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-2.5 py-2.5 text-right font-data text-slate-600">
                            {costValue || (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-2.5 py-2.5 text-right font-data text-slate-900">
                            {meta.qty || (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>

                          <td className="whitespace-nowrap px-2.5 py-2.5">
                            {meta.isDuplicateOption ? (
                              <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-100 px-2 py-0.5 text-[11px] font-semibold text-rose-800">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                Duplicate Option
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                <CheckCircle2 className="h-3 w-3 shrink-0" />
                                Clean
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Footer (only shown when > ROWS_PER_PAGE) */}
            {totalPages > 1 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-5 py-3 text-xs text-slate-600">
                <span className="font-data">
                  Showing rows {(pageStartIdx + 1).toLocaleString()}–
                  {Math.min(
                    pageStartIdx + ROWS_PER_PAGE,
                    filteredRowMeta.length
                  ).toLocaleString()}{" "}
                  of {filteredRowMeta.length.toLocaleString()}
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Previous
                  </button>
                  <span className="font-data font-medium text-slate-800">
                    Page {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() =>
                      setCurrentPage((p) => Math.min(totalPages, p + 1))
                    }
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        </>
      )}
    </div>
  );
}
