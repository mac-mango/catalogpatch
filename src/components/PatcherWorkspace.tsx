"use client";

import React, {
  useCallback,
  useImperativeHandle,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bookmark,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FileText,
  ImageOff,
  Link2,
  MapPin,
  PackageCheck,
  PackagePlus,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wand2,
  X,
} from "lucide-react";
import { FileDropzone } from "@/components/FileDropzone";
import {
  DEFAULT_PRICING_RULES,
  ManualOverride,
  NewSupplierSkuRow,
  PatchDiffRow,
  PatcherMapping,
  PricingRules,
  SupplierPreset,
  autoDetectPatcherMapping,
  buildSafePatchedSheet,
  computePatchedPrice,
  exportChangeLogCsv,
  exportInventoryOnlyCsv,
  exportNewSupplierSkusCsv,
  exportSafePatchCsv,
  isImageColumnHeader,
  loadSupplierPresets,
  runPatchDiff,
  saveSupplierPresets,
  verifySafetyInvariants,
} from "@/lib/patcher";
import { getSampleMode1Sheets } from "@/lib/sampleData";
import {
  ParsedSheet,
  downloadCsvFile,
  formatPrice,
} from "@/lib/shopifySchema";

export interface PatcherWorkspaceHandle {
  loadSample: () => void;
}

export interface PatcherWorkspaceProps {
  ref?: React.Ref<PatcherWorkspaceHandle>;
  onNotify: (message: string) => void;
  onOpenNewSkusInBuilder?: (sheet: ParsedSheet) => void;
}

type DiffFilter =
  | "changes"
  | "price_up"
  | "price_down"
  | "out_of_stock"
  | "new_skus"
  | "unmatched"
  | "all";

interface EditingCell {
  rowIndex: number;
  field: "price" | "qty";
  draft: string;
  previousOverride: string | undefined;
}

const EMPTY_MAPPING: PatcherMapping = {
  storeMatchCol: "",
  supplierMatchCol: "",
  normalizeMatchKey: true,
  supplierPriceCol: "",
  supplierCompareAtCol: "",
  supplierQtyCol: "",
  supplierCostCol: "",
};

const PRESETS_STORAGE_KEY = "catalogpatch_supplier_presets_v1";
const EMPTY_PRESETS: SupplierPreset[] = [];
const PAGE_SIZE = 100;

let cachedPresetsRaw: string | null | undefined = undefined;
let cachedPresetsSnapshot: SupplierPreset[] = EMPTY_PRESETS;
const presetListeners = new Set<() => void>();

function emitPresetsChange(): void {
  cachedPresetsRaw = undefined;
  presetListeners.forEach((listener) => listener());
}

function subscribePresets(listener: () => void): () => void {
  presetListeners.add(listener);
  if (typeof window === "undefined") {
    return () => {
      presetListeners.delete(listener);
    };
  }
  const handleStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === PRESETS_STORAGE_KEY) {
      cachedPresetsRaw = undefined;
      listener();
    }
  };
  window.addEventListener("storage", handleStorage);
  return () => {
    presetListeners.delete(listener);
    window.removeEventListener("storage", handleStorage);
  };
}

function getPresetsSnapshot(): SupplierPreset[] {
  if (typeof window === "undefined") return EMPTY_PRESETS;
  try {
    const raw = window.localStorage.getItem(PRESETS_STORAGE_KEY);
    if (raw === cachedPresetsRaw) {
      return cachedPresetsSnapshot;
    }
    cachedPresetsRaw = raw;
    const loaded = loadSupplierPresets();
    cachedPresetsSnapshot = loaded.length > 0 ? loaded : EMPTY_PRESETS;
    return cachedPresetsSnapshot;
  } catch {
    return EMPTY_PRESETS;
  }
}

function getPresetsServerSnapshot(): SupplierPreset[] {
  return EMPTY_PRESETS;
}

function buildCsvExportName(prefix: string): string {
  return `skupatch-${prefix}.csv`;
}

function resolveHeaderForPreset(
  headers: string[],
  desired: string,
  fallback: string
): string {
  if (!desired) return "";
  if (headers.includes(desired)) return desired;
  const lower = desired.trim().toLowerCase();
  const ci = headers.find((h) => h.trim().toLowerCase() === lower);
  if (ci) return ci;
  return fallback;
}

function formatCleaningPill(note: string): string {
  const lower = note.toLowerCase();
  if (lower.includes("decimal comma")) {
    const field = note.split(" ")[0] ?? "Value";
    return `Cleaned EU comma (${field})`;
  }
  if (lower.includes("smart quotes")) {
    if (lower.includes("supplier name") || lower.includes("title")) {
      return "Cleaned smart quotes (Name)";
    }
    if (lower.includes("sku")) {
      return "Cleaned smart quotes (SKU)";
    }
    const field = note.split(" ")[0] ?? "Value";
    return `Cleaned smart quotes (${field})`;
  }
  if (lower.includes("currency")) {
    const field = note.split(" ")[0] ?? "Value";
    return `Cleaned currency (${field})`;
  }
  return note;
}

function formatPricingSummary(rules: PricingRules): string {
  const parts: string[] = [];
  if (rules.mode === "direct") {
    parts.push("Direct supplier price");
  } else if (rules.markupType === "margin") {
    parts.push(`Margin ${rules.marginPercent}%`);
  } else {
    parts.push(`Markup ${rules.multiplier}x`);
  }

  switch (rules.rounding) {
    case "99":
      parts.push("Round to .99");
      break;
    case "95":
      parts.push("Round to .95");
      break;
    case "whole":
      parts.push("Round to whole dollar");
      break;
    case "none":
    default:
      parts.push("No rounding");
      break;
  }

  if (rules.autoCompareAt) {
    parts.push(`Auto Compare-at +${rules.autoCompareAtPercent}%`);
  }

  return parts.join(" • ");
}

function renderStatusBadge(row: PatchDiffRow) {
  let label = "Unchanged";
  let classes = "border-slate-200 bg-slate-100 text-slate-700";

  switch (row.status) {
    case "out_of_stock":
      label = "Out of Stock";
      classes = "border-rose-200 bg-rose-50 text-rose-800";
      break;
    case "price_and_stock":
      label = "Price & Stock";
      classes = "border-sky-200 bg-sky-50 text-sky-800";
      break;
    case "price_up":
      label = "Price Up";
      classes = "border-amber-200 bg-amber-50 text-amber-800";
      break;
    case "price_down":
      label = "Price Down";
      classes = "border-emerald-200 bg-emerald-50 text-emerald-800";
      break;
    case "stock_changed":
      label = "Stock Changed";
      classes = "border-blue-200 bg-blue-50 text-blue-800";
      break;
    case "unmatched":
      label = "Unmatched";
      classes = "border-amber-200/80 bg-amber-50/70 text-amber-900";
      break;
    case "unchanged":
    default:
      label = "Unchanged";
      classes = "border-slate-200 bg-slate-100 text-slate-600";
      break;
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${classes}`}
      >
        {label}
      </span>
      {row.hasManualOverride ? (
        <span className="inline-flex items-center rounded-md border border-violet-200 bg-violet-50 px-1.5 py-0.5 text-[11px] font-semibold text-violet-800 whitespace-nowrap">
          Manual
        </span>
      ) : null}
    </div>
  );
}

export function PatcherWorkspace({
  ref,
  onNotify,
  onOpenNewSkusInBuilder,
}: PatcherWorkspaceProps) {
  const [storeSheet, setStoreSheet] = useState<ParsedSheet | null>(null);
  const [supplierSheet, setSupplierSheet] = useState<ParsedSheet | null>(null);
  const [mapping, setMapping] = useState<PatcherMapping>(EMPTY_MAPPING);
  const [rules, setRules] = useState<PricingRules>(DEFAULT_PRICING_RULES);
  const [overrides, setOverrides] = useState<Record<number, ManualOverride>>({});
  const [editingCell, setEditingCell] = useState<EditingCell | null>(null);

  const [isPricingOpen, setIsPricingOpen] = useState(false);
  const [showSafetyDetails, setShowSafetyDetails] = useState(false);
  const [stripImageColumns, setStripImageColumns] = useState(true);
  const [inventoryLocation, setInventoryLocation] = useState("Shop location");

  const [multiplierInput, setMultiplierInput] = useState(
    String(DEFAULT_PRICING_RULES.multiplier)
  );
  const [marginInput, setMarginInput] = useState(
    String(DEFAULT_PRICING_RULES.marginPercent)
  );
  const [compareAtPctInput, setCompareAtPctInput] = useState(
    String(DEFAULT_PRICING_RULES.autoCompareAtPercent)
  );

  const presets = useSyncExternalStore(
    subscribePresets,
    getPresetsSnapshot,
    getPresetsServerSnapshot
  );
  const [selectedPresetId, setSelectedPresetId] = useState("");
  const [presetNameInput, setPresetNameInput] = useState("");

  const [activeFilter, setActiveFilter] = useState<DiffFilter>("changes");
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(0);

  const syncRuleInputs = useCallback((nextRules: PricingRules) => {
    setMultiplierInput(String(nextRules.multiplier));
    setMarginInput(String(nextRules.marginPercent));
    setCompareAtPctInput(String(nextRules.autoCompareAtPercent));
  }, []);

  const handleLoadSample = useCallback(() => {
    const { storeSheet: sampleStore, supplierSheet: sampleSupplier } =
      getSampleMode1Sheets();
    const detected = autoDetectPatcherMapping(sampleStore, sampleSupplier);
    setStoreSheet(sampleStore);
    setSupplierSheet(sampleSupplier);
    setMapping(detected);
    setRules(DEFAULT_PRICING_RULES);
    syncRuleInputs(DEFAULT_PRICING_RULES);
    setOverrides({});
    setEditingCell(null);
    setSelectedPresetId("");
    setActiveFilter("changes");
    setSearchQuery("");
    setCurrentPage(0);
    onNotify(
      "Loaded Northwind Outdoor Gear sample store (18 rows) + Q1 Supplier Update"
    );
  }, [onNotify, syncRuleInputs]);

  useImperativeHandle(
    ref,
    () => ({
      loadSample: handleLoadSample,
    }),
    [handleLoadSample]
  );

  const handleStoreSheetLoaded = (sheet: ParsedSheet) => {
    setStoreSheet(sheet);
    setOverrides({});
    setEditingCell(null);
    setSelectedPresetId("");
    setCurrentPage(0);
    if (supplierSheet) {
      setMapping(autoDetectPatcherMapping(sheet, supplierSheet));
    }
    onNotify(
      `Loaded store export "${sheet.fileName}" (${sheet.rows.length.toLocaleString()} rows)`
    );
  };

  const handleSupplierSheetLoaded = (sheet: ParsedSheet) => {
    setSupplierSheet(sheet);
    setOverrides({});
    setEditingCell(null);
    setSelectedPresetId("");
    setCurrentPage(0);
    if (storeSheet) {
      setMapping(autoDetectPatcherMapping(storeSheet, sheet));
    }
    onNotify(
      `Loaded supplier sheet "${sheet.fileName}" (${sheet.rows.length.toLocaleString()} rows)`
    );
  };

  const handleClearStore = () => {
    setStoreSheet(null);
    setOverrides({});
    setEditingCell(null);
    setSelectedPresetId("");
    setCurrentPage(0);
  };

  const handleClearSupplier = () => {
    setSupplierSheet(null);
    setOverrides({});
    setEditingCell(null);
    setSelectedPresetId("");
    setCurrentPage(0);
  };

  const handleAutoDetectMapping = () => {
    if (!storeSheet || !supplierSheet) return;
    setMapping(autoDetectPatcherMapping(storeSheet, supplierSheet));
    setSelectedPresetId("");
    onNotify("Auto-detected column mappings from headers");
  };

  const handleSelectPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    if (!presetId || !storeSheet || !supplierSheet) return;
    const preset = presets.find((p) => p.id === presetId);
    if (!preset) return;

    const detected = autoDetectPatcherMapping(storeSheet, supplierSheet);
    const nextMapping: PatcherMapping = {
      storeMatchCol: resolveHeaderForPreset(
        storeSheet.headers,
        preset.mapping.storeMatchCol,
        detected.storeMatchCol
      ),
      supplierMatchCol: resolveHeaderForPreset(
        supplierSheet.headers,
        preset.mapping.supplierMatchCol,
        detected.supplierMatchCol
      ),
      normalizeMatchKey: Boolean(preset.mapping.normalizeMatchKey),
      supplierPriceCol: resolveHeaderForPreset(
        supplierSheet.headers,
        preset.mapping.supplierPriceCol,
        ""
      ),
      supplierCompareAtCol: resolveHeaderForPreset(
        supplierSheet.headers,
        preset.mapping.supplierCompareAtCol,
        ""
      ),
      supplierQtyCol: resolveHeaderForPreset(
        supplierSheet.headers,
        preset.mapping.supplierQtyCol,
        ""
      ),
      supplierCostCol: resolveHeaderForPreset(
        supplierSheet.headers,
        preset.mapping.supplierCostCol,
        ""
      ),
    };

    const nextRules: PricingRules = {
      ...DEFAULT_PRICING_RULES,
      ...preset.rules,
    };

    setMapping(nextMapping);
    setRules(nextRules);
    syncRuleInputs(nextRules);
    setOverrides({});
    setEditingCell(null);
    setCurrentPage(0);
    onNotify(`Applied supplier preset "${preset.name}"`);
  };

  const handleSavePreset = () => {
    const trimmed = presetNameInput.trim();
    if (!trimmed) {
      onNotify("Enter a name to save this supplier preset");
      return;
    }

    const existing = presets.find(
      (p) => p.name.trim().toLowerCase() === trimmed.toLowerCase()
    );
    const id =
      existing?.id ??
      (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `preset-${Date.now()}`);

    const newPreset: SupplierPreset = {
      id,
      name: trimmed,
      savedAt: new Date().toISOString(),
      mapping: { ...mapping },
      rules: { ...rules },
    };

    const nextPresets = existing
      ? presets.map((p) => (p.id === existing.id ? newPreset : p))
      : [newPreset, ...presets];

    saveSupplierPresets(nextPresets);
    emitPresetsChange();
    setSelectedPresetId(newPreset.id);
    setPresetNameInput("");
    onNotify(
      existing
        ? `Updated supplier preset "${trimmed}"`
        : `Saved supplier preset "${trimmed}"`
    );
  };

  const handleDeleteSelectedPreset = () => {
    if (!selectedPresetId) return;
    const target = presets.find((p) => p.id === selectedPresetId);
    if (!target) return;
    const nextPresets = presets.filter((p) => p.id !== selectedPresetId);
    saveSupplierPresets(nextPresets);
    emitPresetsChange();
    setSelectedPresetId("");
    onNotify(`Deleted supplier preset "${target.name}"`);
  };

  const diffResult = useMemo(() => {
    if (!storeSheet || !supplierSheet) return null;
    return runPatchDiff(storeSheet, supplierSheet, mapping, rules, overrides);
  }, [storeSheet, supplierSheet, mapping, rules, overrides]);

  const patchedSheet = useMemo(() => {
    if (!storeSheet || !diffResult) return null;
    return buildSafePatchedSheet(storeSheet, diffResult, {
      stripImageColumns,
    });
  }, [storeSheet, diffResult, stripImageColumns]);

  const safetyReport = useMemo(() => {
    if (!storeSheet || !patchedSheet) return null;
    return verifySafetyInvariants(storeSheet, patchedSheet, {
      stripImageColumns,
    });
  }, [storeSheet, patchedSheet, stripImageColumns]);

  const strippedImageColCount = useMemo(() => {
    if (!storeSheet) return 0;
    return storeSheet.headers.filter((h) => isImageColumnHeader(h)).length;
  }, [storeSheet]);

  const filterCounts = useMemo(() => {
    if (!diffResult) {
      return {
        changes: 0,
        price_up: 0,
        price_down: 0,
        out_of_stock: 0,
        new_skus: 0,
        unmatched: 0,
        all: 0,
      };
    }

    let changes = 0;
    let priceUp = 0;
    let priceDown = 0;
    let outOfStock = 0;
    let unmatched = 0;

    for (const row of diffResult.rows) {
      if (row.priceChanged || row.stockChanged || row.hasManualOverride) {
        changes++;
      }
      if (row.priceDirection === "up" && row.priceChanged) {
        priceUp++;
      }
      if (row.priceDirection === "down" && row.priceChanged) {
        priceDown++;
      }
      if (row.droppedToZero) {
        outOfStock++;
      }
      if (!row.matched) {
        unmatched++;
      }
    }

    return {
      changes,
      price_up: priceUp,
      price_down: priceDown,
      out_of_stock: outOfStock,
      new_skus: diffResult.newSkus.length,
      unmatched,
      all: diffResult.rows.length,
    };
  }, [diffResult]);

  const filteredStoreRows = useMemo<PatchDiffRow[]>(() => {
    if (!diffResult || activeFilter === "new_skus") return [];
    const needle = searchQuery.trim().toLowerCase();

    return diffResult.rows.filter((row) => {
      let matchesFilter = true;
      switch (activeFilter) {
        case "changes":
          matchesFilter =
            row.priceChanged || row.stockChanged || row.hasManualOverride;
          break;
        case "price_up":
          matchesFilter = row.priceDirection === "up" && row.priceChanged;
          break;
        case "price_down":
          matchesFilter = row.priceDirection === "down" && row.priceChanged;
          break;
        case "out_of_stock":
          matchesFilter = row.droppedToZero;
          break;
        case "unmatched":
          matchesFilter = !row.matched;
          break;
        case "all":
        default:
          matchesFilter = true;
          break;
      }

      if (!matchesFilter) return false;
      if (!needle) return true;

      return (
        row.sku.toLowerCase().includes(needle) ||
        row.productTitle.toLowerCase().includes(needle) ||
        row.handle.toLowerCase().includes(needle) ||
        row.variantLabel.toLowerCase().includes(needle)
      );
    });
  }, [diffResult, activeFilter, searchQuery]);

  const filteredNewSkus = useMemo<NewSupplierSkuRow[]>(() => {
    if (!diffResult || activeFilter !== "new_skus") return [];
    const needle = searchQuery.trim().toLowerCase();
    if (!needle) return diffResult.newSkus;
    return diffResult.newSkus.filter(
      (item) =>
        item.sku.toLowerCase().includes(needle) ||
        item.title.toLowerCase().includes(needle)
    );
  }, [diffResult, activeFilter, searchQuery]);

  const activeTotalCount =
    activeFilter === "new_skus"
      ? filteredNewSkus.length
      : filteredStoreRows.length;
  const totalPages = Math.max(1, Math.ceil(activeTotalCount / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages - 1);
  const pageStart = safePage * PAGE_SIZE;

  const visibleStoreRows = useMemo(
    () => filteredStoreRows.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredStoreRows, pageStart]
  );

  const visibleNewSkus = useMemo(
    () => filteredNewSkus.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredNewSkus, pageStart]
  );

  const overrideCount = useMemo(
    () => Object.keys(overrides).length,
    [overrides]
  );

  const updateManualOverride = (
    rowIndex: number,
    field: "price" | "qty",
    rawValue: string
  ) => {
    const key = field === "price" ? "newPrice" : "newQty";
    setOverrides((prev) => {
      const existing = prev[rowIndex] ?? {};
      const trimmed = rawValue.trim();
      const nextEntry: ManualOverride = { ...existing };

      if (trimmed === "") {
        delete nextEntry[key];
      } else {
        nextEntry[key] = rawValue;
      }

      if (nextEntry.newPrice === undefined && nextEntry.newQty === undefined) {
        if (!(rowIndex in prev)) return prev;
        const copy = { ...prev };
        delete copy[rowIndex];
        return copy;
      }

      return {
        ...prev,
        [rowIndex]: nextEntry,
      };
    });
  };

  const resetFieldOverride = (rowIndex: number, field: "price" | "qty") => {
    updateManualOverride(rowIndex, field, "");
    if (
      editingCell &&
      editingCell.rowIndex === rowIndex &&
      editingCell.field === field
    ) {
      setEditingCell(null);
    }
  };

  const handleDownloadPatchedCsv = () => {
    if (!storeSheet || !diffResult) return;
    const csv = exportSafePatchCsv(storeSheet, diffResult, {
      stripImageColumns,
    });
    const fileName = buildCsvExportName("patched");
    downloadCsvFile(csv, fileName);
    onNotify(
      stripImageColumns
        ? `Downloaded ${fileName} (${diffResult.summary.totalChangedRows} updated rows • image columns stripped)`
        : `Downloaded ${fileName} (${diffResult.summary.totalChangedRows} updated rows • image rows locked & preserved)`
    );
  };

  const handleDownloadInventoryCsv = () => {
    if (!storeSheet || !diffResult || diffResult.summary.stockChanged === 0) {
      return;
    }
    const location = inventoryLocation.trim() || "Shop location";
    const csv = exportInventoryOnlyCsv(storeSheet, diffResult, location);
    const fileName = buildCsvExportName("inventory");
    downloadCsvFile(csv, fileName);
    onNotify(
      `Exported ${diffResult.summary.stockChanged} stock update${diffResult.summary.stockChanged === 1 ? "" : "s"} for "${location}" to ${fileName}`
    );
  };

  const handleDownloadNewSkusCsv = () => {
    if (!supplierSheet || !diffResult || diffResult.newSkus.length === 0) return;
    const csv = exportNewSupplierSkusCsv(supplierSheet, diffResult);
    const fileName = buildCsvExportName("new-skus");
    downloadCsvFile(csv, fileName);
    onNotify(
      `Exported ${diffResult.newSkus.length} new supplier SKU${diffResult.newSkus.length === 1 ? "" : "s"} to ${fileName}`
    );
  };

  const handleOpenInBuilder = () => {
    if (
      !onOpenNewSkusInBuilder ||
      !supplierSheet ||
      !diffResult ||
      diffResult.newSkus.length === 0
    ) {
      return;
    }
    const newSkuRows = diffResult.newSkus
      .map((item) => supplierSheet.rows[item.supplierRowIndex])
      .filter((row): row is string[] => Array.isArray(row))
      .map((row) => [...row]);

    onOpenNewSkusInBuilder({
      fileName: buildCsvExportName("new-skus"),
      headers: [...supplierSheet.headers],
      rows: newSkuRows,
      sourceFormat: "csv",
    });
  };

  const handleDownloadChangeLogCsv = () => {
    if (!storeSheet || !diffResult) return;
    const csv = exportChangeLogCsv(diffResult);
    const fileName = buildCsvExportName("changelog");
    downloadCsvFile(csv, fileName);
    onNotify(`Downloaded change log ${fileName}`);
  };

  const previewSampleCost = 25;
  const previewSamplePrice = computePatchedPrice(previewSampleCost, rules);
  const previewAutoCompareAt = rules.autoCompareAt
    ? computePatchedPrice(
        previewSamplePrice * (1 + Math.max(0, rules.autoCompareAtPercent) / 100),
        { ...rules, mode: "direct" }
      )
    : null;

  const hasBothSheets = Boolean(storeSheet && supplierSheet && diffResult);

  return (
    <div className="space-y-5">
      {/* 1. Upload Header & Dual Dropzones */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-md bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-xs font-semibold text-emerald-800">
                Mode 1
              </span>
              <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                Safe Price &amp; Stock Patcher
              </h2>
            </div>
            <p className="mt-1 text-sm text-slate-600 leading-relaxed">
              Match your Shopify product export against any supplier sheet by SKU
              or Barcode. Only mapped price, cost, compare-at, and stock cells
              change — row order, Handles, Options, and Image rows stay locked.
            </p>
          </div>

          <div className="shrink-0">
            <button
              id="patcher-load-sample-btn"
              type="button"
              onClick={handleLoadSample}
              className="inline-flex w-full md:w-auto items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 transition-colors cursor-pointer"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              Try with Sample Store + Supplier Sheet
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 lg:grid-cols-2 gap-4">
          <FileDropzone
            id="patcher-store-upload"
            badge="File A"
            label="Current Shopify Product Export (.csv)"
            sublabel="Export from Shopify Admin → Products. Exact header order, Handles, Option values, and image-only rows are preserved byte-for-byte."
            accept=".csv,text/csv"
            acceptHint="Shopify CSV (.csv)"
            sheet={storeSheet}
            onSheetLoaded={handleStoreSheetLoaded}
            onClear={handleClearStore}
          />
          <FileDropzone
            id="patcher-supplier-upload"
            badge="File B"
            label="Supplier Price / Stock Sheet (.xlsx, .xls, or .csv)"
            sublabel="Upload vendor price lists or inventory updates directly from Excel or CSV. EU decimal commas and smart quotes are auto-cleaned."
            accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
            acceptHint="Excel (.xlsx, .xls) or CSV"
            sheet={supplierSheet}
            onSheetLoaded={handleSupplierSheetLoaded}
            onClear={handleClearSupplier}
          />
        </div>
      </section>

      {/* Pre-load guidance when one or both files are still missing */}
      {!hasBothSheets ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
          {storeSheet || supplierSheet ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 border border-amber-200 text-amber-700">
                  <FileSpreadsheet className="h-4 w-4" />
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900">
                    {storeSheet
                      ? "Store CSV loaded — upload File B (Supplier Sheet) to generate the dry-run diff"
                      : "Supplier sheet loaded — upload File A (Shopify Product Export) to match SKUs"}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-600">
                    Everything runs locally in your browser. Nothing is uploaded
                    to any server.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleLoadSample}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-emerald-600" />
                Or load full sample pair
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
                <div className="flex items-center gap-2 text-emerald-700">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <h3 className="text-xs font-semibold uppercase tracking-wide">
                    Structure-Locked Patching
                  </h3>
                </div>
                <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                  Never re-sorts rows, never breaks variant parent-child
                  structure, and keeps secondary image-only rows 100% untouched.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
                <div className="flex items-center gap-2 text-emerald-700">
                  <Wand2 className="h-4 w-4 shrink-0" />
                  <h3 className="text-xs font-semibold uppercase tracking-wide">
                    Messy Supplier Auto-Cleaning
                  </h3>
                </div>
                <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                  Automatically normalizes European decimal commas
                  (<span className="font-data">45,50</span>), currency symbols,
                  and Excel smart quotes before writing Shopify-ready numbers.
                </p>
              </div>
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
                <div className="flex items-center gap-2 text-emerald-700">
                  <FileText className="h-4 w-4 shrink-0" />
                  <h3 className="text-xs font-semibold uppercase tracking-wide">
                    Visual Dry-Run &amp; Inline Edits
                  </h3>
                </div>
                <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                  Audit price hikes, stockouts to zero, unmatched SKUs, and new
                  supplier items side-by-side — override any cell inline before
                  downloading.
                </p>
              </div>
            </div>
          )}
        </section>
      ) : null}

      {/* Main Active Workspace (both files loaded) */}
      {hasBothSheets && storeSheet && supplierSheet && diffResult && safetyReport ? (
        <>
          {/* 2. Smart Column Mapping Bar + Supplier Presets */}
          <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
            <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                  <Link2 className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    Smart Column Mapping &amp; Supplier Presets
                  </h3>
                  <p className="text-xs text-slate-500">
                    Choose how store variants match supplier rows and which
                    fields to patch
                  </p>
                </div>
              </div>

              {/* Supplier Presets Bar */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <Bookmark className="h-3.5 w-3.5 text-slate-400 shrink-0" />
                  <label htmlFor="patcher-preset-select" className="sr-only">
                    Load supplier preset
                  </label>
                  <select
                    id="patcher-preset-select"
                    value={selectedPresetId}
                    onChange={(e) => handleSelectPreset(e.target.value)}
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  >
                    <option value="">
                      {presets.length > 0
                        ? `Load preset (${presets.length})...`
                        : "No saved presets"}
                    </option>
                    {presets.map((preset) => (
                      <option key={preset.id} value={preset.id}>
                        {preset.name}
                      </option>
                    ))}
                  </select>

                  {selectedPresetId ? (
                    <button
                      id="patcher-delete-preset-btn"
                      type="button"
                      onClick={handleDeleteSelectedPreset}
                      aria-label="Delete selected preset"
                      title="Delete selected preset"
                      className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                <div className="h-4 w-px bg-slate-200 hidden sm:block" />

                <div className="flex items-center gap-1.5">
                  <label
                    htmlFor="patcher-preset-name-input"
                    className="sr-only"
                  >
                    New supplier preset name
                  </label>
                  <input
                    id="patcher-preset-name-input"
                    type="text"
                    value={presetNameInput}
                    onChange={(e) => setPresetNameInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        handleSavePreset();
                      }
                    }}
                    placeholder="Preset name (e.g. Q1)"
                    className="w-52 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  />
                  <button
                    id="patcher-save-preset-btn"
                    type="button"
                    onClick={handleSavePreset}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-emerald-300 hover:bg-emerald-50 hover:text-emerald-800 transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Preset
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleAutoDetectMapping}
                  title="Re-detect columns from headers"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Wand2 className="h-3.5 w-3.5" />
                  Auto-detect
                </button>
              </div>
            </div>

            <div className="p-5 space-y-4">
              {/* Match Key Pairing Row */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 rounded-xl border border-slate-200/80 bg-slate-50/70 p-4">
                <div className="min-w-0">
                  <label
                    htmlFor="patcher-store-match-select"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Store Match Key (File A)
                  </label>
                  <select
                    id="patcher-store-match-select"
                    value={mapping.storeMatchCol}
                    onChange={(e) => {
                      setMapping((prev) => ({
                        ...prev,
                        storeMatchCol: e.target.value,
                      }));
                      setCurrentPage(0);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  >
                    {storeSheet.headers.map((header, idx) => (
                      <option key={`${header}-${idx}`} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="min-w-0">
                  <label
                    htmlFor="patcher-supplier-match-select"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    Supplier Match Key (File B)
                  </label>
                  <select
                    id="patcher-supplier-match-select"
                    value={mapping.supplierMatchCol}
                    onChange={(e) => {
                      setMapping((prev) => ({
                        ...prev,
                        supplierMatchCol: e.target.value,
                      }));
                      setCurrentPage(0);
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  >
                    {supplierSheet.headers.map((header, idx) => (
                      <option key={`${header}-${idx}`} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center md:pt-5">
                  <label
                    htmlFor="patcher-normalize-toggle"
                    className="flex items-start gap-2.5 cursor-pointer select-none"
                  >
                    <input
                      id="patcher-normalize-toggle"
                      type="checkbox"
                      checked={mapping.normalizeMatchKey}
                      onChange={(e) => {
                        setMapping((prev) => ({
                          ...prev,
                          normalizeMatchKey: e.target.checked,
                        }));
                        setCurrentPage(0);
                      }}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                    />
                    <span>
                      <span className="block text-xs font-semibold text-slate-800">
                        Normalize whitespace &amp; case
                      </span>
                      <span className="block text-[11px] text-slate-500 leading-snug">
                        Trims spaces and matches case-insensitively
                      </span>
                    </span>
                  </label>
                </div>
              </div>

              {/* Supplier Field Mapping Row */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-start">
                <div className="flex flex-col min-w-0">
                  <label
                    htmlFor="patcher-supplier-price-select"
                    className="text-xs font-semibold text-slate-700 whitespace-nowrap mb-1.5"
                  >
                    Supplier Price / Cost
                  </label>
                  <select
                    id="patcher-supplier-price-select"
                    value={mapping.supplierPriceCol}
                    onChange={(e) => {
                      setMapping((prev) => ({
                        ...prev,
                        supplierPriceCol: e.target.value,
                      }));
                      setCurrentPage(0);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  >
                    <option value="">— Do not update price —</option>
                    {supplierSheet.headers.map((header, idx) => (
                      <option key={`${header}-${idx}`} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 text-[11px] font-data text-slate-500">
                    → {diffResult.targetColumns.priceCol || "No price col"}
                  </span>
                </div>

                <div className="flex flex-col min-w-0">
                  <label
                    htmlFor="patcher-supplier-compare-select"
                    className="text-xs font-semibold text-slate-700 whitespace-nowrap mb-1.5"
                  >
                    Supplier Compare-at Price
                  </label>
                  <select
                    id="patcher-supplier-compare-select"
                    value={mapping.supplierCompareAtCol}
                    disabled={rules.autoCompareAt}
                    onChange={(e) => {
                      setMapping((prev) => ({
                        ...prev,
                        supplierCompareAtCol: e.target.value,
                      }));
                      setCurrentPage(0);
                    }}
                    className={`w-full rounded-lg border px-3 py-2 text-xs font-medium focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 ${
                      rules.autoCompareAt
                        ? "border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed"
                        : "border-slate-200 bg-white text-slate-900"
                    }`}
                  >
                    <option value="">— Do not update compare-at —</option>
                    {supplierSheet.headers.map((header, idx) => (
                      <option key={`${header}-${idx}`} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 text-[11px] font-data text-slate-500">
                    {rules.autoCompareAt
                      ? "Auto rule active"
                      : `→ ${diffResult.targetColumns.compareAtCol || "N/A"}`}
                  </span>
                </div>

                <div className="flex flex-col min-w-0">
                  <label
                    htmlFor="patcher-supplier-qty-select"
                    className="text-xs font-semibold text-slate-700 whitespace-nowrap mb-1.5"
                  >
                    Supplier Inventory Qty
                  </label>
                  <select
                    id="patcher-supplier-qty-select"
                    value={mapping.supplierQtyCol}
                    onChange={(e) => {
                      setMapping((prev) => ({
                        ...prev,
                        supplierQtyCol: e.target.value,
                      }));
                      setCurrentPage(0);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  >
                    <option value="">— Do not update inventory —</option>
                    {supplierSheet.headers.map((header, idx) => (
                      <option key={`${header}-${idx}`} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                  <span className="mt-1 text-[11px] font-data text-slate-500">
                    → {diffResult.targetColumns.qtyCol || "No qty col"}
                  </span>
                </div>

                <div className="flex flex-col min-w-0">
                  <label
                    htmlFor="patcher-supplier-cost-select"
                    className="text-xs font-semibold text-slate-700 whitespace-nowrap mb-1.5"
                  >
                    Supplier Cost per item
                  </label>
                  <select
                    id="patcher-supplier-cost-select"
                    value={mapping.supplierCostCol}
                    onChange={(e) => {
                      setMapping((prev) => ({
                        ...prev,
                        supplierCostCol: e.target.value,
                      }));
                      setCurrentPage(0);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                  >
                    <option value="">— Do not update cost —</option>
                    {supplierSheet.headers.map((header, idx) => (
                      <option key={`${header}-${idx}`} value={header}>
                        {header}
                      </option>
                    ))}
                  </select>
                  <span
                    className={`mt-1 text-[11px] font-data ${
                      !diffResult.targetColumns.costCol &&
                      diffResult.targetColumns.willAppendCostCol
                        ? "text-emerald-700 font-medium"
                        : "text-slate-500"
                    }`}
                  >
                    →{" "}
                    {diffResult.targetColumns.costCol
                      ? diffResult.targetColumns.costCol
                      : diffResult.targetColumns.willAppendCostCol
                        ? "Will append Cost per item col"
                        : "No cost col"}
                  </span>
                </div>
              </div>

              {diffResult.summary.duplicateSupplierSkus.length > 0 ? (
                <div
                  id="patcher-duplicate-skus-notice"
                  role="note"
                  className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-950"
                >
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                  <p className="leading-relaxed">
                    <span className="font-semibold">
                      Duplicate SKUs in Supplier Sheet (
                      {diffResult.summary.duplicateSupplierSkus.length}):
                    </span>{" "}
                    <span className="font-data">
                      {diffResult.summary.duplicateSupplierSkus
                        .slice(0, 5)
                        .join(", ")}
                      {diffResult.summary.duplicateSupplierSkus.length > 5
                        ? ` (+${diffResult.summary.duplicateSupplierSkus.length - 5} more)`
                        : ""}
                    </span>
                    . Using the first occurrence of each SKU to prevent silent
                    overwrites.
                  </p>
                </div>
              ) : null}
            </div>
          </section>

          {/* 3. Collapsible Optional Pricing Rules Panel */}
          <section className="rounded-2xl border border-slate-200 bg-white shadow-xs">
            <button
              id="patcher-pricing-rules-toggle"
              type="button"
              aria-expanded={isPricingOpen}
              onClick={() => setIsPricingOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left hover:bg-slate-50/70 transition-colors rounded-2xl cursor-pointer"
            >
              <div className="flex flex-wrap items-center gap-2.5 min-w-0">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                  <SlidersHorizontal className="h-4 w-4" />
                </div>
                <span className="text-sm font-semibold text-slate-900">
                  Optional Pricing Rules &amp; Safeguards
                </span>
                <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                  {formatPricingSummary(rules)}
                </span>
                {rules.zeroUnmatchedInventory ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                    <AlertTriangle className="h-3 w-3 text-amber-600" />
                    Zero unmatched ON
                  </span>
                ) : null}
              </div>

              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-slate-500">
                {isPricingOpen ? "Hide rules" : "Configure"}
                {isPricingOpen ? (
                  <ChevronUp className="h-4 w-4" />
                ) : (
                  <ChevronDown className="h-4 w-4" />
                )}
              </span>
            </button>

            {isPricingOpen ? (
              <div className="border-t border-slate-200 px-5 py-5 space-y-5">
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {/* Pricing Mode */}
                  <div className="space-y-3 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                      Pricing Mode
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        id="patcher-mode-direct"
                        type="button"
                        aria-pressed={rules.mode === "direct"}
                        onClick={() =>
                          setRules((prev) => ({ ...prev, mode: "direct" }))
                        }
                        className={`rounded-lg border px-3 py-2 text-xs font-semibold text-left transition-colors cursor-pointer ${
                          rules.mode === "direct"
                            ? "border-emerald-600 bg-emerald-600 text-white shadow-xs"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        Use Supplier Price Directly
                      </button>
                      <button
                        id="patcher-mode-markup"
                        type="button"
                        aria-pressed={rules.mode === "markup"}
                        onClick={() =>
                          setRules((prev) => ({ ...prev, mode: "markup" }))
                        }
                        className={`rounded-lg border px-3 py-2 text-xs font-semibold text-left transition-colors cursor-pointer ${
                          rules.mode === "markup"
                            ? "border-emerald-600 bg-emerald-600 text-white shadow-xs"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        Apply Markup to Wholesale Cost
                      </button>
                    </div>

                    {rules.mode === "markup" ? (
                      <div className="space-y-3 pt-1">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <div
                            onClick={() =>
                              setRules((prev) => ({
                                ...prev,
                                markupType: "multiplier",
                              }))
                            }
                            className={`rounded-lg border p-3 transition-colors cursor-pointer ${
                              rules.markupType === "multiplier"
                                ? "border-emerald-400 bg-white ring-1 ring-emerald-400/40"
                                : "border-slate-200 bg-white/70 hover:bg-white"
                            }`}
                          >
                            <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                              <input
                                id="patcher-markup-multiplier-radio"
                                type="radio"
                                name="patcher-markup-type"
                                checked={rules.markupType === "multiplier"}
                                onChange={() =>
                                  setRules((prev) => ({
                                    ...prev,
                                    markupType: "multiplier",
                                  }))
                                }
                                className="text-emerald-600 focus:ring-emerald-500"
                              />
                              Multiplier
                            </label>
                            <div className="mt-2 flex items-center gap-1.5">
                              <input
                                id="patcher-multiplier-input"
                                type="number"
                                step="0.1"
                                min="0.1"
                                aria-label="Markup multiplier"
                                value={multiplierInput}
                                onFocus={() =>
                                  setRules((prev) => ({
                                    ...prev,
                                    markupType: "multiplier",
                                  }))
                                }
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setMultiplierInput(raw);
                                  const parsed = Number.parseFloat(raw);
                                  if (Number.isFinite(parsed) && parsed > 0) {
                                    setRules((prev) => ({
                                      ...prev,
                                      markupType: "multiplier",
                                      multiplier: parsed,
                                    }));
                                  }
                                }}
                                onBlur={() =>
                                  setMultiplierInput(String(rules.multiplier))
                                }
                                className="w-24 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-data text-xs font-semibold text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                              />
                              <span className="font-data text-xs font-semibold text-slate-500">
                                × cost
                              </span>
                            </div>
                          </div>

                          <div
                            onClick={() =>
                              setRules((prev) => ({
                                ...prev,
                                markupType: "margin",
                              }))
                            }
                            className={`rounded-lg border p-3 transition-colors cursor-pointer ${
                              rules.markupType === "margin"
                                ? "border-emerald-400 bg-white ring-1 ring-emerald-400/40"
                                : "border-slate-200 bg-white/70 hover:bg-white"
                            }`}
                          >
                            <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                              <input
                                id="patcher-markup-margin-radio"
                                type="radio"
                                name="patcher-markup-type"
                                checked={rules.markupType === "margin"}
                                onChange={() =>
                                  setRules((prev) => ({
                                    ...prev,
                                    markupType: "margin",
                                  }))
                                }
                                className="text-emerald-600 focus:ring-emerald-500"
                              />
                              Fixed Margin %
                            </label>
                            <div className="mt-2 flex items-center gap-1.5">
                              <input
                                id="patcher-margin-input"
                                type="number"
                                step="1"
                                min="0"
                                max="95"
                                aria-label="Fixed margin percentage"
                                value={marginInput}
                                onFocus={() =>
                                  setRules((prev) => ({
                                    ...prev,
                                    markupType: "margin",
                                  }))
                                }
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setMarginInput(raw);
                                  const parsed = Number.parseFloat(raw);
                                  if (
                                    Number.isFinite(parsed) &&
                                    parsed >= 0 &&
                                    parsed <= 95
                                  ) {
                                    setRules((prev) => ({
                                      ...prev,
                                      markupType: "margin",
                                      marginPercent: parsed,
                                    }));
                                  }
                                }}
                                onBlur={() =>
                                  setMarginInput(String(rules.marginPercent))
                                }
                                className="w-24 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-data text-xs font-semibold text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                              />
                              <span className="font-data text-xs font-semibold text-slate-500">
                                % margin
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/60 px-3 py-2 text-xs text-emerald-900">
                          <span className="font-medium">
                            Live formula preview
                            {mapping.supplierCostCol || mapping.supplierPriceCol
                              ? ` (using "${mapping.supplierCostCol || mapping.supplierPriceCol}")`
                              : ""}
                            :
                          </span>
                          <span className="font-data font-semibold">
                            ${formatPrice(previewSampleCost)} cost → $
                            {formatPrice(previewSamplePrice)}
                          </span>
                        </div>
                      </div>
                    ) : null}
                  </div>

                  {/* Smart Rounding & Auto Compare-At */}
                  <div className="space-y-4 rounded-xl border border-slate-200/80 bg-slate-50/60 p-4">
                    <div>
                      <p className="text-xs font-semibold uppercase tracking-wide text-slate-600 mb-2">
                        Smart Price Rounding
                      </p>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        {(
                          [
                            { value: "none", label: "None" },
                            { value: "99", label: ".99" },
                            { value: "95", label: ".95" },
                            { value: "whole", label: "Nearest whole dollar" },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.value}
                            id={`patcher-rounding-${opt.value}`}
                            type="button"
                            aria-pressed={rules.rounding === opt.value}
                            onClick={() =>
                              setRules((prev) => ({
                                ...prev,
                                rounding: opt.value,
                              }))
                            }
                            className={`rounded-lg border px-2.5 py-2 text-xs font-semibold text-center transition-colors cursor-pointer ${
                              rules.rounding === opt.value
                                ? "border-emerald-600 bg-emerald-600 text-white shadow-xs"
                                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="border-t border-slate-200/80 pt-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <label
                          htmlFor="patcher-auto-compare-toggle"
                          className="flex items-center gap-2.5 text-xs font-semibold text-slate-800 cursor-pointer select-none"
                        >
                          <input
                            id="patcher-auto-compare-toggle"
                            type="checkbox"
                            checked={rules.autoCompareAt}
                            onChange={(e) =>
                              setRules((prev) => ({
                                ...prev,
                                autoCompareAt: e.target.checked,
                              }))
                            }
                            className="h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer"
                          />
                          Auto-set Compare-at Price
                        </label>

                        <div className="flex items-center gap-1.5">
                          <label
                            htmlFor="patcher-auto-compare-percent-input"
                            className="text-xs text-slate-600"
                          >
                            +
                          </label>
                          <input
                            id="patcher-auto-compare-percent-input"
                            type="number"
                            min="1"
                            max="500"
                            step="1"
                            disabled={!rules.autoCompareAt}
                            value={compareAtPctInput}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setCompareAtPctInput(raw);
                              const parsed = Number.parseFloat(raw);
                              if (Number.isFinite(parsed) && parsed > 0) {
                                setRules((prev) => ({
                                  ...prev,
                                  autoCompareAtPercent: parsed,
                                }));
                              }
                            }}
                            onBlur={() =>
                              setCompareAtPctInput(
                                String(rules.autoCompareAtPercent)
                              )
                            }
                            className={`w-20 rounded-md border px-2 py-1 font-data text-xs font-semibold text-right focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 ${
                              rules.autoCompareAt
                                ? "border-slate-300 bg-white text-slate-900"
                                : "border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed"
                            }`}
                          />
                          <span className="text-xs text-slate-600">
                            % over new price
                          </span>
                        </div>
                      </div>
                      {rules.autoCompareAt && previewAutoCompareAt !== null ? (
                        <p className="mt-2 text-xs text-slate-600 font-data">
                          Preview: ${formatPrice(previewSamplePrice)} price → $
                          {formatPrice(previewAutoCompareAt)} Compare-at Price
                        </p>
                      ) : null}
                    </div>
                  </div>
                </div>

                {/* Amber Safety Warning Toggle: Zero Unmatched Inventory */}
                <div className="rounded-xl border border-amber-300/90 bg-amber-50/75 p-4">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600 mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <label
                        htmlFor="patcher-zero-unmatched-toggle"
                        className="flex items-center gap-2.5 text-sm font-semibold text-amber-950 cursor-pointer select-none"
                      >
                        <input
                          id="patcher-zero-unmatched-toggle"
                          type="checkbox"
                          checked={rules.zeroUnmatchedInventory}
                          onChange={(e) =>
                            setRules((prev) => ({
                              ...prev,
                              zeroUnmatchedInventory: e.target.checked,
                            }))
                          }
                          className="h-4 w-4 rounded border-amber-400 text-amber-600 focus:ring-amber-500 cursor-pointer"
                        />
                        Set unmatched store SKUs inventory to 0
                      </label>
                      <p className="mt-1 text-xs text-amber-900/90 leading-relaxed">
                        <strong>Caution (OFF by default):</strong> Enable only
                        when your supplier file represents your full active
                        assortment. This sets{" "}
                        <span className="font-data font-semibold">
                          Variant Inventory Qty
                        </span>{" "}
                        to <span className="font-data font-semibold">0</span>{" "}
                        for all{" "}
                        <span className="font-data font-semibold">
                          {diffResult.summary.unmatchedStoreSkus}
                        </span>{" "}
                        unmatched store variant SKU
                        {diffResult.summary.unmatchedStoreSkus === 1 ? "" : "s"}{" "}
                        while keeping image-only rows and rows without a match
                        key 100% untouched.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
          </section>

          {/* 4. Explicit "Safety Lock" Banner */}
          <section
            id="patcher-safety-banner"
            className={`rounded-2xl border px-5 py-3.5 shadow-xs ${
              safetyReport.safe
                ? "border-emerald-200 bg-emerald-50/80 text-emerald-950"
                : "border-rose-300 bg-rose-50 text-rose-950"
            }`}
          >
            <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2.5 min-w-0">
                {safetyReport.safe ? (
                  <ShieldCheck className="h-5 w-5 shrink-0 text-emerald-700 mt-0.5" />
                ) : (
                  <ShieldAlert className="h-5 w-5 shrink-0 text-rose-600 mt-0.5" />
                )}
                <p className="text-xs sm:text-sm font-semibold leading-snug">
                  Safety Lock Active: Row order locked • Handles untouched •
                  Option1/2/3 untouched •{" "}
                  {stripImageColumns
                    ? "Image columns stripped — zero media duplication risk"
                    : "Image rows locked & preserved"}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <span className="inline-flex items-center rounded-full border border-emerald-300/80 bg-white px-2.5 py-0.5 font-data text-xs font-semibold text-emerald-800 whitespace-nowrap">
                  {stripImageColumns
                    ? `${strippedImageColCount} image col${strippedImageColCount === 1 ? "" : "s"} stripped • ${diffResult.summary.imageOnlyRows} image row${diffResult.summary.imageOnlyRows === 1 ? "" : "s"} dropped`
                    : `${diffResult.summary.imageOnlyRows} image-only row${diffResult.summary.imageOnlyRows === 1 ? "" : "s"} locked & preserved`}
                </span>
                <button
                  type="button"
                  onClick={() => setShowSafetyDetails((prev) => !prev)}
                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-white/80 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  {safetyReport.checks.filter((c) => c.passed).length}/
                  {safetyReport.checks.length} checks verified
                  {showSafetyDetails ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            {showSafetyDetails ? (
              <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 border-t border-emerald-200/80 pt-3">
                {safetyReport.checks.map((check) => (
                  <div
                    key={check.label}
                    className="flex items-center gap-2 rounded-lg bg-white/80 px-2.5 py-1.5 text-xs text-slate-800 border border-emerald-200/60"
                  >
                    <CheckCircle2
                      className={`h-3.5 w-3.5 shrink-0 ${
                        check.passed ? "text-emerald-600" : "text-rose-600"
                      }`}
                    />
                    <span>{check.label}</span>
                  </div>
                ))}
              </div>
            ) : null}
          </section>

          {/* 5. 6 Summary KPI Cards */}
          <section
            aria-label="Patch summary metrics"
            className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3"
          >
            <button
              type="button"
              onClick={() => {
                setActiveFilter("all");
                setCurrentPage(0);
              }}
              className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
                activeFilter === "all"
                  ? "border-emerald-400 bg-white ring-2 ring-emerald-500/20 shadow-xs"
                  : "border-slate-200 bg-white hover:border-slate-300 shadow-xs"
              }`}
            >
              <p className="text-xs font-medium text-slate-600">
                Total Store Rows
              </p>
              <p className="mt-1.5 font-data text-2xl font-bold text-slate-900">
                {diffResult.summary.totalStoreRows.toLocaleString()}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-data">
                {diffResult.summary.variantRows} variants •{" "}
                {diffResult.summary.imageOnlyRows} images
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveFilter("changes");
                setCurrentPage(0);
              }}
              className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
                activeFilter === "changes"
                  ? "border-emerald-400 bg-white ring-2 ring-emerald-500/20 shadow-xs"
                  : "border-slate-200 bg-white hover:border-slate-300 shadow-xs"
              }`}
            >
              <p className="text-xs font-medium text-slate-600">
                Prices Changed
              </p>
              <p className="mt-1.5 font-data text-2xl font-bold text-slate-900">
                {diffResult.summary.pricesChanged.toLocaleString()}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-data">
                {diffResult.summary.priceUpCount} up •{" "}
                {diffResult.summary.priceDownCount} down
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveFilter("changes");
                setCurrentPage(0);
              }}
              className="rounded-xl border border-slate-200 bg-white p-4 text-left shadow-xs hover:border-slate-300 transition-all cursor-pointer"
            >
              <p className="text-xs font-medium text-slate-600">
                Stock Changed
              </p>
              <p className="mt-1.5 font-data text-2xl font-bold text-slate-900">
                {diffResult.summary.stockChanged.toLocaleString()}
              </p>
              <p className="mt-1 text-[11px] text-slate-500 font-data">
                {diffResult.summary.matchedCount} matched SKUs
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveFilter("out_of_stock");
                setCurrentPage(0);
              }}
              className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
                diffResult.summary.droppedToZero > 0
                  ? activeFilter === "out_of_stock"
                    ? "border-rose-400 bg-rose-50/80 ring-2 ring-rose-500/20 shadow-xs"
                    : "border-rose-200 bg-rose-50/60 hover:border-rose-300 shadow-xs"
                  : activeFilter === "out_of_stock"
                    ? "border-emerald-400 bg-white ring-2 ring-emerald-500/20 shadow-xs"
                    : "border-slate-200 bg-white hover:border-slate-300 shadow-xs"
              }`}
            >
              <p
                className={`text-xs font-medium ${
                  diffResult.summary.droppedToZero > 0
                    ? "text-rose-800"
                    : "text-slate-600"
                }`}
              >
                Dropped to 0 Stock
              </p>
              <p
                className={`mt-1.5 font-data text-2xl font-bold ${
                  diffResult.summary.droppedToZero > 0
                    ? "text-rose-700"
                    : "text-slate-900"
                }`}
              >
                {diffResult.summary.droppedToZero.toLocaleString()}
              </p>
              <p
                className={`mt-1 text-[11px] ${
                  diffResult.summary.droppedToZero > 0
                    ? "text-rose-700/80"
                    : "text-slate-500"
                }`}
              >
                {diffResult.summary.droppedToZero > 0
                  ? "Click to review stockouts"
                  : "No new stockouts"}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveFilter("new_skus");
                setCurrentPage(0);
              }}
              className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
                diffResult.summary.newSupplierSkus > 0
                  ? activeFilter === "new_skus"
                    ? "border-sky-400 bg-sky-50/80 ring-2 ring-sky-500/20 shadow-xs"
                    : "border-sky-200 bg-sky-50/60 hover:border-sky-300 shadow-xs"
                  : activeFilter === "new_skus"
                    ? "border-emerald-400 bg-white ring-2 ring-emerald-500/20 shadow-xs"
                    : "border-slate-200 bg-white hover:border-slate-300 shadow-xs"
              }`}
            >
              <p
                className={`text-xs font-medium ${
                  diffResult.summary.newSupplierSkus > 0
                    ? "text-sky-900"
                    : "text-slate-600"
                }`}
              >
                New Supplier SKUs
              </p>
              <p
                className={`mt-1.5 font-data text-2xl font-bold ${
                  diffResult.summary.newSupplierSkus > 0
                    ? "text-sky-800"
                    : "text-slate-900"
                }`}
              >
                {diffResult.summary.newSupplierSkus.toLocaleString()}
              </p>
              <p
                className={`mt-1 text-[11px] ${
                  diffResult.summary.newSupplierSkus > 0
                    ? "text-sky-800/80"
                    : "text-slate-500"
                }`}
              >
                {diffResult.summary.newSupplierSkus > 0
                  ? "Ready to export / build"
                  : "All supplier SKUs exist"}
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setActiveFilter("unmatched");
                setCurrentPage(0);
              }}
              className={`rounded-xl border p-4 text-left transition-all cursor-pointer ${
                diffResult.summary.unmatchedStoreSkus > 0
                  ? activeFilter === "unmatched"
                    ? "border-amber-400 bg-amber-50/80 ring-2 ring-amber-500/20 shadow-xs"
                    : "border-amber-200 bg-amber-50/60 hover:border-amber-300 shadow-xs"
                  : activeFilter === "unmatched"
                    ? "border-emerald-400 bg-white ring-2 ring-emerald-500/20 shadow-xs"
                    : "border-slate-200 bg-white hover:border-slate-300 shadow-xs"
              }`}
            >
              <p
                className={`text-xs font-medium ${
                  diffResult.summary.unmatchedStoreSkus > 0
                    ? "text-amber-900"
                    : "text-slate-600"
                }`}
              >
                Unmatched Store SKUs
              </p>
              <p
                className={`mt-1.5 font-data text-2xl font-bold ${
                  diffResult.summary.unmatchedStoreSkus > 0
                    ? "text-amber-800"
                    : "text-slate-900"
                }`}
              >
                {diffResult.summary.unmatchedStoreSkus.toLocaleString()}
              </p>
              <p
                className={`mt-1 text-[11px] ${
                  diffResult.summary.unmatchedStoreSkus > 0
                    ? "text-amber-800/80"
                    : "text-slate-500"
                }`}
              >
                {rules.zeroUnmatchedInventory
                  ? "Set to 0 stock"
                  : "Left untouched"}
              </p>
            </button>
          </section>

          {/* 7. Export Action Bar (Prominent & Sticky-Friendly) */}
          <section className="rounded-2xl border border-slate-200 bg-white px-5 py-4 shadow-xs space-y-4">
            {/* Safe Overwrite Toggle: Strip Image Columns (checked by default) */}
            <div className="flex flex-col gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
              <label
                htmlFor="patcher-strip-images-toggle"
                className="flex items-start gap-2.5 text-xs sm:text-sm font-medium text-slate-900 cursor-pointer"
              >
                <input
                  id="patcher-strip-images-toggle"
                  type="checkbox"
                  checked={stripImageColumns}
                  onChange={(e) => setStripImageColumns(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer shrink-0"
                />
                <span className="leading-snug">
                  <span className="font-semibold text-slate-900">
                    Strip Image Columns
                  </span>{" "}
                  <span className="text-slate-700">
                    (Recommended — prevents Shopify from reprocessing/duplicating
                    media URLs on overwrite)
                  </span>
                </span>
              </label>

              <span className="inline-flex items-center gap-1.5 self-start sm:self-center shrink-0 rounded-full border border-emerald-200 bg-white px-2.5 py-1 font-data text-[11px] font-semibold text-emerald-800 whitespace-nowrap">
                <ImageOff className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                {stripImageColumns
                  ? `${patchedSheet?.headers.length ?? 0} cols • ${patchedSheet?.rows.length ?? 0} variant rows`
                  : `${patchedSheet?.headers.length ?? 0} cols • ${patchedSheet?.rows.length ?? 0} rows (images kept)`}
              </span>
            </div>

            {/* Primary & Secondary Product CSV Export Actions */}
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  id="patcher-download-csv-btn"
                  type="button"
                  onClick={handleDownloadPatchedCsv}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 transition-colors cursor-pointer"
                >
                  <Download className="h-4 w-4 shrink-0" />
                  Download Safe Shopify Patch CSV
                </button>

                <button
                  id="patcher-export-new-skus-btn"
                  type="button"
                  disabled={diffResult.newSkus.length === 0}
                  onClick={handleDownloadNewSkusCsv}
                  title={
                    diffResult.newSkus.length === 0
                      ? "No new supplier SKUs to export"
                      : `Export ${diffResult.newSkus.length} new supplier SKU rows`
                  }
                  className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-colors ${
                    diffResult.newSkus.length === 0
                      ? "border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed"
                      : "border-slate-300 bg-white text-slate-800 hover:bg-slate-50 cursor-pointer"
                  }`}
                >
                  <PackagePlus className="h-4 w-4 shrink-0" />
                  Export New Supplier SKUs (.csv)
                  {diffResult.newSkus.length > 0 ? (
                    <span className="rounded-full bg-sky-100 px-1.5 py-0.5 font-data text-[11px] font-bold text-sky-800">
                      {diffResult.newSkus.length}
                    </span>
                  ) : null}
                </button>

                {onOpenNewSkusInBuilder && diffResult.newSkus.length > 0 ? (
                  <button
                    id="patcher-open-in-builder-btn"
                    type="button"
                    onClick={handleOpenInBuilder}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-3.5 py-2.5 text-xs font-semibold text-sky-900 hover:bg-sky-100 transition-colors cursor-pointer"
                  >
                    <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                    Open New SKUs in Builder
                  </button>
                ) : null}

                <button
                  id="patcher-export-changelog-btn"
                  type="button"
                  onClick={handleDownloadChangeLogCsv}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  <FileText className="h-4 w-4 shrink-0" />
                  Download Change Log (.csv)
                </button>
              </div>

              {diffResult.summary.cleanedValuesCount > 0 ? (
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50/70 px-3 py-1.5 text-xs font-medium text-sky-900 self-start lg:self-auto">
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                  <span>
                    Auto-cleaned{" "}
                    <strong className="font-data">
                      {diffResult.summary.cleanedValuesCount}
                    </strong>{" "}
                    supplier value
                    {diffResult.summary.cleanedValuesCount === 1 ? "" : "s"}
                  </span>
                </div>
              ) : null}
            </div>

            {/* Multi-Location Inventory Notice & Inventory-Only CSV Export (when stock changes exist) */}
            {diffResult.summary.stockChanged > 0 ? (
              <div
                id="patcher-multilocation-notice"
                className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3.5 space-y-3"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                  <p className="text-xs sm:text-sm text-amber-950 leading-relaxed">
                    <span className="font-semibold">
                      Multi-Location Store Notice:
                    </span>{" "}
                    If your Shopify store uses 2+ warehouses or fulfillment app
                    locations, Shopify&apos;s Product CSV ignores stock quantity
                    updates. Export the separate Inventory CSV below and upload
                    it under{" "}
                    <span className="font-semibold">Products &gt; Inventory</span>
                    .
                  </p>
                </div>

                <div className="flex flex-col gap-2.5 border-t border-amber-200/80 pt-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex items-center gap-2 rounded-lg border border-amber-300/80 bg-white px-2.5 py-1.5">
                      <MapPin className="h-3.5 w-3.5 shrink-0 text-amber-700" />
                      <label
                        htmlFor="patcher-inventory-location-input"
                        className="text-xs font-semibold text-slate-700 whitespace-nowrap"
                      >
                        Location
                      </label>
                      <input
                        id="patcher-inventory-location-input"
                        type="text"
                        value={inventoryLocation}
                        onChange={(e) => setInventoryLocation(e.target.value)}
                        placeholder="Shop location"
                        className="w-40 sm:w-48 border-l border-slate-200 pl-2 text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                      />
                    </div>

                    <button
                      id="patcher-export-inventory-csv-btn"
                      type="button"
                      onClick={handleDownloadInventoryCsv}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-xs font-semibold text-amber-950 shadow-2xs hover:bg-amber-100/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <PackageCheck className="h-4 w-4 shrink-0 text-amber-700" />
                      Export Inventory-Only CSV
                      <span className="rounded-full bg-amber-100 border border-amber-200 px-1.5 py-0.5 font-data text-[11px] font-bold text-amber-900">
                        {diffResult.summary.stockChanged}
                      </span>
                    </button>
                  </div>

                  <span className="font-data text-[11px] text-amber-900/80">
                    Updated SKUs only • Raw string SKUs preserved
                  </span>
                </div>
              </div>
            ) : null}
          </section>

          {/* 6. Live Dry-Run Visual Diff Table */}
          <section className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            {/* Toolbar: Filter Pills + Search */}
            <div className="border-b border-slate-200 px-5 py-4 space-y-3">
              <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
                <div
                  role="tablist"
                  aria-label="Diff table filters"
                  className="flex flex-wrap items-center gap-2"
                >
                  {(
                    [
                      {
                        key: "changes",
                        id: "patcher-filter-changes",
                        label: "All Changes",
                        count: filterCounts.changes,
                        tone: "emerald",
                      },
                      {
                        key: "price_up",
                        id: "patcher-filter-price-up",
                        label: "Price Up",
                        count: filterCounts.price_up,
                        tone: "amber",
                      },
                      {
                        key: "price_down",
                        id: "patcher-filter-price-down",
                        label: "Price Down",
                        count: filterCounts.price_down,
                        tone: "emerald",
                      },
                      {
                        key: "out_of_stock",
                        id: "patcher-filter-out-of-stock",
                        label: "Out of Stock",
                        count: filterCounts.out_of_stock,
                        tone: "rose",
                      },
                      {
                        key: "new_skus",
                        id: "patcher-filter-new-skus",
                        label: "New SKUs",
                        count: filterCounts.new_skus,
                        tone: "sky",
                      },
                      {
                        key: "unmatched",
                        id: "patcher-filter-unmatched",
                        label: "Unmatched",
                        count: filterCounts.unmatched,
                        tone: "amber",
                      },
                      {
                        key: "all",
                        id: "patcher-filter-all",
                        label: "All Store Variants",
                        count: filterCounts.all,
                        tone: "slate",
                      },
                    ] as const
                  ).map((pill) => {
                    const isActive = activeFilter === pill.key;
                    let pillClasses =
                      "border-slate-200 bg-white text-slate-700 hover:bg-slate-50";
                    let badgeClasses = "bg-slate-100 text-slate-700";

                    if (isActive) {
                      pillClasses =
                        "border-slate-900 bg-slate-900 text-white shadow-xs";
                      badgeClasses = "bg-white/20 text-white";
                    } else if (pill.count > 0 && pill.tone === "rose") {
                      badgeClasses = "bg-rose-100 text-rose-800";
                    } else if (pill.count > 0 && pill.tone === "amber") {
                      badgeClasses = "bg-amber-100 text-amber-800";
                    } else if (pill.count > 0 && pill.tone === "sky") {
                      badgeClasses = "bg-sky-100 text-sky-800";
                    } else if (pill.count > 0 && pill.tone === "emerald") {
                      badgeClasses = "bg-emerald-100 text-emerald-800";
                    }

                    return (
                      <button
                        key={pill.key}
                        id={pill.id}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        onClick={() => {
                          setActiveFilter(pill.key);
                          setCurrentPage(0);
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${pillClasses}`}
                      >
                        <span>{pill.label}</span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 font-data text-[11px] font-bold leading-none ${badgeClasses}`}
                        >
                          {pill.count}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {diffResult.summary.invertedCompareAtCount > 0 ? (
                    <span
                      id="patcher-inverted-compare-at-pill"
                      role="status"
                      title="Non-blocking warning: Patched Variant Compare At Price is lower than Variant Price on these rows. Shopify hides sale pricing when Compare-at < Price. Export is still allowed."
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 whitespace-nowrap"
                    >
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                      {diffResult.summary.invertedCompareAtCount} inverted sale{" "}
                      {diffResult.summary.invertedCompareAtCount === 1
                        ? "price"
                        : "prices"}{" "}
                      (Compare-at &lt; Price)
                    </span>
                  ) : null}

                  {overrideCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        setOverrides({});
                        setEditingCell(null);
                        onNotify("Cleared all manual inline overrides");
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs font-semibold text-violet-800 hover:bg-violet-100 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      Reset {overrideCount} override
                      {overrideCount === 1 ? "" : "s"}
                    </button>
                  ) : null}

                  <div className="relative w-full sm:w-64">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      id="patcher-search-input"
                      type="text"
                      value={searchQuery}
                      onChange={(e) => {
                        setSearchQuery(e.target.value);
                        setCurrentPage(0);
                      }}
                      placeholder="Search SKU, product, or handle..."
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                    {searchQuery ? (
                      <button
                        type="button"
                        aria-label="Clear search"
                        onClick={() => {
                          setSearchQuery("");
                          setCurrentPage(0);
                        }}
                        className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            </div>

            {/* Table Body: Either New SKUs View OR Store Variant Diff View */}
            {activeFilter === "new_skus" ? (
              <div>
                {diffResult.newSkus.length > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-sky-200/80 bg-sky-50/50 px-5 py-3">
                    <p className="text-xs text-sky-950">
                      Found{" "}
                      <strong className="font-data">
                        {diffResult.newSkus.length}
                      </strong>{" "}
                      supplier SKU{diffResult.newSkus.length === 1 ? "" : "s"}{" "}
                      not currently in your Shopify catalog. Export them as CSV
                      or send them directly to Mode 2 to build new products.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleDownloadNewSkusCsv}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-sky-300 bg-white px-3 py-1.5 text-xs font-semibold text-sky-900 hover:bg-sky-50 transition-colors cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Export New SKUs CSV
                      </button>
                      {onOpenNewSkusInBuilder ? (
                        <button
                          type="button"
                          onClick={handleOpenInBuilder}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer"
                        >
                          <ArrowRight className="h-3.5 w-3.5" />
                          Open in Catalog Builder
                        </button>
                      ) : null}
                    </div>
                  </div>
                ) : null}

                <div className="overflow-x-auto data-scroll">
                  <table className="w-full border-collapse text-left text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                        <th className="whitespace-nowrap px-4 py-3">
                          Supplier SKU
                        </th>
                        <th className="whitespace-nowrap px-4 py-3">
                          Item Name
                        </th>
                        <th className="whitespace-nowrap px-4 py-3 text-right">
                          Supplier Price
                        </th>
                        <th className="whitespace-nowrap px-4 py-3 text-right">
                          Computed Price
                        </th>
                        <th className="whitespace-nowrap px-4 py-3 text-right">
                          Stock Qty
                        </th>
                        <th className="whitespace-nowrap px-4 py-3 text-right">
                          Cost
                        </th>
                        <th className="whitespace-nowrap px-4 py-3">
                          Cleaning Notes
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/80">
                      {visibleNewSkus.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="px-5 py-10 text-center text-sm text-slate-500"
                          >
                            {searchQuery
                              ? `No new supplier SKUs match "${searchQuery}".`
                              : "No new supplier SKUs found — every supplier SKU already matches your store catalog."}
                          </td>
                        </tr>
                      ) : (
                        visibleNewSkus.map((item) => (
                          <tr
                            key={`${item.supplierRowIndex}-${item.sku}`}
                            className="bg-white hover:bg-slate-50/80 transition-colors"
                          >
                            <td className="whitespace-nowrap px-4 py-3 align-top">
                              <div className="font-data text-xs font-semibold text-slate-900">
                                {item.sku}
                              </div>
                              <div className="font-data text-[11px] text-slate-400">
                                Supplier row {item.supplierRowIndex + 2}
                              </div>
                            </td>
                            <td className="min-w-[220px] px-4 py-3 align-top text-xs font-medium text-slate-900 leading-snug">
                              {item.title || "—"}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 align-top text-right font-data text-xs text-slate-600">
                              {item.rawPrice || "—"}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 align-top text-right font-data text-xs font-semibold text-emerald-700">
                              {item.computedPrice || "—"}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 align-top text-right font-data text-xs text-slate-800">
                              {item.rawQty || "—"}
                            </td>
                            <td className="whitespace-nowrap px-4 py-3 align-top text-right font-data text-xs text-slate-600">
                              {item.rawCost || "—"}
                            </td>
                            <td className="px-4 py-3 align-top">
                              {item.cleanedNotes.length > 0 ? (
                                <div className="flex flex-wrap gap-1.5">
                                  {item.cleanedNotes.map((note, idx) => (
                                    <span
                                      key={`${note}-${idx}`}
                                      title={note}
                                      className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-medium text-sky-800 whitespace-nowrap"
                                    >
                                      <Sparkles className="h-3 w-3 shrink-0 text-sky-600" />
                                      {formatCleaningPill(note)}
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                <span className="text-xs text-slate-400">
                                  Clean
                                </span>
                              )}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto data-scroll">
                <table className="w-full border-collapse text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      <th className="whitespace-nowrap px-4 py-3">SKU</th>
                      <th className="whitespace-nowrap px-4 py-3">
                        Product / Variant
                      </th>
                      <th className="whitespace-nowrap px-4 py-3">
                        Old Price → New Price
                      </th>
                      <th className="whitespace-nowrap px-4 py-3">
                        Old Qty → New Qty
                      </th>
                      <th className="whitespace-nowrap px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80">
                    {visibleStoreRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-5 py-10 text-center text-sm text-slate-500"
                        >
                          {searchQuery
                            ? `No rows match "${searchQuery}" under this filter.`
                            : "No rows match this filter."}
                        </td>
                      </tr>
                    ) : (
                      visibleStoreRows.map((row) => {
                        const rowOverride = overrides[row.rowIndex];
                        const hasPriceOverride =
                          rowOverride?.newPrice !== undefined;
                        const hasQtyOverride =
                          rowOverride?.newQty !== undefined;

                        const isEditingPrice =
                          editingCell?.rowIndex === row.rowIndex &&
                          editingCell.field === "price";
                        const isEditingQty =
                          editingCell?.rowIndex === row.rowIndex &&
                          editingCell.field === "qty";

                        const priceInputValue = isEditingPrice
                          ? editingCell.draft
                          : row.newPrice;
                        const qtyInputValue = isEditingQty
                          ? editingCell.draft
                          : row.newQty;

                        const canEditRow = row.sku.trim() !== "";
                        const compareAtChanged =
                          Boolean(diffResult.targetColumns.compareAtCol) &&
                          row.newCompareAt !== row.oldCompareAt;
                        const costChanged =
                          Boolean(
                            diffResult.targetColumns.costCol ||
                              diffResult.targetColumns.willAppendCostCol
                          ) && row.newCost !== row.oldCost;

                        return (
                          <tr
                            key={row.rowIndex}
                            className={`transition-colors ${
                              row.droppedToZero
                                ? "bg-rose-50/45 hover:bg-rose-50/80"
                                : row.hasManualOverride
                                  ? "bg-violet-50/30 hover:bg-violet-50/60"
                                  : "bg-white hover:bg-slate-50/80"
                            }`}
                          >
                            {/* SKU */}
                            <td className="whitespace-nowrap px-4 py-3 align-top">
                              <div className="font-data text-xs font-semibold text-slate-900">
                                {row.sku || "—"}
                              </div>
                              <div className="font-data text-[11px] text-slate-400 mt-0.5">
                                Row {row.rowIndex + 2}
                              </div>
                            </td>

                            {/* Product / Variant */}
                            <td className="min-w-[260px] px-4 py-3 align-top">
                              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                                <span className="text-xs font-semibold text-slate-900 leading-snug">
                                  {row.productTitle || "Untitled Product"}
                                </span>
                                {row.variantLabel ? (
                                  <span className="inline-flex items-center rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700 whitespace-nowrap">
                                    {row.variantLabel}
                                  </span>
                                ) : null}
                              </div>
                              {row.handle ? (
                                <div className="mt-0.5 font-data text-[11px] text-slate-500 break-all">
                                  {row.handle}
                                </div>
                              ) : null}
                              {row.cleanedNotes.length > 0 ? (
                                <div className="mt-1.5 flex flex-wrap gap-1.5">
                                  {row.cleanedNotes.map((note, idx) => (
                                    <span
                                      key={`${note}-${idx}`}
                                      title={note}
                                      className="inline-flex items-center gap-1 rounded-md border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-medium text-sky-800 whitespace-nowrap"
                                    >
                                      <Sparkles className="h-3 w-3 shrink-0 text-sky-600" />
                                      {formatCleaningPill(note)}
                                    </span>
                                  ))}
                                </div>
                              ) : null}
                            </td>

                            {/* Old Price -> New Price (inline editable) */}
                            <td className="whitespace-nowrap px-4 py-3 align-top">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`font-data text-xs ${
                                    row.priceChanged
                                      ? "line-through text-slate-400"
                                      : "text-slate-600"
                                  }`}
                                >
                                  {row.oldPrice || "—"}
                                </span>
                                <span
                                  className="text-slate-400 text-xs"
                                  aria-hidden="true"
                                >
                                  →
                                </span>
                                <input
                                  type="text"
                                  inputMode="decimal"
                                  disabled={!canEditRow}
                                  aria-label={`New price for SKU ${row.sku || `row ${row.rowIndex + 2}`}`}
                                  value={priceInputValue}
                                  onFocus={() =>
                                    setEditingCell({
                                      rowIndex: row.rowIndex,
                                      field: "price",
                                      draft:
                                        rowOverride?.newPrice ?? row.newPrice,
                                      previousOverride: rowOverride?.newPrice,
                                    })
                                  }
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setEditingCell((prev) => ({
                                      rowIndex: row.rowIndex,
                                      field: "price",
                                      draft: val,
                                      previousOverride:
                                        prev?.rowIndex === row.rowIndex &&
                                        prev.field === "price"
                                          ? prev.previousOverride
                                          : rowOverride?.newPrice,
                                    }));
                                    updateManualOverride(
                                      row.rowIndex,
                                      "price",
                                      val
                                    );
                                  }}
                                  onBlur={() => setEditingCell(null)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.currentTarget.blur();
                                    } else if (e.key === "Escape") {
                                      updateManualOverride(
                                        row.rowIndex,
                                        "price",
                                        editingCell?.previousOverride ?? ""
                                      );
                                      setEditingCell(null);
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  className={`w-24 rounded-md border px-2 py-1 font-data text-xs font-semibold text-right focus:outline-none focus:ring-2 transition-colors ${
                                    !canEditRow
                                      ? "border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed"
                                      : hasPriceOverride
                                        ? "border-violet-400 bg-violet-50/70 text-violet-950 focus:border-violet-500 focus:ring-violet-500/20"
                                        : row.priceChanged &&
                                            row.priceDirection === "up"
                                          ? "border-amber-300 bg-amber-50/60 text-amber-950 focus:border-emerald-500 focus:ring-emerald-500/20"
                                          : row.priceChanged &&
                                              row.priceDirection === "down"
                                            ? "border-emerald-300 bg-emerald-50/60 text-emerald-950 focus:border-emerald-500 focus:ring-emerald-500/20"
                                            : "border-slate-200 bg-white text-slate-900 focus:border-emerald-500 focus:ring-emerald-500/20"
                                  }`}
                                />

                                {row.priceChanged &&
                                row.priceDeltaPct !== null ? (
                                  <span
                                    className={`inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 font-data text-[11px] font-semibold ${
                                      row.priceDeltaPct > 0
                                        ? "border-amber-200 bg-amber-50 text-amber-800"
                                        : "border-emerald-200 bg-emerald-50 text-emerald-800"
                                    }`}
                                  >
                                    {row.priceDeltaPct > 0 ? (
                                      <TrendingUp className="h-3 w-3 shrink-0" />
                                    ) : (
                                      <TrendingDown className="h-3 w-3 shrink-0" />
                                    )}
                                    {row.priceDeltaPct > 0
                                      ? `+${row.priceDeltaPct}%`
                                      : `${row.priceDeltaPct}%`}
                                  </span>
                                ) : null}

                                {hasPriceOverride ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      resetFieldOverride(row.rowIndex, "price")
                                    }
                                    aria-label={`Reset price override for SKU ${row.sku}`}
                                    title={`Reset to calculated price (${row.computedPrice})`}
                                    className="inline-flex items-center justify-center rounded-md border border-violet-200 bg-white p-1 text-violet-700 hover:bg-violet-50 transition-colors cursor-pointer"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                  </button>
                                ) : null}
                              </div>

                              {compareAtChanged ||
                              costChanged ||
                              row.hasInvertedCompareAt ? (
                                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-data text-[11px] text-slate-500">
                                  {compareAtChanged ? (
                                    <span>
                                      Compare-at: {row.oldCompareAt || "—"} →{" "}
                                      <span className="font-semibold text-slate-700">
                                        {row.newCompareAt}
                                      </span>
                                    </span>
                                  ) : null}
                                  {costChanged ? (
                                    <span>
                                      Cost: {row.oldCost || "—"} →{" "}
                                      <span className="font-semibold text-slate-700">
                                        {row.newCost}
                                      </span>
                                    </span>
                                  ) : null}
                                  {row.hasInvertedCompareAt ? (
                                    <span
                                      title={`Non-blocking warning: Patched Variant Compare At Price (${row.newCompareAt}) is lower than Variant Price (${row.newPrice}).`}
                                      className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-sans text-[11px] font-semibold text-amber-800 whitespace-nowrap"
                                    >
                                      <AlertTriangle className="h-3 w-3 shrink-0 text-amber-600" />
                                      Compare-at ({row.newCompareAt}) &lt; Price
                                    </span>
                                  ) : null}
                                </div>
                              ) : null}
                            </td>

                            {/* Old Qty -> New Qty (inline editable) */}
                            <td className="whitespace-nowrap px-4 py-3 align-top">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`font-data text-xs ${
                                    row.stockChanged
                                      ? "line-through text-slate-400"
                                      : "text-slate-600"
                                  }`}
                                >
                                  {row.oldQty || "—"}
                                </span>
                                <span
                                  className="text-slate-400 text-xs"
                                  aria-hidden="true"
                                >
                                  →
                                </span>
                                <input
                                  type="text"
                                  inputMode="numeric"
                                  disabled={!canEditRow}
                                  aria-label={`New quantity for SKU ${row.sku || `row ${row.rowIndex + 2}`}`}
                                  value={qtyInputValue}
                                  onFocus={() =>
                                    setEditingCell({
                                      rowIndex: row.rowIndex,
                                      field: "qty",
                                      draft: rowOverride?.newQty ?? row.newQty,
                                      previousOverride: rowOverride?.newQty,
                                    })
                                  }
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setEditingCell((prev) => ({
                                      rowIndex: row.rowIndex,
                                      field: "qty",
                                      draft: val,
                                      previousOverride:
                                        prev?.rowIndex === row.rowIndex &&
                                        prev.field === "qty"
                                          ? prev.previousOverride
                                          : rowOverride?.newQty,
                                    }));
                                    updateManualOverride(
                                      row.rowIndex,
                                      "qty",
                                      val
                                    );
                                  }}
                                  onBlur={() => setEditingCell(null)}
                                  onKeyDown={(e) => {
                                    if (e.key === "Enter") {
                                      e.currentTarget.blur();
                                    } else if (e.key === "Escape") {
                                      updateManualOverride(
                                        row.rowIndex,
                                        "qty",
                                        editingCell?.previousOverride ?? ""
                                      );
                                      setEditingCell(null);
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  className={`w-20 rounded-md border px-2 py-1 font-data text-xs font-semibold text-right focus:outline-none focus:ring-2 transition-colors ${
                                    !canEditRow
                                      ? "border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed"
                                      : hasQtyOverride
                                        ? "border-violet-400 bg-violet-50/70 text-violet-950 focus:border-violet-500 focus:ring-violet-500/20"
                                        : row.droppedToZero
                                          ? "border-rose-300 bg-rose-50 text-rose-900 focus:border-rose-500 focus:ring-rose-500/20"
                                          : row.stockChanged
                                            ? "border-blue-300 bg-blue-50/50 text-blue-950 focus:border-emerald-500 focus:ring-emerald-500/20"
                                            : "border-slate-200 bg-white text-slate-900 focus:border-emerald-500 focus:ring-emerald-500/20"
                                  }`}
                                />

                                {row.droppedToZero ? (
                                  <span className="inline-flex items-center rounded-md border border-rose-200 bg-rose-100 px-1.5 py-0.5 font-data text-[11px] font-bold text-rose-800">
                                    → 0
                                  </span>
                                ) : null}

                                {hasQtyOverride ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      resetFieldOverride(row.rowIndex, "qty")
                                    }
                                    aria-label={`Reset quantity override for SKU ${row.sku}`}
                                    title={`Reset to calculated quantity (${row.computedQty})`}
                                    className="inline-flex items-center justify-center rounded-md border border-violet-200 bg-white p-1 text-violet-700 hover:bg-violet-50 transition-colors cursor-pointer"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                  </button>
                                ) : null}
                              </div>
                            </td>

                            {/* Status */}
                            <td className="whitespace-nowrap px-4 py-3 align-top">
                              {renderStatusBadge(row)}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Footer (shown only when rows exceed PAGE_SIZE) */}
            {totalPages > 1 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50/70 px-5 py-3 text-xs text-slate-600">
                <span className="font-data">
                  Showing {(pageStart + 1).toLocaleString()}–
                  {Math.min(pageStart + PAGE_SIZE, activeTotalCount).toLocaleString()}{" "}
                  of {activeTotalCount.toLocaleString()} rows
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={safePage <= 0}
                    onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Previous
                  </button>
                  <span className="font-data text-xs font-medium text-slate-700">
                    Page {safePage + 1} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages - 1}
                    onClick={() =>
                      setCurrentPage((p) => Math.min(totalPages - 1, p + 1))
                    }
                    className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        </>
      ) : null}
    </div>
  );
}
