"use client";

import React, { useCallback, useImperativeHandle, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  FileCheck2,
  Filter,
  MapPin,
  PackageCheck,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wand2,
  Wrench,
} from "lucide-react";
import {
  type ParsedSheet,
  downloadCsvFile,
  findHeaderIndex,
  serializeToCsv,
} from "@/lib/shopifySchema";
import {
  type CheckCategorySummary,
  type ValidationIssue,
  type ValidationIssueCode,
  applyValidatorFixes,
  auditShopifyCsv,
  exportInventoryCsvFromValidatedSheet,
} from "@/lib/validator";
import { getSampleMode3Sheet } from "@/lib/sampleData";
import { FileDropzone } from "@/components/FileDropzone";

export interface ValidatorWorkspaceHandle {
  loadSample: () => void;
}

export interface ValidatorWorkspaceProps {
  ref?: React.Ref<ValidatorWorkspaceHandle>;
  onNotify: (message: string) => void;
}

interface FixLogEntry {
  id: string;
  kind: "auto" | "manual";
  code: ValidationIssueCode;
  label: string;
  count: number;
  detail: string;
}

interface PreflightCheckPreview {
  code: ValidationIssueCode;
  label: string;
  summary: string;
  mode: "Auto-Fix" | "Manual Review" | "Hybrid";
}

const PREFLIGHT_CHECKS_PREVIEW: readonly PreflightCheckPreview[] = [
  {
    code: "NON_CONTIGUOUS_HANDLES",
    label: "Non-Contiguous Handles",
    summary: "Detects Excel-sorted rows that split a product's variants and stably regroups them.",
    mode: "Auto-Fix",
  },
  {
    code: "DIRTY_HANDLE",
    label: "Non-URL-Safe Handles",
    summary: "Slugifies Handles with spaces, uppercase, accents, or symbols while preserving multi-row grouping.",
    mode: "Auto-Fix",
  },
  {
    code: "SCIENTIFIC_NOTATION_BARCODE",
    label: "Scientific Notation Barcodes",
    summary: "Flags Excel-corrupted UPC/EAN barcodes (e.g. 8.01E+12) for inline manual repair.",
    mode: "Manual Review",
  },
  {
    code: "SMART_QUOTES",
    label: "Curly / Smart Quotes",
    summary: "Converts typographic curly quotes in titles, HTML bodies, and headers to ASCII quotes.",
    mode: "Auto-Fix",
  },
  {
    code: "EUROPEAN_DECIMAL_COMMA",
    label: "Price & Number Formatting",
    summary: "Normalizes comma decimals (39,95) and currency symbols ($199.00) to plain dot decimals.",
    mode: "Auto-Fix",
  },
  {
    code: "INVALID_INVENTORY_POLICY",
    label: "Invalid Inventory Policy",
    summary: "Fixes uppercase or invalid policies (DENY, backorder) to Shopify's lowercase deny or continue.",
    mode: "Auto-Fix",
  },
  {
    code: "BLANK_INVENTORY_QTY",
    label: "Invalid / Blank Inventory Qty",
    summary: "Fills blank or negative quantities with 0 and flags non-numeric text on Shopify-tracked rows.",
    mode: "Hybrid",
  },
  {
    code: "DUPLICATE_OPTION_COMBO",
    label: "Duplicate Option Combinations",
    summary: "Catches repeated Option1/Option2/Option3 tuples within a Handle for inline resolution.",
    mode: "Manual Review",
  },
  {
    code: "HEADER_ISSUE",
    label: "Header Formatting & Schema",
    summary: "Audits required Handle/Title columns, stray header whitespace, and official names.",
    mode: "Hybrid",
  },
  {
    code: "MALFORMED_IMAGE_URL",
    label: "Malformed Image URLs",
    summary: "Trims whitespace, prepends https:// to bare or protocol-relative URLs, and flags invalid image paths.",
    mode: "Hybrid",
  },
  {
    code: "INVALID_STATUS",
    label: "Invalid Product Status",
    summary: "Normalizes uppercase/alias statuses (Active, published) to active/draft/archived and flags unknown values.",
    mode: "Hybrid",
  },
  {
    code: "INVALID_FULFILLMENT_OR_BOOLEAN",
    label: "Fulfillment Service & Booleans",
    summary: "Auto-fixes invalid fulfillment services to manual and yes/no/1/0 booleans to TRUE or FALSE.",
    mode: "Hybrid",
  },
  {
    code: "BLANK_HANDLE",
    label: "Blank Handles",
    summary: "Flags rows with empty Handles; auto-slugifies from Title in 1 click or allows manual entry.",
    mode: "Hybrid",
  },
  {
    code: "MISSING_OPTION_VALUE",
    label: "Missing Option Values",
    summary: "Flags active variants missing a required Option1/2/3 Value defined on the product parent row.",
    mode: "Manual Review",
  },
  {
    code: "NEGATIVE_NUMERIC_VALUE",
    label: "Negative Prices & Weights",
    summary: "Catches negative Price, Compare-at, Cost, or Grams values before Shopify rejects the import.",
    mode: "Hybrid",
  },
  {
    code: "IMAGE_POSITION_ISSUE",
    label: "Orphan & Duplicate Image Positions",
    summary: "Clears orphan Image Position & Image Alt Text with blank Image Src and renumbers duplicate positions 1..N.",
    mode: "Auto-Fix",
  },
  {
    code: "NON_DIRECT_IMAGE_URL",
    label: "Non-Direct Image Links",
    summary: "Warns on Google Drive or Dropbox viewer links in Image Src that Shopify cannot fetch directly.",
    mode: "Manual Review",
  },
  {
    code: "UNSAFE_HTML_TAGS",
    label: "Script & Style HTML Blocks",
    summary: "Strips full <script>...</script> and <style>...</style> blocks (including inner text) from Body (HTML).",
    mode: "Auto-Fix",
  },
] as const;

const CATEGORY_LABELS: Readonly<Record<ValidationIssueCode, string>> = {
  NON_CONTIGUOUS_HANDLES: "Non-Contiguous Handles",
  BLANK_HANDLE: "Blank Handles",
  DIRTY_HANDLE: "Non-URL-Safe Handles",
  SCIENTIFIC_NOTATION_BARCODE: "Scientific Notation Barcodes",
  SMART_QUOTES: "Curly / Smart Quotes",
  UNSAFE_HTML_TAGS: "Script & Style HTML Blocks",
  EUROPEAN_DECIMAL_COMMA: "Price & Number Formatting",
  NEGATIVE_NUMERIC_VALUE: "Negative Prices & Weights",
  INVALID_INVENTORY_POLICY: "Invalid Inventory Policy",
  BLANK_INVENTORY_QTY: "Invalid / Blank Inventory Qty",
  MISSING_OPTION_VALUE: "Missing Option Values",
  DUPLICATE_OPTION_COMBO: "Duplicate Option Combinations",
  HEADER_ISSUE: "Header Formatting & Schema",
  MALFORMED_IMAGE_URL: "Malformed Image URLs",
  NON_DIRECT_IMAGE_URL: "Non-Direct Image Links",
  IMAGE_POSITION_ISSUE: "Orphan & Duplicate Image Positions",
  INVALID_STATUS: "Invalid Product Status",
  INVALID_FULFILLMENT_OR_BOOLEAN: "Fulfillment Service & Booleans",
};

function pluralize(count: number, singular: string, plural: string): string {
  return `${count.toLocaleString()} ${count === 1 ? singular : plural}`;
}

function formatRowNumbers(rowNumbers: readonly number[]): string {
  if (rowNumbers.length === 0) return "—";
  if (rowNumbers.length === 1) {
    return rowNumbers[0] === 1 ? "Row 1 (Header)" : `Row ${rowNumbers[0]}`;
  }
  if (rowNumbers.length <= 6) {
    return `Rows ${rowNumbers.join(", ")}`;
  }
  return `Rows ${rowNumbers.slice(0, 5).join(", ")} (+${rowNumbers.length - 5} more)`;
}

function formatDisplayValue(value: string | undefined): string {
  if (value === undefined || value === "") return "(blank)";
  return value;
}

function getEffectiveSuggestedValue(
  issue: ValidationIssue,
  defaultInventoryPolicy: "deny" | "continue"
): string | undefined {
  if (issue.code === "INVALID_INVENTORY_POLICY") {
    const lowerCurrent = (issue.currentValue ?? "").trim().toLowerCase();
    if (lowerCurrent === "deny" || lowerCurrent === "continue") {
      return lowerCurrent;
    }
    return defaultInventoryPolicy;
  }
  if (issue.code === "NON_CONTIGUOUS_HANDLES") {
    return "Regroup rows by Handle";
  }
  return issue.suggestedValue;
}

function getDraftKey(issue: ValidationIssue): string | null {
  if (issue.rowIndex !== undefined && issue.colIndex !== undefined) {
    return `cell:${issue.rowIndex}:${issue.colIndex}`;
  }
  if (issue.rowIndex === undefined && issue.colIndex !== undefined) {
    return `header:${issue.colIndex}`;
  }
  return null;
}

function getManualInputPlaceholder(issue: ValidationIssue): string {
  switch (issue.code) {
    case "SCIENTIFIC_NOTATION_BARCODE":
      return "Enter full barcode digits";
    case "DUPLICATE_OPTION_COMBO":
      return "Enter unique option value";
    case "MISSING_OPTION_VALUE":
      return "Enter required option value";
    case "BLANK_HANDLE":
      return "lowercase-product-handle";
    case "NEGATIVE_NUMERIC_VALUE":
      return "Enter non-negative number (e.g. 29.95)";
    case "MALFORMED_IMAGE_URL":
    case "NON_DIRECT_IMAGE_URL":
      return "https://cdn.example.com/image.jpg";
    case "BLANK_INVENTORY_QTY":
      return "Enter integer stock (e.g. 0)";
    case "INVALID_STATUS":
      return "active, draft, or archived";
    case "INVALID_FULFILLMENT_OR_BOOLEAN":
      return issue.columnName === "Variant Fulfillment Service"
        ? "manual"
        : "TRUE or FALSE";
    case "DIRTY_HANDLE":
      return "lowercase-url-handle";
    case "HEADER_ISSUE":
      return issue.suggestedValue
        ? `Suggested: ${issue.suggestedValue}`
        : "Enter official Shopify header";
    default:
      return "Enter corrected value";
  }
}

export function ValidatorWorkspace({ ref, onNotify }: ValidatorWorkspaceProps) {
  const [originalSheet, setOriginalSheet] = useState<ParsedSheet | null>(null);
  const [workingSheet, setWorkingSheet] = useState<ParsedSheet | null>(null);
  const [defaultInventoryPolicy, setDefaultInventoryPolicy] = useState<
    "deny" | "continue"
  >("deny");
  const [activeCategory, setActiveCategory] = useState<
    ValidationIssueCode | "ALL"
  >("ALL");
  const [issueScopeFilter, setIssueScopeFilter] = useState<
    "ALL" | "auto" | "manual"
  >("ALL");
  const [cumulativeFixedCount, setCumulativeFixedCount] = useState(0);
  const [fixLog, setFixLog] = useState<FixLogEntry[]>([]);
  const [isFixSummaryExpanded, setIsFixSummaryExpanded] = useState(true);
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const [hasModifiedSheet, setHasModifiedSheet] = useState(false);
  const [inventoryLocation, setInventoryLocation] = useState("Shop location");

  const report = useMemo(() => {
    if (!workingSheet) return null;
    return auditShopifyCsv(workingSheet);
  }, [workingSheet]);

  const originalReport = useMemo(() => {
    if (!originalSheet) return null;
    return auditShopifyCsv(originalSheet);
  }, [originalSheet]);

  const hasInventoryQtyColumn = useMemo(() => {
    if (!workingSheet) return false;
    return findHeaderIndex(workingSheet.headers, "Variant Inventory Qty") !== -1;
  }, [workingSheet]);

  const loadNewSheet = useCallback((nextSheet: ParsedSheet) => {
    setOriginalSheet(nextSheet);
    setWorkingSheet(nextSheet);
    setActiveCategory("ALL");
    setIssueScopeFilter("ALL");
    setCumulativeFixedCount(0);
    setFixLog([]);
    setIsFixSummaryExpanded(true);
    setDraftEdits({});
    setHasModifiedSheet(false);
  }, []);

  const handleSheetLoaded = useCallback(
    (nextSheet: ParsedSheet) => {
      loadNewSheet(nextSheet);
      const initial = auditShopifyCsv(nextSheet);
      if (initial.summary.totalIssues === 0) {
        onNotify(
          `Audited ${nextSheet.fileName} (${nextSheet.rows.length.toLocaleString()} rows) — all ${initial.summary.totalCategories} Shopify pre-flight checks passed.`
        );
      } else {
        onNotify(
          `Audited ${nextSheet.fileName}: found ${pluralize(initial.summary.errorCount, "blocking error", "blocking errors")} and ${pluralize(initial.summary.warningCount, "warning", "warnings")} (${initial.summary.autoFixableCount} auto-fixable).`
        );
      }
    },
    [loadNewSheet, onNotify]
  );

  const handleLoadSample = useCallback(() => {
    const sampleSheet = getSampleMode3Sheet();
    loadNewSheet(sampleSheet);
    const initial = auditShopifyCsv(sampleSheet);
    const failedChecks =
      initial.summary.totalCategories - initial.summary.passedCategories;
    onNotify(
      `Loaded broken sample CSV (${sampleSheet.fileName}) — detected ${pluralize(initial.summary.errorCount, "blocking error", "blocking errors")} and ${pluralize(initial.summary.warningCount, "warning", "warnings")} across ${pluralize(failedChecks, "check", "checks")}.`
    );
  }, [loadNewSheet, onNotify]);

  useImperativeHandle(
    ref,
    () => ({
      loadSample: handleLoadSample,
    }),
    [handleLoadSample]
  );

  const handleClearSheet = () => {
    setOriginalSheet(null);
    setWorkingSheet(null);
    setActiveCategory("ALL");
    setIssueScopeFilter("ALL");
    setCumulativeFixedCount(0);
    setFixLog([]);
    setDraftEdits({});
    setHasModifiedSheet(false);
    onNotify("Cleared CSV from Pre-Flight Validator.");
  };

  const handleResetToOriginal = () => {
    if (!originalSheet) return;
    setWorkingSheet(originalSheet);
    setActiveCategory("ALL");
    setIssueScopeFilter("ALL");
    setCumulativeFixedCount(0);
    setFixLog([]);
    setDraftEdits({});
    setHasModifiedSheet(false);
    onNotify(`Reset ${originalSheet.fileName} to its original uploaded CSV.`);
  };

  const handleAutoFixAll = () => {
    if (!workingSheet || !report || report.summary.autoFixableCount === 0) return;

    const result = applyValidatorFixes(workingSheet, {
      defaultInventoryPolicy,
    });
    const appliedTotal = result.appliedFixes.reduce((sum, f) => sum + f.count, 0);
    const fixedDelta =
      result.fixedIssueCount > 0 ? result.fixedIssueCount : appliedTotal;

    setWorkingSheet(result.fixedSheet);
    setHasModifiedSheet(true);
    setDraftEdits({});
    setCumulativeFixedCount((prev) => prev + fixedDelta);
    setIsFixSummaryExpanded(true);

    if (result.appliedFixes.length > 0) {
      setFixLog((prev) => {
        const baseSeq = prev.length;
        const entries: FixLogEntry[] = result.appliedFixes.map((item, idx) => ({
          id: `auto-all-${baseSeq + idx + 1}-${item.code}`,
          kind: "auto",
          code: item.code,
          label: item.label,
          count: item.count,
          detail:
            item.code === "INVALID_INVENTORY_POLICY"
              ? `Normalized ${pluralize(item.count, "invalid policy", "invalid policies")} to "${defaultInventoryPolicy}"`
              : item.code === "NON_CONTIGUOUS_HANDLES"
                ? `Regrouped ${pluralize(item.count, "split Handle", "split Handles")} into contiguous blocks`
                : `Auto-fixed ${pluralize(item.count, "issue", "issues")} in ${item.label}`,
        }));
        return [...prev, ...entries];
      });
    }

    if (result.afterReport.summary.readyForShopify) {
      onNotify(
        `Auto-fixed ${pluralize(fixedDelta, "issue", "issues")} — CSV passed pre-flight checks and is ready for Shopify Admin import.`
      );
    } else {
      onNotify(
        `Auto-fixed ${pluralize(fixedDelta, "issue", "issues")}. ${pluralize(result.afterReport.summary.manualCount, "manual warning", "manual warnings")} remaining for inline review.`
      );
    }
  };

  const handleAutoFixCategory = (category: CheckCategorySummary) => {
    if (!workingSheet || category.autoFixableCount === 0) return;

    const result = applyValidatorFixes(workingSheet, {
      categories: [category.code],
      defaultInventoryPolicy,
    });
    const appliedTotal = result.appliedFixes.reduce((sum, f) => sum + f.count, 0);
    const fixedDelta =
      result.fixedIssueCount > 0 ? result.fixedIssueCount : appliedTotal;

    setWorkingSheet(result.fixedSheet);
    setHasModifiedSheet(true);
    if (category.code === "NON_CONTIGUOUS_HANDLES") {
      setDraftEdits({});
    }
    setCumulativeFixedCount((prev) => prev + fixedDelta);
    setIsFixSummaryExpanded(true);

    if (fixedDelta > 0) {
      setFixLog((prev) => [
        ...prev,
        {
          id: `auto-cat-${prev.length + 1}-${category.code}`,
          kind: "auto",
          code: category.code,
          label: category.label,
          count: fixedDelta,
          detail:
            category.code === "INVALID_INVENTORY_POLICY"
              ? `Set ${pluralize(fixedDelta, "invalid policy", "invalid policies")} to "${defaultInventoryPolicy}"`
              : category.code === "NON_CONTIGUOUS_HANDLES"
                ? `Regrouped ${pluralize(fixedDelta, "split Handle", "split Handles")} contiguously`
                : `Auto-fixed ${pluralize(fixedDelta, "issue", "issues")} in ${category.label}`,
        },
      ]);
    }

    if (result.afterReport.summary.readyForShopify) {
      onNotify(
        `Auto-fixed ${pluralize(fixedDelta, "issue", "issues")} in ${category.label} — CSV is now ready for Shopify Admin import.`
      );
    } else {
      onNotify(
        `Auto-fixed ${pluralize(fixedDelta, "issue", "issues")} in ${category.label}.`
      );
    }
  };

  const handleAutoFixSingleIssue = (issue: ValidationIssue) => {
    if (!workingSheet || !issue.autoFixable) return;

    // 1. Row-regrouping fix
    if (issue.code === "NON_CONTIGUOUS_HANDLES") {
      const result = applyValidatorFixes(workingSheet, {
        categories: ["NON_CONTIGUOUS_HANDLES"],
        defaultInventoryPolicy,
      });
      const fixedDelta = Math.max(1, result.fixedIssueCount);
      setWorkingSheet(result.fixedSheet);
      setHasModifiedSheet(true);
      setDraftEdits({});
      setCumulativeFixedCount((prev) => prev + fixedDelta);
      setIsFixSummaryExpanded(true);
      setFixLog((prev) => [
        ...prev,
        {
          id: `auto-one-${prev.length + 1}-${issue.code}`,
          kind: "auto",
          code: issue.code,
          label: CATEGORY_LABELS[issue.code],
          count: fixedDelta,
          detail: `Regrouped Handle "${issue.handle ?? ""}" rows into one contiguous block`,
        },
      ]);
      onNotify(
        `Regrouped rows by Handle — resolved ${pluralize(fixedDelta, "non-contiguous Handle issue", "non-contiguous Handle issues")}.`
      );
      return;
    }

    // 1b. Multi-row Handle slugification fix (preserves grouping across all matching rows)
    if (
      issue.code === "DIRTY_HANDLE" &&
      issue.colIndex !== undefined &&
      issue.suggestedValue !== undefined
    ) {
      const targetColIndex = issue.colIndex;
      const targetSlug = issue.suggestedValue;
      const cellEdits = issue.rowNumbers
        .map((csvRow) => csvRow - 2)
        .filter((rowIdx) => rowIdx >= 0 && rowIdx < workingSheet.rows.length)
        .map((rowIndex) => ({
          rowIndex,
          colIndex: targetColIndex,
          value: targetSlug,
        }));

      const result = applyValidatorFixes(workingSheet, {
        categories: [],
        cellEdits,
      });
      const fixedDelta = Math.max(1, result.fixedIssueCount);
      setWorkingSheet(result.fixedSheet);
      setHasModifiedSheet(true);
      setCumulativeFixedCount((prev) => prev + fixedDelta);
      setIsFixSummaryExpanded(true);
      setFixLog((prev) => [
        ...prev,
        {
          id: `auto-one-${prev.length + 1}-${issue.code}`,
          kind: "auto",
          code: issue.code,
          label: CATEGORY_LABELS[issue.code],
          count: fixedDelta,
          detail: `Slugified Handle "${formatDisplayValue(issue.currentValue)}" → "${targetSlug}" across ${pluralize(cellEdits.length, "row", "rows")}`,
        },
      ]);
      onNotify(
        `Slugified Handle "${formatDisplayValue(issue.currentValue)}" to "${targetSlug}" across ${pluralize(cellEdits.length, "row", "rows")}.`
      );
      return;
    }

    // 1c. Per-Handle duplicate Image Position renumbering (1..N)
    if (
      issue.code === "IMAGE_POSITION_ISSUE" &&
      issue.rowIndex === undefined &&
      issue.colIndex !== undefined &&
      issue.handle
    ) {
      const targetHandleKey = issue.handle.trim().toLowerCase();
      const handleCol = findHeaderIndex(workingSheet.headers, "Handle");
      const imageSrcCol = findHeaderIndex(workingSheet.headers, "Image Src");
      const imagePosCol = issue.colIndex;

      if (handleCol !== -1 && imageSrcCol !== -1) {
        const matchingRows: number[] = [];
        for (let r = 0; r < workingSheet.rows.length; r++) {
          const h = (workingSheet.rows[r][handleCol] ?? "").trim().toLowerCase();
          const src = (workingSheet.rows[r][imageSrcCol] ?? "").trim();
          if (h === targetHandleKey && src !== "") {
            matchingRows.push(r);
          }
        }
        const cellEdits = matchingRows.map((rowIndex, idx) => ({
          rowIndex,
          colIndex: imagePosCol,
          value: String(idx + 1),
        }));
        const result = applyValidatorFixes(workingSheet, {
          categories: [],
          cellEdits,
        });
        const fixedDelta = Math.max(1, result.fixedIssueCount);
        setWorkingSheet(result.fixedSheet);
        setHasModifiedSheet(true);
        setCumulativeFixedCount((prev) => prev + fixedDelta);
        setIsFixSummaryExpanded(true);
        setFixLog((prev) => [
          ...prev,
          {
            id: `auto-one-${prev.length + 1}-${issue.code}`,
            kind: "auto",
            code: issue.code,
            label: CATEGORY_LABELS[issue.code],
            count: fixedDelta,
            detail: `Renumbered ${pluralize(cellEdits.length, "image row", "image rows")} sequentially (1–${cellEdits.length}) on "${issue.handle}"`,
          },
        ]);
        onNotify(
          `Renumbered Image Positions 1–${cellEdits.length} on Handle "${issue.handle}".`
        );
        return;
      }
    }

    // 1d. Single-row orphan Image Position / Image Alt Text clear (clears both columns on that row)
    if (issue.code === "IMAGE_POSITION_ISSUE" && issue.rowIndex !== undefined) {
      const targetRowIndex = issue.rowIndex;
      const imagePosCol = findHeaderIndex(workingSheet.headers, "Image Position");
      const imageAltCol = findHeaderIndex(workingSheet.headers, "Image Alt Text");
      const cellEdits: { rowIndex: number; colIndex: number; value: string }[] = [];
      if (imagePosCol !== -1) {
        cellEdits.push({ rowIndex: targetRowIndex, colIndex: imagePosCol, value: "" });
      }
      if (imageAltCol !== -1) {
        cellEdits.push({ rowIndex: targetRowIndex, colIndex: imageAltCol, value: "" });
      }

      if (cellEdits.length > 0) {
        const result = applyValidatorFixes(workingSheet, {
          categories: [],
          cellEdits,
        });
        const fixedDelta = Math.max(1, result.fixedIssueCount);
        setWorkingSheet(result.fixedSheet);
        setHasModifiedSheet(true);
        setCumulativeFixedCount((prev) => prev + fixedDelta);
        setIsFixSummaryExpanded(true);
        setFixLog((prev) => [
          ...prev,
          {
            id: `auto-one-${prev.length + 1}-${issue.code}`,
            kind: "auto",
            code: issue.code,
            label: CATEGORY_LABELS[issue.code],
            count: fixedDelta,
            detail: `Row ${targetRowIndex + 2} · Cleared orphan Image Position & Image Alt Text`,
          },
        ]);
        onNotify(
          `Cleared orphan Image Position & Image Alt Text on Row ${targetRowIndex + 2}.`
        );
        return;
      }
    }

    // 2. Header-level auto-fix (whitespace or smart quotes in header, or legacy Compare-at Price)
    if (
      issue.rowIndex === undefined &&
      issue.colIndex !== undefined &&
      issue.suggestedValue !== undefined
    ) {
      const targetColIndex = issue.colIndex;
      const targetSuggestedValue = issue.suggestedValue;
      const before = auditShopifyCsv(workingSheet);
      const nextHeaders = [...workingSheet.headers];
      nextHeaders[targetColIndex] = targetSuggestedValue;
      const nextSheet: ParsedSheet = {
        ...workingSheet,
        headers: nextHeaders,
      };
      const after = auditShopifyCsv(nextSheet);
      const fixedDelta = Math.max(
        1,
        before.summary.totalIssues - after.summary.totalIssues
      );

      setWorkingSheet(nextSheet);
      setHasModifiedSheet(true);
      setCumulativeFixedCount((prev) => prev + fixedDelta);
      setIsFixSummaryExpanded(true);
      setFixLog((prev) => [
        ...prev,
        {
          id: `auto-one-${prev.length + 1}-${issue.code}`,
          kind: "auto",
          code: issue.code,
          label: CATEGORY_LABELS[issue.code],
          count: fixedDelta,
          detail: `Header column ${targetColIndex + 1}: "${formatDisplayValue(issue.currentValue)}" → "${targetSuggestedValue}"`,
        },
      ]);
      onNotify(
        `Fixed header column ${targetColIndex + 1} to "${targetSuggestedValue}".`
      );
      return;
    }

    // 3. Single cell auto-fix
    if (issue.rowIndex !== undefined && issue.colIndex !== undefined) {
      const targetRowIndex = issue.rowIndex;
      const targetColIndex = issue.colIndex;
      const targetValue =
        getEffectiveSuggestedValue(issue, defaultInventoryPolicy) ?? "";
      const result = applyValidatorFixes(workingSheet, {
        categories: [],
        cellEdits: [
          {
            rowIndex: targetRowIndex,
            colIndex: targetColIndex,
            value: targetValue,
          },
        ],
      });
      const fixedDelta = Math.max(1, result.fixedIssueCount);
      const cellKey = `cell:${targetRowIndex}:${targetColIndex}`;

      setWorkingSheet(result.fixedSheet);
      setHasModifiedSheet(true);
      setDraftEdits((prev) => {
        if (!(cellKey in prev)) return prev;
        const copy = { ...prev };
        delete copy[cellKey];
        return copy;
      });
      setCumulativeFixedCount((prev) => prev + fixedDelta);
      setIsFixSummaryExpanded(true);
      setFixLog((prev) => [
        ...prev,
        {
          id: `auto-one-${prev.length + 1}-${issue.code}`,
          kind: "auto",
          code: issue.code,
          label: CATEGORY_LABELS[issue.code],
          count: fixedDelta,
          detail: `Row ${targetRowIndex + 2} · ${issue.columnName ?? `Column ${targetColIndex + 1}`}: "${formatDisplayValue(issue.currentValue)}" → "${formatDisplayValue(targetValue)}"`,
        },
      ]);

      if (result.afterReport.summary.readyForShopify) {
        onNotify(
          `Auto-fixed Row ${targetRowIndex + 2} (${issue.columnName ?? "cell"}) — CSV is now ready for Shopify Admin import.`
        );
      } else {
        onNotify(
          `Auto-fixed Row ${targetRowIndex + 2} (${issue.columnName ?? "cell"}) to "${formatDisplayValue(targetValue)}".`
        );
      }
    }
  };

  const handleDraftChange = (key: string, value: string) => {
    setDraftEdits((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const handleApplyManualFix = (issue: ValidationIssue) => {
    if (!workingSheet) return;
    const key = getDraftKey(issue);
    if (!key) return;

    const currentRaw = issue.currentValue ?? "";
    const defaultInputValue =
      issue.rowIndex === undefined && issue.suggestedValue
        ? issue.suggestedValue
        : currentRaw;
    const nextValue = draftEdits[key] ?? defaultInputValue;

    if (nextValue === currentRaw) {
      onNotify("Edit the value first before clicking Apply.");
      return;
    }

    // Data cell manual inline fix
    if (issue.rowIndex !== undefined && issue.colIndex !== undefined) {
      const targetRowIndex = issue.rowIndex;
      const targetColIndex = issue.colIndex;
      const result = applyValidatorFixes(workingSheet, {
        categories: [],
        cellEdits: [
          {
            rowIndex: targetRowIndex,
            colIndex: targetColIndex,
            value: nextValue,
          },
        ],
      });
      const fixedDelta = Math.max(
        0,
        result.beforeReport.summary.totalIssues -
          result.afterReport.summary.totalIssues
      );

      setWorkingSheet(result.fixedSheet);
      setHasModifiedSheet(true);
      setDraftEdits((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });

      if (fixedDelta > 0) {
        setCumulativeFixedCount((prev) => prev + fixedDelta);
        setIsFixSummaryExpanded(true);
        setFixLog((prev) => [
          ...prev,
          {
            id: `manual-${prev.length + 1}-${issue.code}`,
            kind: "manual",
            code: issue.code,
            label: CATEGORY_LABELS[issue.code],
            count: fixedDelta,
            detail: `Row ${targetRowIndex + 2} · ${issue.columnName ?? `Column ${targetColIndex + 1}`}: "${formatDisplayValue(currentRaw)}" → "${formatDisplayValue(nextValue)}"`,
          },
        ]);

        if (result.afterReport.summary.readyForShopify) {
          onNotify(
            `Applied manual fix on Row ${targetRowIndex + 2} (${issue.columnName ?? "cell"}) — all blocking errors cleared and ready for Shopify Admin import.`
          );
        } else {
          onNotify(
            `Applied manual fix on Row ${targetRowIndex + 2} (${issue.columnName ?? "cell"}) — resolved ${pluralize(fixedDelta, "issue", "issues")}.`
          );
        }
      } else {
        onNotify(
          `Updated Row ${targetRowIndex + 2} (${issue.columnName ?? "cell"}) to "${formatDisplayValue(nextValue)}", but validation still flags this cell.`
        );
      }
      return;
    }

    // Manual header rename fix
    if (issue.rowIndex === undefined && issue.colIndex !== undefined) {
      const targetColIndex = issue.colIndex;
      const before = auditShopifyCsv(workingSheet);
      const nextHeaders = [...workingSheet.headers];
      nextHeaders[targetColIndex] = nextValue;
      const nextSheet: ParsedSheet = {
        ...workingSheet,
        headers: nextHeaders,
      };
      const after = auditShopifyCsv(nextSheet);
      const fixedDelta = Math.max(
        0,
        before.summary.totalIssues - after.summary.totalIssues
      );

      setWorkingSheet(nextSheet);
      setHasModifiedSheet(true);
      setDraftEdits((prev) => {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      });

      if (fixedDelta > 0) {
        setCumulativeFixedCount((prev) => prev + fixedDelta);
        setIsFixSummaryExpanded(true);
        setFixLog((prev) => [
          ...prev,
          {
            id: `manual-${prev.length + 1}-${issue.code}`,
            kind: "manual",
            code: issue.code,
            label: CATEGORY_LABELS[issue.code],
            count: fixedDelta,
            detail: `Renamed header column ${targetColIndex + 1}: "${formatDisplayValue(currentRaw)}" → "${formatDisplayValue(nextValue)}"`,
          },
        ]);
        onNotify(
          `Renamed header column ${targetColIndex + 1} to "${nextValue}" — resolved ${pluralize(fixedDelta, "issue", "issues")}.`
        );
      } else {
        onNotify(
          `Renamed header column ${targetColIndex + 1} to "${nextValue}", but header validation still flags it.`
        );
      }
    }
  };

  const handleDownloadFixedCsv = () => {
    if (!workingSheet || !report) return;
    const csv = serializeToCsv(workingSheet.headers, workingSheet.rows);
    const targetFileName = "skupatch-fixed.csv";
    downloadCsvFile(csv, targetFileName);
    onNotify(
      `Downloaded ${targetFileName} (${pluralize(cumulativeFixedCount, "issue", "issues")} fixed, ${pluralize(report.summary.manualCount, "manual warning", "manual warnings")} remaining).`
    );
  };

  const handleDownloadInventoryCsv = () => {
    if (!workingSheet) return;
    const location = inventoryLocation.trim() || "Shop location";
    const { csv, rowCount } = exportInventoryCsvFromValidatedSheet(
      workingSheet,
      location
    );
    if (rowCount === 0) {
      onNotify(
        "No rows with valid integer Variant Inventory Qty found to export. Fix inventory quantities first."
      );
      return;
    }
    const targetFileName = "skupatch-inventory.csv";
    downloadCsvFile(csv, targetFileName);
    onNotify(
      `Exported ${pluralize(rowCount, "variant inventory row", "variant inventory rows")} for "${location}" to ${targetFileName}.`
    );
  };

  const handleToggleCategoryFilter = (code: ValidationIssueCode) => {
    setActiveCategory((prev) => (prev === code ? "ALL" : code));
  };

  const filteredIssues = useMemo(() => {
    if (!report) return [];
    return report.issues.filter((issue) => {
      if (activeCategory !== "ALL" && issue.code !== activeCategory) {
        return false;
      }
      if (issueScopeFilter === "auto" && !issue.autoFixable) {
        return false;
      }
      if (issueScopeFilter === "manual" && issue.autoFixable) {
        return false;
      }
      return true;
    });
  }, [report, activeCategory, issueScopeFilter]);

  const aggregatedAutoFixes = useMemo(() => {
    const map = new Map<
      ValidationIssueCode,
      { code: ValidationIssueCode; label: string; count: number }
    >();
    for (const entry of fixLog) {
      if (entry.kind !== "auto") continue;
      const existing = map.get(entry.code);
      if (existing) {
        existing.count += entry.count;
      } else {
        map.set(entry.code, {
          code: entry.code,
          label: entry.label,
          count: entry.count,
        });
      }
    }
    return Array.from(map.values());
  }, [fixLog]);

  const manualFixEntries = useMemo(
    () => fixLog.filter((entry) => entry.kind === "manual"),
    [fixLog]
  );

  const manualFixedCount = useMemo(
    () => manualFixEntries.reduce((sum, entry) => sum + entry.count, 0),
    [manualFixEntries]
  );

  const autoFixedCount = useMemo(
    () => aggregatedAutoFixes.reduce((sum, entry) => sum + entry.count, 0),
    [aggregatedAutoFixes]
  );

  return (
    <div className="w-full min-w-0 space-y-5">
      {/* 1. Upload Header & Dropzone */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-50 border border-emerald-200/80 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                <ShieldCheck className="h-3.5 w-3.5" />
                Mode 3
              </span>
              <h2 className="text-lg font-semibold tracking-tight text-slate-900">
                CSV Pre-Flight Validator &amp; Auto-Fixer
              </h2>
            </div>
            <p className="text-sm text-slate-600 leading-relaxed max-w-3xl">
              Audit any Shopify product CSV before uploading to Shopify Admin —
              catches Excel-broken row grouping, scientific-notation barcodes,
              smart quotes, European decimal commas, invalid inventory policies,
              blank tracked quantities, duplicate option combos, header bugs, and
              malformed image URLs.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2.5">
            <button
              id="validator-load-sample-btn"
              type="button"
              onClick={handleLoadSample}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 transition-colors cursor-pointer"
            >
              <Sparkles className="h-4 w-4 shrink-0" />
              Load Broken Sample CSV
            </button>
          </div>
        </div>

        <div className="mt-5">
          <FileDropzone
            id="validator-upload"
            badge="Pre-Flight Audit"
            label="Upload Shopify Product CSV"
            sublabel="Drop any Shopify product export or Excel-edited CSV to run all 18 pre-flight checks locally in your browser."
            accept=".csv,text/csv"
            acceptHint=".csv (UTF-8)"
            sheet={workingSheet}
            onSheetLoaded={handleSheetLoaded}
            onClear={handleClearSheet}
          />
        </div>
      </section>

      {/* Empty State: 18 Pre-Flight Checks Preview */}
      {!workingSheet || !report ? (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                18 Automated Shopify Import Pre-Flight Checks
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Upload a Shopify CSV above or load the broken Excel-edited sample
                to test 1-click auto-fixing and inline manual repair.
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              100% Browser-Local Audit
            </span>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
            {PREFLIGHT_CHECKS_PREVIEW.map((check) => (
              <div
                key={check.code}
                className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-xs font-semibold text-slate-900">
                    {check.label}
                  </h4>
                  <span
                    className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                      check.mode === "Auto-Fix"
                        ? "bg-emerald-50 text-emerald-700 border border-emerald-200/70"
                        : check.mode === "Manual Review"
                          ? "bg-amber-50 text-amber-800 border border-amber-200/70"
                          : "bg-slate-100 text-slate-700 border border-slate-200"
                    }`}
                  >
                    {check.mode}
                  </span>
                </div>
                <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                  {check.summary}
                </p>
              </div>
            ))}
          </div>
        </section>
      ) : (
        <>
          {/* 2. Pre-Flight Health Banner, KPIs & Action Bar */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs space-y-5">
            {/* Prominent Readiness Banner */}
            {report.summary.readyForShopify ? (
              <div
                role="status"
                className="flex flex-col gap-3 rounded-xl border border-emerald-200 bg-emerald-50/80 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-600 text-white shadow-xs">
                    <ShieldCheck className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-base font-semibold text-emerald-950">
                      Pre-Flight Check Passed — Ready for Shopify Admin Import
                    </h3>
                    <p className="mt-0.5 text-xs sm:text-sm text-emerald-800">
                      {report.summary.warningCount > 0 ? (
                        <>
                          Zero blocking errors across{" "}
                          <span className="font-data font-semibold">
                            {report.summary.totalRows.toLocaleString()}
                          </span>{" "}
                          rows •{" "}
                          <span className="font-data font-semibold">
                            {pluralize(
                              report.summary.warningCount,
                              "non-blocking warning",
                              "non-blocking warnings"
                            )}
                          </span>{" "}
                          remaining.
                        </>
                      ) : (
                        <>
                          All{" "}
                          <span className="font-data font-semibold">
                            {report.summary.passedCategories} /{" "}
                            {report.summary.totalCategories}
                          </span>{" "}
                          Shopify CSV checks passed across{" "}
                          <span className="font-data font-semibold">
                            {report.summary.totalRows.toLocaleString()}
                          </span>{" "}
                          rows with zero errors or warnings.
                        </>
                      )}
                    </p>
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 self-start sm:self-center rounded-full bg-emerald-600 px-3 py-1 text-xs font-semibold text-white">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Shopify Ready
                </span>
              </div>
            ) : (
              <div
                role="alert"
                className="flex flex-col gap-3 rounded-xl border border-rose-200 bg-rose-50/80 p-4 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-600 text-white shadow-xs">
                    <ShieldAlert className="h-5 w-5" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-base font-semibold text-rose-950">
                      Shopify Import Blocked — Pre-Flight Issues Detected
                    </h3>
                    <p className="mt-0.5 text-xs sm:text-sm text-rose-900 leading-relaxed">
                      <span className="font-data font-semibold">
                        {pluralize(
                          report.summary.errorCount,
                          "blocking error",
                          "blocking errors"
                        )}
                      </span>{" "}
                      •{" "}
                      <span className="font-data font-semibold">
                        {pluralize(
                          report.summary.warningCount,
                          "warning",
                          "warnings"
                        )}
                      </span>{" "}
                      •{" "}
                      <span className="font-data font-semibold text-emerald-800">
                        {report.summary.autoFixableCount.toLocaleString()}{" "}
                        auto-fixable in 1 click
                      </span>{" "}
                      •{" "}
                      <span className="font-data font-semibold text-amber-900">
                        {report.summary.manualCount.toLocaleString()}{" "}
                        {report.summary.manualCount === 1
                          ? "requires"
                          : "require"}{" "}
                        manual review
                      </span>
                    </p>
                  </div>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 self-start sm:self-center rounded-full bg-rose-100 border border-rose-300 px-3 py-1 text-xs font-semibold text-rose-800">
                  <AlertCircle className="h-3.5 w-3.5" />
                  Action Required
                </span>
              </div>
            )}

            {/* Multi-Location Store Notice (when Variant Inventory Qty column is present) */}
            {hasInventoryQtyColumn ? (
              <div
                id="validator-multilocation-notice"
                role="note"
                className="rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3.5 space-y-3 text-amber-950"
              >
                <div className="flex items-start gap-2.5 text-xs sm:text-sm">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
                  <p className="leading-relaxed">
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
                        htmlFor="validator-inventory-location-input"
                        className="text-xs font-semibold text-slate-700 whitespace-nowrap"
                      >
                        Location
                      </label>
                      <input
                        id="validator-inventory-location-input"
                        type="text"
                        value={inventoryLocation}
                        onChange={(e) => setInventoryLocation(e.target.value)}
                        placeholder="Shop location"
                        className="w-40 sm:w-48 border-l border-slate-200 pl-2 text-xs font-medium text-slate-900 placeholder:text-slate-400 focus:outline-none"
                      />
                    </div>

                    <button
                      id="validator-export-inventory-csv-btn"
                      type="button"
                      onClick={handleDownloadInventoryCsv}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3.5 py-2 text-xs font-semibold text-amber-950 shadow-2xs hover:bg-amber-100/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-1 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <PackageCheck className="h-4 w-4 shrink-0 text-amber-700" />
                      Export Inventory-Only CSV
                    </button>
                  </div>

                  <span className="font-data text-[11px] text-amber-900/80">
                    Products &gt; Inventory format • Raw string SKUs preserved
                  </span>
                </div>
              </div>
            ) : null}

            {/* 4 Summary KPI Cards */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {/* KPI 1: Checks Passed */}
              <div
                className={`rounded-xl border p-4 transition-colors ${
                  report.summary.passedCategories ===
                  report.summary.totalCategories
                    ? "border-emerald-200 bg-emerald-50/60"
                    : "border-slate-200 bg-slate-50/70"
                }`}
              >
                <p className="text-xs font-medium text-slate-600">
                  Checks Passed
                </p>
                <p
                  className={`mt-1.5 font-data text-2xl font-bold tracking-tight ${
                    report.summary.passedCategories ===
                    report.summary.totalCategories
                      ? "text-emerald-700"
                      : "text-slate-900"
                  }`}
                >
                  {report.summary.passedCategories} /{" "}
                  {report.summary.totalCategories}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {report.summary.passedCategories ===
                  report.summary.totalCategories
                    ? `All ${report.summary.totalCategories} audit rules clean`
                    : `${pluralize(
                        report.summary.totalCategories -
                          report.summary.passedCategories,
                        "check",
                        "checks"
                      )} need attention`}
                </p>
              </div>

              {/* KPI 2: Auto-Fixable Issues */}
              <div
                className={`rounded-xl border p-4 transition-colors ${
                  report.summary.autoFixableCount === 0
                    ? "border-emerald-200 bg-emerald-50/60"
                    : "border-amber-200 bg-amber-50/60"
                }`}
              >
                <p className="text-xs font-medium text-slate-600">
                  Auto-Fixable Issues
                </p>
                <p
                  className={`mt-1.5 font-data text-2xl font-bold tracking-tight ${
                    report.summary.autoFixableCount === 0
                      ? "text-emerald-700"
                      : "text-amber-700"
                  }`}
                >
                  {report.summary.autoFixableCount.toLocaleString()}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {report.summary.autoFixableCount === 0
                    ? "No auto-fixable issues left"
                    : "Resolvable in 1 click"}
                </p>
              </div>

              {/* KPI 3: Manual Warnings Remaining */}
              <div
                className={`rounded-xl border p-4 transition-colors ${
                  report.summary.manualCount > 0
                    ? "border-rose-200 bg-rose-50/60"
                    : "border-emerald-200 bg-emerald-50/60"
                }`}
              >
                <p className="text-xs font-medium text-slate-600">
                  Manual Warnings Remaining
                </p>
                <p
                  className={`mt-1.5 font-data text-2xl font-bold tracking-tight ${
                    report.summary.manualCount > 0
                      ? "text-rose-700"
                      : "text-emerald-700"
                  }`}
                >
                  {report.summary.manualCount.toLocaleString()}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {report.summary.manualCount > 0
                    ? "Editable inline in table below"
                    : "All manual checks resolved"}
                </p>
              </div>

              {/* KPI 4: Issues Fixed So Far */}
              <div
                className={`rounded-xl border p-4 transition-colors ${
                  cumulativeFixedCount > 0
                    ? "border-emerald-200 bg-emerald-50/60"
                    : "border-slate-200 bg-slate-50/70"
                }`}
              >
                <p className="text-xs font-medium text-slate-600">
                  Issues Fixed So Far
                </p>
                <p
                  className={`mt-1.5 font-data text-2xl font-bold tracking-tight ${
                    cumulativeFixedCount > 0
                      ? "text-emerald-700"
                      : "text-slate-900"
                  }`}
                >
                  {cumulativeFixedCount.toLocaleString()}
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  {cumulativeFixedCount > 0
                    ? `${autoFixedCount} auto • ${manualFixedCount} manual`
                    : "Applied since loading CSV"}
                </p>
              </div>
            </div>

            {/* Action Bar */}
            <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 xl:flex-row xl:items-center xl:justify-between">
              <div className="flex flex-wrap items-center gap-3">
                {/* Default Inventory Policy Selector */}
                <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                  <label
                    htmlFor="validator-policy-select"
                    className="text-xs font-semibold text-slate-700 whitespace-nowrap"
                  >
                    Default Inventory Policy:
                  </label>
                  <select
                    id="validator-policy-select"
                    value={defaultInventoryPolicy}
                    onChange={(e) =>
                      setDefaultInventoryPolicy(
                        e.target.value === "continue" ? "continue" : "deny"
                      )
                    }
                    className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-data text-xs font-semibold text-slate-900 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 cursor-pointer"
                  >
                    <option value="deny">deny</option>
                    <option value="continue">continue</option>
                  </select>
                </div>

                {/* Primary 1-Click Auto-Fix All Button */}
                <button
                  id="validator-autofix-all-btn"
                  type="button"
                  disabled={report.summary.autoFixableCount === 0}
                  onClick={handleAutoFixAll}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 disabled:bg-slate-200 disabled:text-slate-500 disabled:shadow-none disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <Wand2 className="h-4 w-4 shrink-0" />
                  Auto-Fix All Fixable Issues (
                  {report.summary.autoFixableCount.toLocaleString()})
                </button>

                {/* Reset to Original CSV Button */}
                {hasModifiedSheet ? (
                  <button
                    id="validator-reset-btn"
                    type="button"
                    onClick={handleResetToOriginal}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 hover:text-slate-900 transition-colors cursor-pointer"
                  >
                    <RotateCcw className="h-3.5 w-3.5 shrink-0" />
                    Reset to Original CSV
                  </button>
                ) : null}
              </div>

              {/* Download CTA + Sub-Summary */}
              <div className="flex flex-col items-start gap-1.5 xl:items-end">
                <button
                  id="validator-download-csv-btn"
                  type="button"
                  onClick={handleDownloadFixedCsv}
                  className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold shadow-xs transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 focus-visible:ring-offset-2 ${
                    report.summary.readyForShopify
                      ? "bg-emerald-600 text-white hover:bg-emerald-700"
                      : "bg-slate-900 text-white hover:bg-slate-800"
                  }`}
                >
                  <Download className="h-4 w-4 shrink-0" />
                  Download Clean Fixed CSV
                </button>
                <p className="text-xs text-slate-600 font-data">
                  <span className="font-semibold text-emerald-700">
                    {cumulativeFixedCount} fixed
                  </span>
                  {" • "}
                  <span
                    className={
                      report.summary.manualCount > 0
                        ? "font-semibold text-rose-700"
                        : "font-semibold text-emerald-700"
                    }
                  >
                    {report.summary.manualCount} manual{" "}
                    {report.summary.manualCount === 1 ? "warning" : "warnings"}{" "}
                    remaining
                  </span>
                  {report.summary.autoFixableCount > 0 ? (
                    <>
                      {" • "}
                      <span className="font-semibold text-amber-700">
                        {report.summary.autoFixableCount} auto-fixable left
                      </span>
                    </>
                  ) : null}
                </p>
              </div>
            </div>
          </section>

          {/* Collapsible Applied Fixes Summary Banner */}
          {hasModifiedSheet && (cumulativeFixedCount > 0 || fixLog.length > 0) ? (
            <section className="rounded-2xl border border-emerald-200 bg-white shadow-xs overflow-hidden">
              <button
                type="button"
                onClick={() => setIsFixSummaryExpanded((prev) => !prev)}
                aria-expanded={isFixSummaryExpanded}
                className="flex w-full flex-wrap items-center justify-between gap-3 bg-emerald-50/60 px-5 py-3.5 text-left hover:bg-emerald-50 transition-colors cursor-pointer"
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <FileCheck2 className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span className="text-sm font-semibold text-slate-900">
                    Applied Fixes Summary
                  </span>
                  <span className="inline-flex items-center rounded-md bg-emerald-100 border border-emerald-200 px-2 py-0.5 font-data text-xs font-semibold text-emerald-800">
                    {pluralize(cumulativeFixedCount, "issue", "issues")} fixed
                  </span>
                  <span
                    className={`inline-flex items-center rounded-md border px-2 py-0.5 font-data text-xs font-semibold ${
                      report.summary.manualCount > 0
                        ? "bg-rose-50 border-rose-200 text-rose-800"
                        : "bg-emerald-100 border-emerald-200 text-emerald-800"
                    }`}
                  >
                    {pluralize(
                      report.summary.manualCount,
                      "manual warning",
                      "manual warnings"
                    )}{" "}
                    remaining
                  </span>
                  {originalReport ? (
                    <span className="text-xs text-slate-600 font-data">
                      ({originalReport.summary.totalIssues} initial →{" "}
                      {report.summary.totalIssues} active)
                    </span>
                  ) : null}
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                  {isFixSummaryExpanded ? "Hide details" : "Show details"}
                  {isFixSummaryExpanded ? (
                    <ChevronUp className="h-4 w-4" />
                  ) : (
                    <ChevronDown className="h-4 w-4" />
                  )}
                </span>
              </button>

              {isFixSummaryExpanded ? (
                <div className="grid grid-cols-1 gap-4 border-t border-emerald-100 p-5 lg:grid-cols-2">
                  {/* Left: Issues Fixed Breakdown */}
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-emerald-800">
                      Fixes Applied ({cumulativeFixedCount})
                    </h4>
                    <div className="space-y-2">
                      {aggregatedAutoFixes.map((item) => (
                        <div
                          key={item.code}
                          className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200/70 bg-emerald-50/40 px-3 py-2 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                            <span className="font-medium text-slate-800">
                              {item.label}
                            </span>
                            <span className="rounded bg-white border border-emerald-200 px-1.5 py-0.5 text-[11px] font-medium text-emerald-700">
                              Auto-Fix
                            </span>
                          </div>
                          <span className="font-data font-semibold text-emerald-800 shrink-0">
                            +{item.count} fixed
                          </span>
                        </div>
                      ))}

                      {manualFixEntries.map((entry) => (
                        <div
                          key={entry.id}
                          className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs"
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <Wrench className="h-3.5 w-3.5 text-emerald-600 shrink-0 mt-0.5" />
                            <div className="min-w-0">
                              <span className="font-semibold text-slate-800">
                                {entry.label}
                              </span>
                              <p className="mt-0.5 font-data text-[11px] text-slate-600 break-words">
                                {entry.detail}
                              </p>
                            </div>
                          </div>
                          <span className="font-data font-semibold text-emerald-700 shrink-0">
                            +{entry.count} manual
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Right: Pre-Export Contrast */}
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-3">
                    <div>
                      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                        Before Export Status
                      </h4>
                      {report.summary.manualCount > 0 ? (
                        <p className="mt-1.5 text-xs text-slate-700 leading-relaxed">
                          <span className="font-semibold text-rose-700">
                            {pluralize(
                              report.summary.manualCount,
                              "manual warning",
                              "manual warnings"
                            )}
                          </span>{" "}
                          cannot be guessed automatically (such as Excel-truncated
                          scientific-notation barcodes or colliding variant option
                          combos). Resolve them inline in the table below before
                          downloading{" "}
                          <span className="font-data font-semibold text-slate-900">
                            skupatch-fixed.csv
                          </span>
                          .
                        </p>
                      ) : report.summary.autoFixableCount > 0 ? (
                        <p className="mt-1.5 text-xs text-slate-700 leading-relaxed">
                          Zero manual warnings left, and{" "}
                          <span className="font-semibold text-amber-800">
                            {pluralize(
                              report.summary.autoFixableCount,
                              "auto-fixable issue",
                              "auto-fixable issues"
                            )}
                          </span>{" "}
                          still remain. Click{" "}
                          <span className="font-semibold text-slate-900">
                            Auto-Fix All
                          </span>{" "}
                          for a completely clean Shopify import file.
                        </p>
                      ) : (
                        <p className="mt-1.5 text-xs text-emerald-800 leading-relaxed">
                          All auto-fixable and manual issues have been resolved!{" "}
                          <span className="font-data font-semibold">
                            skupatch-fixed.csv
                          </span>{" "}
                          passes all {report.summary.totalCategories} Shopify
                          pre-flight checks cleanly.
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {report.summary.manualCount > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveCategory("ALL");
                            setIssueScopeFilter("manual");
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100 transition-colors cursor-pointer"
                        >
                          <Filter className="h-3.5 w-3.5" />
                          Filter to {report.summary.manualCount} Manual{" "}
                          {report.summary.manualCount === 1
                            ? "Warning"
                            : "Warnings"}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={handleDownloadFixedCsv}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" />
                        Download skupatch-fixed.csv
                      </button>
                    </div>
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {/* 3. 10-Check Audit Matrix */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  {report.summary.totalCategories}-Check Shopify Pre-Flight Matrix
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Click any check card to filter the detailed issues table below,
                  or trigger 1-click auto-fixes per check.
                </p>
              </div>
              {activeCategory !== "ALL" ? (
                <button
                  type="button"
                  onClick={() => setActiveCategory("ALL")}
                  className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
                >
                  Showing: {CATEGORY_LABELS[activeCategory]} — Clear filter
                </button>
              ) : null}
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
              {report.categories.map((category) => {
                const isSelected = activeCategory === category.code;
                const isPass = category.status === "pass";
                const isFail = category.status === "fail";

                return (
                  <div
                    key={category.code}
                    className={`flex flex-col justify-between rounded-xl border p-4 transition-all ${
                      isSelected
                        ? "border-emerald-500 bg-emerald-50/40 ring-2 ring-emerald-500/20"
                        : isPass
                          ? "border-emerald-200/80 bg-white hover:border-emerald-300"
                          : isFail
                            ? "border-rose-200 bg-rose-50/30 hover:border-rose-300"
                            : "border-amber-200 bg-amber-50/30 hover:border-amber-300"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleCategoryFilter(category.code)}
                      aria-pressed={isSelected}
                      className="flex flex-1 flex-col text-left focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded-lg cursor-pointer"
                    >
                      <div className="flex w-full items-start justify-between gap-2">
                        <h4 className="text-sm font-semibold text-slate-900 leading-snug">
                          {category.label}
                        </h4>

                        {isPass ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-100 border border-emerald-200 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            Pass
                          </span>
                        ) : isFail ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-rose-100 border border-rose-200 px-2.5 py-0.5 font-data text-xs font-semibold text-rose-800">
                            <AlertCircle className="h-3.5 w-3.5" />
                            {pluralize(category.issueCount, "issue", "issues")}
                          </span>
                        ) : (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-100 border border-amber-200 px-2.5 py-0.5 font-data text-xs font-semibold text-amber-900">
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {pluralize(category.issueCount, "issue", "issues")}
                          </span>
                        )}
                      </div>

                      <p className="mt-1.5 text-xs text-slate-600 leading-relaxed">
                        {category.description}
                      </p>
                    </button>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2.5">
                      <div className="flex flex-wrap items-center gap-1.5 text-xs">
                        {isPass ? (
                          <span className="font-medium text-emerald-700">
                            0 issues detected
                          </span>
                        ) : (
                          <>
                            {category.autoFixableCount > 0 ? (
                              <span className="font-data font-medium text-emerald-700">
                                {category.autoFixableCount} auto-fix
                              </span>
                            ) : null}
                            {category.autoFixableCount > 0 &&
                            category.manualCount > 0 ? (
                              <span className="text-slate-300">•</span>
                            ) : null}
                            {category.manualCount > 0 ? (
                              <span className="font-data font-medium text-rose-700">
                                {category.manualCount} manual
                              </span>
                            ) : null}
                          </>
                        )}
                        {isSelected ? (
                          <span className="rounded bg-emerald-600 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white">
                            Filtered
                          </span>
                        ) : null}
                      </div>

                      {category.autoFixableCount > 0 ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAutoFixCategory(category);
                          }}
                          className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer"
                          aria-label={`Fix ${category.label}`}
                        >
                          <Wand2 className="h-3 w-3" />
                          Fix
                        </button>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* 4. Detailed Issues Table & Inline Manual Fixer */}
          <section className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Detailed Issues &amp; Inline Manual Fixer
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Auto-fix issues individually or edit manual errors (like
                  Excel-corrupted barcodes or duplicate option values) directly
                  in place.
                </p>
              </div>

              {/* Filter Pills */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setActiveCategory("ALL");
                    setIssueScopeFilter("ALL");
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    activeCategory === "ALL" && issueScopeFilter === "ALL"
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  All Issues ({report.summary.totalIssues.toLocaleString()})
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setIssueScopeFilter((prev) =>
                      prev === "auto" ? "ALL" : "auto"
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    issueScopeFilter === "auto"
                      ? "border-emerald-600 bg-emerald-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  Auto-Fixable ({report.summary.autoFixableCount.toLocaleString()}
                  )
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setIssueScopeFilter((prev) =>
                      prev === "manual" ? "ALL" : "manual"
                    )
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    issueScopeFilter === "manual"
                      ? "border-rose-600 bg-rose-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  Manual Review ({report.summary.manualCount.toLocaleString()})
                </button>

                {activeCategory !== "ALL" ? (
                  <button
                    type="button"
                    onClick={() => setActiveCategory("ALL")}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 transition-colors cursor-pointer"
                  >
                    {CATEGORY_LABELS[activeCategory]} ×
                  </button>
                ) : null}
              </div>
            </div>

            {report.issues.length === 0 ? (
              <div className="p-8 text-center">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600">
                  <CheckCircle2 className="h-6 w-6" />
                </div>
                <h4 className="mt-3 text-base font-semibold text-slate-900">
                  All {report.summary.totalCategories} Shopify Pre-Flight Checks Passed
                </h4>
                <p className="mt-1 text-sm text-slate-600 max-w-lg mx-auto">
                  Zero blocking errors and zero warnings across{" "}
                  <span className="font-data font-semibold text-slate-900">
                    {report.summary.totalRows.toLocaleString()}
                  </span>{" "}
                  rows. Your CSV is ready for Shopify Admin import.
                </p>
                <div className="mt-4 flex justify-center">
                  <button
                    type="button"
                    onClick={handleDownloadFixedCsv}
                    className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-emerald-700 transition-colors cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    Download skupatch-fixed.csv
                  </button>
                </div>
              </div>
            ) : filteredIssues.length === 0 ? (
              <div className="p-8 text-center">
                <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-600">
                  <CheckCircle2 className="h-5 w-5" />
                </div>
                <h4 className="mt-3 text-sm font-semibold text-slate-900">
                  No matching issues under current filter
                </h4>
                <p className="mt-1 text-xs text-slate-600">
                  {activeCategory !== "ALL"
                    ? `${CATEGORY_LABELS[activeCategory]} has 0 matching issues.`
                    : "There are no issues in this scope."}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveCategory("ALL");
                    setIssueScopeFilter("ALL");
                  }}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                >
                  Show All {report.summary.totalIssues} Issues
                </button>
              </div>
            ) : (
              <div className="w-full overflow-x-auto data-scroll">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/90 text-xs font-semibold uppercase tracking-wider text-slate-600">
                      <th className="px-4 py-3 whitespace-nowrap">
                        Severity / Type
                      </th>
                      <th className="px-4 py-3 whitespace-nowrap">
                        CSV Row(s)
                      </th>
                      <th className="px-4 py-3 whitespace-nowrap">
                        Field / Handle
                      </th>
                      <th className="px-4 py-3 whitespace-nowrap">
                        Issue Details
                      </th>
                      <th className="px-4 py-3 whitespace-nowrap">
                        Current → Fix / Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/80 text-sm">
                    {filteredIssues.map((issue) => {
                      const suggested = getEffectiveSuggestedValue(
                        issue,
                        defaultInventoryPolicy
                      );
                      const draftKey = getDraftKey(issue);
                      const isEditableCell =
                        !issue.autoFixable &&
                        issue.rowIndex !== undefined &&
                        issue.colIndex !== undefined &&
                        draftKey !== null;
                      const isEditableHeader =
                        !issue.autoFixable &&
                        issue.rowIndex === undefined &&
                        issue.colIndex !== undefined &&
                        draftKey !== null;

                      const defaultDraft = isEditableHeader
                        ? (issue.suggestedValue ?? issue.currentValue ?? "")
                        : (issue.currentValue ?? "");
                      const inputValue =
                        draftKey !== null
                          ? (draftEdits[draftKey] ?? defaultDraft)
                          : "";
                      const targetCsvRow =
                        issue.rowIndex !== undefined
                          ? issue.rowIndex + 2
                          : issue.rowNumbers[0] ?? 1;

                      return (
                        <tr
                          key={issue.id}
                          className="hover:bg-slate-50/70 transition-colors align-top"
                        >
                          {/* Column 1: Severity / Type */}
                          <td className="px-4 py-3.5 min-w-[175px]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {issue.severity === "error" ? (
                                <span className="inline-flex items-center gap-1 rounded-md bg-rose-100 border border-rose-200 px-2 py-0.5 text-xs font-semibold text-rose-800">
                                  <AlertCircle className="h-3 w-3 shrink-0" />
                                  Error
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-md bg-amber-100 border border-amber-200 px-2 py-0.5 text-xs font-semibold text-amber-900">
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  Warning
                                </span>
                              )}

                              {issue.autoFixable ? (
                                <span className="inline-flex items-center rounded-md bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                                  Auto-Fix
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-md bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                                  Manual
                                </span>
                              )}
                            </div>
                            <p className="mt-1.5 text-xs font-semibold text-slate-800 leading-snug">
                              {CATEGORY_LABELS[issue.code]}
                            </p>
                          </td>

                          {/* Column 2: CSV Row(s) */}
                          <td className="px-4 py-3.5 min-w-[125px]">
                            <span className="font-data text-xs font-semibold text-slate-900 block">
                              {formatRowNumbers(issue.rowNumbers)}
                            </span>
                            {issue.code === "DUPLICATE_OPTION_COMBO" &&
                            issue.rowIndex !== undefined ? (
                              <span className="mt-1 inline-block rounded bg-amber-50 border border-amber-200/80 px-1.5 py-0.5 font-data text-[11px] font-medium text-amber-900">
                                Target: Row {issue.rowIndex + 2}
                              </span>
                            ) : null}
                          </td>

                          {/* Column 3: Field / Handle */}
                          <td className="px-4 py-3.5 min-w-[170px]">
                            <div className="space-y-1.5">
                              {issue.columnName ? (
                                <span className="inline-block rounded-md border border-slate-200 bg-slate-100 px-2 py-0.5 font-data text-xs font-semibold text-slate-800 break-words">
                                  {issue.columnName}
                                </span>
                              ) : (
                                <span className="text-xs text-slate-400">
                                  —
                                </span>
                              )}
                              {issue.handle ? (
                                <div className="text-xs text-slate-600 break-all">
                                  <span className="text-[11px] font-medium text-slate-500">
                                    Handle:{" "}
                                  </span>
                                  <span className="font-data font-medium text-slate-800">
                                    {issue.handle}
                                  </span>
                                </div>
                              ) : null}
                            </div>
                          </td>

                          {/* Column 4: Issue Details */}
                          <td className="px-4 py-3.5 min-w-[260px]">
                            <p className="text-sm font-semibold text-slate-900 leading-snug break-words">
                              {issue.title}
                            </p>
                            <p className="mt-1 text-xs text-slate-600 leading-relaxed break-words">
                              {issue.description}
                            </p>
                          </td>

                          {/* Column 5: Current → Fix / Action */}
                          <td className="px-4 py-3.5 min-w-[300px]">
                            {issue.autoFixable ? (
                              <div className="space-y-2">
                                <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/80 p-2">
                                  <span className="rounded bg-rose-50 border border-rose-200/80 px-2 py-0.5 font-data text-xs text-rose-800 break-all">
                                    {formatDisplayValue(issue.currentValue)}
                                  </span>
                                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                                  <span className="rounded bg-emerald-50 border border-emerald-200/80 px-2 py-0.5 font-data text-xs font-semibold text-emerald-800 break-all">
                                    {formatDisplayValue(suggested)}
                                  </span>
                                </div>

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleAutoFixSingleIssue(issue)
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer"
                                >
                                  <Wand2 className="h-3.5 w-3.5" />
                                  Auto-Fix
                                </button>
                              </div>
                            ) : isEditableCell || isEditableHeader ? (
                              <div className="space-y-2">
                                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                  <span className="text-slate-500 font-medium">
                                    Current:
                                  </span>
                                  <span className="rounded bg-rose-50 border border-rose-200/80 px-2 py-0.5 font-data text-xs font-medium text-rose-800 break-all">
                                    {formatDisplayValue(issue.currentValue)}
                                  </span>
                                </div>

                                {isEditableHeader && issue.suggestedValue ? (
                                  <p className="text-[11px] text-emerald-800 font-medium">
                                    Suggested official header:{" "}
                                    <span className="font-data font-semibold">
                                      {issue.suggestedValue}
                                    </span>
                                  </p>
                                ) : null}

                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    handleApplyManualFix(issue);
                                  }}
                                  className="flex items-center gap-2"
                                >
                                  <input
                                    type="text"
                                    value={inputValue}
                                    onChange={(e) => {
                                      if (draftKey !== null) {
                                        handleDraftChange(
                                          draftKey,
                                          e.target.value
                                        );
                                      }
                                    }}
                                    placeholder={getManualInputPlaceholder(
                                      issue
                                    )}
                                    aria-label={
                                      isEditableCell
                                        ? `Fix value for row ${targetCsvRow} ${issue.columnName ?? "cell"}`
                                        : `Fix header for column ${(issue.colIndex ?? 0) + 1}`
                                    }
                                    className="w-full min-w-[160px] flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-data text-xs text-slate-900 placeholder:text-slate-400 focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                                  />
                                  <button
                                    type="submit"
                                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 transition-colors cursor-pointer"
                                  >
                                    <Check className="h-3.5 w-3.5" />
                                    Apply
                                  </button>
                                </form>
                              </div>
                            ) : (
                              <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900 leading-relaxed">
                                Add required{" "}
                                <span className="font-data font-semibold">
                                  {issue.columnName ?? "column"}
                                </span>{" "}
                                column to your source CSV before uploading to
                                Shopify Admin.
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
