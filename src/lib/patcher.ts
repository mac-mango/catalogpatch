import {
  ParsedSheet,
  SHOPIFY_LOCKED_HEADERS,
  findExactHeaderIndex,
  findHeaderIndex,
  formatPrice,
  formatQuantity,
  hasSmartQuotes,
  normalizeMatchKey,
  parseFlexibleNumber,
  replaceSmartQuotes,
  serializeToCsv,
} from "./shopifySchema";

export interface PatcherMapping {
  storeMatchCol: string;
  supplierMatchCol: string;
  normalizeMatchKey: boolean;
  supplierPriceCol: string;
  supplierCompareAtCol: string;
  supplierQtyCol: string;
  supplierCostCol: string;
}

export interface PricingRules {
  mode: "direct" | "markup";
  markupType: "multiplier" | "margin";
  multiplier: number;
  marginPercent: number;
  rounding: "none" | "99" | "95" | "whole";
  autoCompareAt: boolean;
  autoCompareAtPercent: number;
  zeroUnmatchedInventory: boolean;
}

export const DEFAULT_PRICING_RULES: PricingRules = {
  mode: "direct",
  markupType: "multiplier",
  multiplier: 2.2,
  marginPercent: 50,
  rounding: "none",
  autoCompareAt: false,
  autoCompareAtPercent: 20,
  zeroUnmatchedInventory: false,
};

export interface SupplierPreset {
  id: string;
  name: string;
  savedAt: string;
  mapping: PatcherMapping;
  rules: PricingRules;
}

export interface ManualOverride {
  newPrice?: string;
  newQty?: string;
}

export type DiffStatus =
  | "price_up"
  | "price_down"
  | "stock_changed"
  | "price_and_stock"
  | "out_of_stock"
  | "unmatched"
  | "unchanged";

export interface PatchDiffRow {
  rowIndex: number;
  handle: string;
  sku: string;
  matchKey: string;
  productTitle: string;
  variantLabel: string;
  oldPrice: string;
  newPrice: string;
  computedPrice: string;
  priceDeltaPct: number | null;
  priceDirection: "up" | "down" | "same";
  oldCompareAt: string;
  newCompareAt: string;
  oldQty: string;
  newQty: string;
  computedQty: string;
  oldCost: string;
  newCost: string;
  matched: boolean;
  priceChanged: boolean;
  stockChanged: boolean;
  droppedToZero: boolean;
  hasManualOverride: boolean;
  hasInvertedCompareAt: boolean;
  status: DiffStatus;
  cleanedNotes: string[];
}

export interface NewSupplierSkuRow {
  supplierRowIndex: number;
  sku: string;
  title: string;
  rawPrice: string;
  computedPrice: string;
  rawQty: string;
  rawCost: string;
  cleanedNotes: string[];
}

export interface PatchDiffSummary {
  totalStoreRows: number;
  variantRows: number;
  imageOnlyRows: number;
  matchedCount: number;
  pricesChanged: number;
  priceUpCount: number;
  priceDownCount: number;
  stockChanged: number;
  droppedToZero: number;
  newSupplierSkus: number;
  unmatchedStoreSkus: number;
  totalChangedRows: number;
  cleanedValuesCount: number;
  invertedCompareAtCount: number;
  duplicateSupplierSkus: string[];
}

export interface PatchDiffResult {
  rows: PatchDiffRow[];
  newSkus: NewSupplierSkuRow[];
  summary: PatchDiffSummary;
  mapping: PatcherMapping;
  rules: PricingRules;
  targetColumns: {
    priceCol: string;
    compareAtCol: string;
    qtyCol: string;
    costCol: string;
    willAppendCostCol: boolean;
  };
}

export const SHOPIFY_IMAGE_STRIP_HEADERS = [
  "Image Src",
  "Image Position",
  "Image Alt Text",
  "Variant Image",
] as const;

export const SHOPIFY_INVENTORY_CSV_HEADERS = [
  "Handle",
  "Title",
  "Option1 Name",
  "Option1 Value",
  "Option2 Name",
  "Option2 Value",
  "Option3 Name",
  "Option3 Value",
  "SKU",
  "HS Code",
  "COO",
  "Location",
  "Bin name",
  "Incoming (not editable)",
  "Unavailable (not editable)",
  "Committed (not editable)",
  "Available (not editable)",
  "On hand (current)",
  "On hand (new)",
] as const;

export interface SafePatchExportOptions {
  /**
   * When true, exclude Image Src, Image Position, Image Alt Text, and Variant Image
   * columns and drop pure image-only rows so Shopify does not reprocess or duplicate
   * media URLs on overwrite.
   */
  stripImageColumns?: boolean;
}

const IMAGE_STRIP_HEADER_SET = new Set(
  SHOPIFY_IMAGE_STRIP_HEADERS.map((h) => h.toLowerCase())
);

export function isImageColumnHeader(header: string): boolean {
  return IMAGE_STRIP_HEADER_SET.has(header.trim().toLowerCase());
}

const PRESETS_STORAGE_KEY = "catalogpatch_supplier_presets_v1";

function findMatchingHeader(
  headers: string[],
  aliases: string[],
  exclude: ReadonlySet<string> = new Set(),
  substringKeywords: string[] = []
): string {
  for (const alias of aliases) {
    const idx = findHeaderIndex(headers, alias);
    if (idx !== -1 && !exclude.has(headers[idx])) {
      return headers[idx];
    }
  }

  for (const keyword of substringKeywords) {
    const lowerKw = keyword.toLowerCase();
    const found = headers.find(
      (h) => !exclude.has(h) && h.trim().toLowerCase().includes(lowerKw)
    );
    if (found) return found;
  }

  return "";
}

function resolveHeaderIndex(headers: string[], colName: string): number {
  if (!colName) return -1;
  const exact = findExactHeaderIndex(headers, colName);
  if (exact !== -1) return exact;
  return findHeaderIndex(headers, colName);
}

function detectStoreTargetColumns(storeSheet: ParsedSheet): {
  priceCol: string;
  compareAtCol: string;
  qtyCol: string;
  costCol: string;
} {
  const { headers } = storeSheet;
  const priceCol = findMatchingHeader(headers, ["Variant Price", "Price"]);
  const compareAtCol = findMatchingHeader(headers, [
    "Variant Compare At Price",
    "Variant Compare-at Price",
    "Compare At Price",
    "Compare-at Price",
  ]);
  const qtyCol = findMatchingHeader(headers, [
    "Variant Inventory Qty",
    "Inventory Qty",
    "Available",
    "Stock Qty",
    "Qty",
  ]);
  const costCol = findMatchingHeader(headers, [
    "Cost per item",
    "Variant Cost",
    "Cost",
  ]);

  return { priceCol, compareAtCol, qtyCol, costCol };
}

/**
 * Automatically detect likely SKU/Barcode match columns and updatable supplier fields.
 */
export function autoDetectPatcherMapping(
  storeSheet: ParsedSheet,
  supplierSheet: ParsedSheet
): PatcherMapping {
  const storeHeaders = storeSheet.headers;
  const supplierHeaders = supplierSheet.headers;

  const storeMatchCol =
    findMatchingHeader(
      storeHeaders,
      ["Variant SKU", "SKU", "Variant Barcode", "Barcode"],
      new Set(),
      ["sku", "barcode"]
    ) ||
    storeHeaders[0] ||
    "";

  const isStoreBarcode = /barcode|upc|ean|gtin/i.test(storeMatchCol);
  const supplierMatchAliases = isStoreBarcode
    ? [
        "Variant Barcode",
        "Barcode",
        "UPC",
        "EAN",
        "GTIN",
        "Supplier SKU",
        "Variant SKU",
        "SKU",
        "Item Code",
      ]
    : [
        "Supplier SKU",
        "Variant SKU",
        "SKU",
        "Item SKU",
        "Product SKU",
        "Item Code",
        "Part Number",
        "Model Number",
        "Variant Barcode",
        "Barcode",
        "UPC",
        "EAN",
        "GTIN",
      ];

  const supplierMatchCol =
    findMatchingHeader(
      supplierHeaders,
      supplierMatchAliases,
      new Set(),
      isStoreBarcode ? ["barcode", "upc", "ean", "sku"] : ["sku", "item code", "barcode"]
    ) ||
    supplierHeaders[0] ||
    "";

  const usedSupplierCols = new Set<string>();
  if (supplierMatchCol) usedSupplierCols.add(supplierMatchCol);

  const priceExcludeForSubstring = (header: string): boolean =>
    /compare|was\s+price|old\s+price|prev|original\s+price|cost|cogs/i.test(
      header
    );

  // Pass 1: Explicit Price / Retail / MSRP headers (exact aliases, then substring excluding compare-at & cost)
  let supplierPriceCol = findMatchingHeader(
    supplierHeaders,
    [
      "New Price",
      "Updated Price",
      "Unit Price",
      "Variant Price",
      "Price",
      "Retail Price",
      "Selling Price",
      "Sale Price",
      "MSRP",
      "List Price",
      "MAP Price",
      "MAP",
      "Wholesale Price",
      "Dealer Price",
    ],
    usedSupplierCols
  );

  if (!supplierPriceCol) {
    const priceKeywords = [
      "new price",
      "unit price",
      "retail price",
      "selling price",
      "sale price",
      "price",
      "msrp",
      "retail",
    ];
    for (const kw of priceKeywords) {
      const found = supplierHeaders.find(
        (h) =>
          !usedSupplierCols.has(h) &&
          !priceExcludeForSubstring(h) &&
          h.trim().toLowerCase().includes(kw)
      );
      if (found) {
        supplierPriceCol = found;
        break;
      }
    }
  }

  // Pass 2: Fall back to Cost columns ONLY when no Price/Retail/MSRP column exists
  if (!supplierPriceCol) {
    supplierPriceCol = findMatchingHeader(
      supplierHeaders,
      ["Wholesale Cost", "Unit Cost", "Cost", "Cost per item"],
      usedSupplierCols,
      ["cost"]
    );
  }
  if (supplierPriceCol) usedSupplierCols.add(supplierPriceCol);

  const supplierCompareAtCol = findMatchingHeader(
    supplierHeaders,
    [
      "Compare At",
      "Compare At Price",
      "Variant Compare At Price",
      "Compare-at Price",
      "Compare-At",
      "Compare-at",
      "RRP",
      "Retail Price",
      "Retail",
      "MSRP",
      "List Price",
      "Original Price",
      "Was Price",
    ],
    usedSupplierCols,
    ["compare", "rrp", "retail"]
  );
  if (supplierCompareAtCol) usedSupplierCols.add(supplierCompareAtCol);

  const supplierQtyCol = findMatchingHeader(
    supplierHeaders,
    [
      "Stock Qty",
      "Variant Inventory Qty",
      "Inventory Qty",
      "Qty",
      "Quantity",
      "Stock",
      "Inventory",
      "Available",
      "Available Qty",
      "On Hand",
      "In Stock",
      "Stock Level",
    ],
    usedSupplierCols,
    ["qty", "quantity", "stock", "inventory", "avail"]
  );
  if (supplierQtyCol) usedSupplierCols.add(supplierQtyCol);

  const costExclude = new Set<string>(
    [supplierMatchCol, supplierCompareAtCol, supplierQtyCol].filter(Boolean)
  );
  let supplierCostCol = findMatchingHeader(
    supplierHeaders,
    [
      "Cost per item",
      "Wholesale Cost",
      "Unit Cost",
      "Cost",
      "Dealer Cost",
      "Landed Cost",
      "Buy Price",
      "COGS",
    ],
    costExclude,
    ["cost"]
  );
  if (!supplierCostCol) {
    supplierCostCol = findMatchingHeader(
      supplierHeaders,
      ["Wholesale Price"],
      usedSupplierCols
    );
  }

  return {
    storeMatchCol,
    supplierMatchCol,
    normalizeMatchKey: true,
    supplierPriceCol,
    supplierCompareAtCol,
    supplierQtyCol,
    supplierCostCol,
  };
}

/**
 * Apply Shopify-friendly price rounding while guarding against <= 0 and float drift.
 */
export function applySmartRounding(
  value: number,
  rounding: PricingRules["rounding"]
): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }

  // Normalize tiny IEEE-754 representation artifacts (e.g. 49.99999999999999 -> 50)
  const normalized = Math.round(value * 1e6) / 1e6;

  switch (rounding) {
    case "99":
      return Number((Math.floor(normalized) + 0.99).toFixed(2));
    case "95":
      return Number((Math.floor(normalized) + 0.95).toFixed(2));
    case "whole":
      return Math.round(normalized);
    case "none":
    default:
      return Math.round(normalized * 100) / 100;
  }
}

/**
 * Compute patched selling price from supplier price and active pricing rules.
 */
export function computePatchedPrice(
  supplierPrice: number,
  rules: PricingRules
): number {
  if (!Number.isFinite(supplierPrice) || supplierPrice <= 0) {
    return 0;
  }

  let rawPrice = supplierPrice;
  if (rules.mode === "markup") {
    if (rules.markupType === "margin") {
      const clampedMargin = Math.max(
        0,
        Math.min(Number.isFinite(rules.marginPercent) ? rules.marginPercent : 0, 95)
      );
      rawPrice = supplierPrice / (1 - clampedMargin / 100);
    } else {
      const multiplier =
        Number.isFinite(rules.multiplier) && rules.multiplier > 0
          ? rules.multiplier
          : 1;
      rawPrice = supplierPrice * multiplier;
    }
  }

  return applySmartRounding(rawPrice, rules.rounding);
}

function collectNumericCleaningNotes(
  fieldLabel: string,
  raw: string,
  formatted: string,
  parsed: ReturnType<typeof parseFlexibleNumber>,
  notes: string[]
): void {
  if (parsed.cleanedFromComma) {
    notes.push(`${fieldLabel} decimal comma normalized (${raw.trim()} -> ${formatted})`);
  }
  if (parsed.cleanedQuotes) {
    notes.push(`${fieldLabel} smart quotes stripped (${raw.trim()} -> ${formatted})`);
  }
  if (parsed.cleanedCurrency) {
    notes.push(`${fieldLabel} currency symbol stripped (${raw.trim()} -> ${formatted})`);
  }
}

function isImageOnlyStoreRow(
  rawStoreKey: string,
  opt1Val: string,
  opt2Val: string,
  opt3Val: string,
  oldPrice: string
): boolean {
  return (
    rawStoreKey.trim() === "" &&
    opt1Val.trim() === "" &&
    opt2Val.trim() === "" &&
    opt3Val.trim() === "" &&
    oldPrice.trim() === ""
  );
}

function areNumericStringsDifferent(oldVal: string, newVal: string): boolean {
  const oldTrim = oldVal.trim();
  const newTrim = newVal.trim();
  if (oldTrim === newTrim) return false;
  const oldNum = parseFlexibleNumber(oldTrim).value;
  const newNum = parseFlexibleNumber(newTrim).value;
  if (oldNum !== null && newNum !== null) {
    return Math.abs(newNum - oldNum) >= 0.005;
  }
  return true;
}

/**
 * Compute full Mode 1 SKU-matched diff without mutating either input ParsedSheet.
 */
export function runPatchDiff(
  storeSheet: ParsedSheet,
  supplierSheet: ParsedSheet,
  mapping: PatcherMapping,
  rules: PricingRules,
  overrides?: Record<number, ManualOverride>
): PatchDiffResult {
  const storeHeaders = storeSheet.headers;
  const supplierHeaders = supplierSheet.headers;

  const targetColumns = detectStoreTargetColumns(storeSheet);

  const handleIdx = findHeaderIndex(storeHeaders, "Handle");
  const titleIdx = findHeaderIndex(storeHeaders, "Title");
  const opt1ValIdx = findHeaderIndex(storeHeaders, "Option1 Value");
  const opt2ValIdx = findHeaderIndex(storeHeaders, "Option2 Value");
  const opt3ValIdx = findHeaderIndex(storeHeaders, "Option3 Value");
  const storeMatchIdx = resolveHeaderIndex(storeHeaders, mapping.storeMatchCol);
  const priceIdx = resolveHeaderIndex(storeHeaders, targetColumns.priceCol);
  const compareAtIdx = resolveHeaderIndex(storeHeaders, targetColumns.compareAtCol);
  const qtyIdx = resolveHeaderIndex(storeHeaders, targetColumns.qtyCol);
  const costIdx = resolveHeaderIndex(storeHeaders, targetColumns.costCol);

  const supMatchIdx = resolveHeaderIndex(supplierHeaders, mapping.supplierMatchCol);
  const supPriceIdx = resolveHeaderIndex(supplierHeaders, mapping.supplierPriceCol);
  const supCompareAtIdx = resolveHeaderIndex(
    supplierHeaders,
    mapping.supplierCompareAtCol
  );
  const supQtyIdx = resolveHeaderIndex(supplierHeaders, mapping.supplierQtyCol);
  const supCostIdx = resolveHeaderIndex(supplierHeaders, mapping.supplierCostCol);
  const willAppendCostCol = costIdx === -1 && supCostIdx >= 0;
  const supTitleCol = findMatchingHeader(
    supplierHeaders,
    ["Item Name", "Product Title", "Title", "Product Name", "Name", "Description"],
    new Set([mapping.supplierMatchCol].filter(Boolean))
  );
  const supTitleIdx = resolveHeaderIndex(supplierHeaders, supTitleCol);

  // First pass: carry forward parent product Title for each Handle
  const handleToTitle = new Map<string, string>();
  const storeMatchKeys = new Set<string>();

  for (let i = 0; i < storeSheet.rows.length; i++) {
    const row = storeSheet.rows[i];
    const handle = handleIdx >= 0 ? (row[handleIdx] ?? "").trim() : "";
    const title = titleIdx >= 0 ? (row[titleIdx] ?? "").trim() : "";
    if (handle && title && !handleToTitle.has(handle)) {
      handleToTitle.set(handle, title);
    }

    const rawKey = storeMatchIdx >= 0 ? (row[storeMatchIdx] ?? "") : "";
    if (rawKey.trim() !== "") {
      const normalized = normalizeMatchKey(rawKey, mapping.normalizeMatchKey);
      if (normalized.trim() !== "") {
        storeMatchKeys.add(normalized);
      }
    }
  }

  // Index supplier rows by normalized match key (first row wins; track duplicates)
  const supplierByKey = new Map<
    string,
    { supplierRowIndex: number; row: string[]; rawSku: string }
  >();
  const duplicateSupplierKeySet = new Set<string>();
  const duplicateSupplierSkus: string[] = [];

  for (let i = 0; i < supplierSheet.rows.length; i++) {
    const supRow = supplierSheet.rows[i];
    const rawSku = supMatchIdx >= 0 ? (supRow[supMatchIdx] ?? "") : "";
    if (rawSku.trim() === "") continue;
    const key = normalizeMatchKey(rawSku, mapping.normalizeMatchKey);
    if (key.trim() === "") continue;
    if (!supplierByKey.has(key)) {
      supplierByKey.set(key, { supplierRowIndex: i, row: supRow, rawSku });
    } else if (!duplicateSupplierKeySet.has(key)) {
      duplicateSupplierKeySet.add(key);
      duplicateSupplierSkus.push(replaceSmartQuotes(rawSku).value.trim());
    }
  }

  const diffRows: PatchDiffRow[] = [];
  let imageOnlyRows = 0;
  let matchedCount = 0;
  let pricesChanged = 0;
  let priceUpCount = 0;
  let priceDownCount = 0;
  let stockChangedCount = 0;
  let droppedToZeroCount = 0;
  let unmatchedStoreSkus = 0;
  let totalChangedRows = 0;
  let cleanedValuesCount = 0;
  let invertedCompareAtCount = 0;

  for (let rowIndex = 0; rowIndex < storeSheet.rows.length; rowIndex++) {
    const row = storeSheet.rows[rowIndex];
    const handle = handleIdx >= 0 ? (row[handleIdx] ?? "").trim() : "";
    const rowTitle = titleIdx >= 0 ? (row[titleIdx] ?? "").trim() : "";
    const productTitle = rowTitle || (handle ? handleToTitle.get(handle) ?? "" : "") || handle;

    const opt1Val = opt1ValIdx >= 0 ? (row[opt1ValIdx] ?? "") : "";
    const opt2Val = opt2ValIdx >= 0 ? (row[opt2ValIdx] ?? "") : "";
    const opt3Val = opt3ValIdx >= 0 ? (row[opt3ValIdx] ?? "") : "";
    const variantLabel = [opt1Val, opt2Val, opt3Val]
      .map((v) => v.trim())
      .filter((v) => v !== "")
      .join(" / ");

    const rawStoreKey = storeMatchIdx >= 0 ? (row[storeMatchIdx] ?? "") : "";
    const oldPrice = priceIdx >= 0 ? (row[priceIdx] ?? "") : "";
    const oldCompareAt = compareAtIdx >= 0 ? (row[compareAtIdx] ?? "") : "";
    const oldQty = qtyIdx >= 0 ? (row[qtyIdx] ?? "") : "";
    const oldCost = costIdx >= 0 ? (row[costIdx] ?? "") : "";

    if (
      rowTitle === "" &&
      isImageOnlyStoreRow(rawStoreKey, opt1Val, opt2Val, opt3Val, oldPrice)
    ) {
      imageOnlyRows++;
      continue;
    }

    const hasStoreKey = rawStoreKey.trim() !== "";
    const matchKey = hasStoreKey
      ? normalizeMatchKey(rawStoreKey, mapping.normalizeMatchKey)
      : "";
    const supMatch = hasStoreKey ? supplierByKey.get(matchKey) : undefined;
    const matched = Boolean(supMatch);

    const cleanedNotes: string[] = [];
    let computedPrice = oldPrice;
    let computedQty = oldQty;
    let newCompareAt = oldCompareAt;
    let newCost = oldCost;

    if (supMatch) {
      matchedCount++;
      const supRow = supMatch.row;

      if (duplicateSupplierKeySet.has(matchKey)) {
        cleanedNotes.push("Duplicate SKU in supplier sheet — used first row");
      }

      if (hasSmartQuotes(supMatch.rawSku)) {
        cleanedNotes.push(
          `Supplier SKU smart quotes normalized (${supMatch.rawSku.trim()})`
        );
      }

      if (supTitleIdx >= 0) {
        const rawSupTitle = supRow[supTitleIdx] ?? "";
        if (hasSmartQuotes(rawSupTitle)) {
          cleanedNotes.push(
            `Smart quotes detected in supplier name (${rawSupTitle.trim()})`
          );
        }
      }

      // In markup mode, prefer the mapped Cost column when available & non-empty; otherwise use Price/Cost column
      const preferCostForMarkup =
        rules.mode === "markup" &&
        supCostIdx >= 0 &&
        (supRow[supCostIdx] ?? "").trim() !== "";
      const activePriceSourceIdx = preferCostForMarkup
        ? supCostIdx
        : supPriceIdx;
      const activePriceLabel = preferCostForMarkup ? "Wholesale Cost" : "Price";

      if (activePriceSourceIdx >= 0) {
        const rawSupPrice = supRow[activePriceSourceIdx] ?? "";
        if (rawSupPrice.trim() !== "") {
          const parsedPrice = parseFlexibleNumber(rawSupPrice);
          if (parsedPrice.value !== null && parsedPrice.value >= 0) {
            const patchedPriceVal = computePatchedPrice(parsedPrice.value, rules);
            computedPrice = formatPrice(patchedPriceVal);
            collectNumericCleaningNotes(
              activePriceLabel,
              rawSupPrice,
              formatPrice(parsedPrice.value),
              parsedPrice,
              cleanedNotes
            );
          } else if (parsedPrice.value !== null && parsedPrice.value < 0) {
            cleanedNotes.push(
              `Ignored invalid negative ${activePriceLabel.toLowerCase()} (${rawSupPrice.trim()}) — kept existing`
            );
          } else {
            cleanedNotes.push(
              `Ignored non-numeric ${activePriceLabel.toLowerCase()} (${rawSupPrice.trim()}) — kept existing`
            );
          }
        }
      }

      if (supQtyIdx >= 0) {
        const rawSupQty = supRow[supQtyIdx] ?? "";
        if (rawSupQty.trim() !== "") {
          const parsedQty = parseFlexibleNumber(rawSupQty);
          if (parsedQty.value !== null) {
            computedQty = formatQuantity(parsedQty.value);
            if (parsedQty.value < 0) {
              cleanedNotes.push(
                `Qty negative value clamped (${rawSupQty.trim()} -> 0)`
              );
            } else {
              collectNumericCleaningNotes(
                "Qty",
                rawSupQty,
                computedQty,
                parsedQty,
                cleanedNotes
              );
            }
          } else {
            cleanedNotes.push(
              `Ignored non-numeric Qty (${rawSupQty.trim()}) — kept existing`
            );
          }
        }
      }

      if (supCostIdx >= 0) {
        const rawSupCost = supRow[supCostIdx] ?? "";
        if (rawSupCost.trim() !== "") {
          const parsedCost = parseFlexibleNumber(rawSupCost);
          if (parsedCost.value !== null && parsedCost.value >= 0) {
            const formattedCost = formatPrice(parsedCost.value);
            newCost = areNumericStringsDifferent(oldCost, formattedCost)
              ? formattedCost
              : oldCost;
            if (!preferCostForMarkup) {
              collectNumericCleaningNotes(
                "Cost",
                rawSupCost,
                formattedCost,
                parsedCost,
                cleanedNotes
              );
            }
          }
        }
      }

      if (!rules.autoCompareAt && supCompareAtIdx >= 0) {
        const rawSupCompareAt = supRow[supCompareAtIdx] ?? "";
        if (rawSupCompareAt.trim() !== "") {
          const parsedCompareAt = parseFlexibleNumber(rawSupCompareAt);
          if (parsedCompareAt.value !== null && parsedCompareAt.value > 0) {
            const formattedCompareAt = formatPrice(parsedCompareAt.value);
            newCompareAt = areNumericStringsDifferent(
              oldCompareAt,
              formattedCompareAt
            )
              ? formattedCompareAt
              : oldCompareAt;
            collectNumericCleaningNotes(
              "Compare-at",
              rawSupCompareAt,
              formattedCompareAt,
              parsedCompareAt,
              cleanedNotes
            );
          }
        }
      }
    } else {
      unmatchedStoreSkus++;
      // Only zero unmatched variant rows that DO have a non-empty match key
      if (hasStoreKey && rules.zeroUnmatchedInventory) {
        computedQty = "0";
      }
    }

    // Apply manual inline overrides (respecting empty-match-key immutability & numeric validity)
    const override = hasStoreKey ? overrides?.[rowIndex] : undefined;
    let hasPriceOverride = false;
    let hasQtyOverride = false;

    let newPrice = computedPrice;
    if (override?.newPrice !== undefined && override.newPrice.trim() !== "") {
      const parsedOverridePrice = parseFlexibleNumber(override.newPrice);
      if (parsedOverridePrice.value !== null && parsedOverridePrice.value >= 0) {
        newPrice = formatPrice(parsedOverridePrice.value);
        hasPriceOverride = true;
      }
    }

    let newQty = computedQty;
    if (override?.newQty !== undefined && override.newQty.trim() !== "") {
      const parsedOverrideQty = parseFlexibleNumber(override.newQty);
      if (parsedOverrideQty.value !== null && parsedOverrideQty.value >= 0) {
        newQty = formatQuantity(parsedOverrideQty.value);
        hasQtyOverride = true;
      }
    }

    const hasManualOverride = hasPriceOverride || hasQtyOverride;

    // Evaluate price delta
    const oldPriceNum = parseFlexibleNumber(oldPrice).value;
    const newPriceNum = parseFlexibleNumber(newPrice).value;
    let priceChanged = false;
    let priceDirection: "up" | "down" | "same" = "same";
    let priceDeltaPct: number | null = null;

    if (oldPriceNum !== null && newPriceNum !== null) {
      if (Math.abs(newPriceNum - oldPriceNum) >= 0.005) {
        priceChanged = true;
        priceDirection = newPriceNum > oldPriceNum ? "up" : "down";
        priceDeltaPct =
          oldPriceNum > 0
            ? Math.round(((newPriceNum - oldPriceNum) / oldPriceNum) * 1000) / 10
            : null;
      } else {
        priceChanged = false;
        priceDirection = "same";
        priceDeltaPct = oldPriceNum > 0 ? 0 : null;
        if (!hasPriceOverride) {
          newPrice = oldPrice;
        }
      }
    } else if (oldPrice.trim() !== newPrice.trim()) {
      priceChanged = true;
      priceDirection =
        newPriceNum !== null && oldPriceNum === null ? "up" : "same";
      priceDeltaPct = null;
    }

    // Compute auto Compare-At price on matched rows using effective final price
    if (matched && rules.autoCompareAt && rules.autoCompareAtPercent > 0) {
      const effectivePrice = newPriceNum ?? oldPriceNum;
      if (effectivePrice !== null && effectivePrice > 0) {
        const autoCompareAtVal = applySmartRounding(
          effectivePrice * (1 + rules.autoCompareAtPercent / 100),
          rules.rounding
        );
        const formattedAuto = formatPrice(autoCompareAtVal);
        newCompareAt = areNumericStringsDifferent(oldCompareAt, formattedAuto)
          ? formattedAuto
          : oldCompareAt;
      }
    }

    // Evaluate stock delta
    const oldQtyNum = parseFlexibleNumber(oldQty).value;
    const newQtyNum = parseFlexibleNumber(newQty).value;
    let stockChanged = false;
    let droppedToZero = false;

    if (oldQtyNum !== null && newQtyNum !== null) {
      stockChanged = Math.round(oldQtyNum) !== Math.round(newQtyNum);
      droppedToZero = oldQtyNum > 0 && newQtyNum <= 0;
      if (!stockChanged && !hasQtyOverride) {
        newQty = oldQty;
      }
    } else if (oldQty.trim() !== newQty.trim()) {
      stockChanged = true;
      droppedToZero = oldQtyNum !== null && oldQtyNum > 0 && newQtyNum === 0;
    }

    const compareAtChanged =
      compareAtIdx >= 0 && areNumericStringsDifferent(oldCompareAt, newCompareAt);
    const costChanged =
      (costIdx >= 0 || willAppendCostCol) &&
      areNumericStringsDifferent(oldCost, newCost);

    // Non-blocking warning when patched Compare-at Price is lower than Variant Price
    const effectiveCompareAtNum =
      compareAtIdx >= 0 ? parseFlexibleNumber(newCompareAt).value : null;
    const effectivePriceNum = newPriceNum ?? oldPriceNum;
    const hasInvertedCompareAt =
      effectiveCompareAtNum !== null &&
      effectivePriceNum !== null &&
      effectiveCompareAtNum > 0 &&
      effectivePriceNum > 0 &&
      effectiveCompareAtNum < effectivePriceNum - 0.004;

    // Determine row DiffStatus
    let status: DiffStatus;
    if (!matched && !droppedToZero && !priceChanged && !stockChanged) {
      status = "unmatched";
    } else if (droppedToZero) {
      status = "out_of_stock";
    } else if (priceChanged && stockChanged) {
      status = "price_and_stock";
    } else if (priceChanged && priceDirection === "up") {
      status = "price_up";
    } else if (priceChanged && priceDirection === "down") {
      status = "price_down";
    } else if (stockChanged) {
      status = "stock_changed";
    } else if (!matched) {
      status = "unmatched";
    } else {
      status = "unchanged";
    }

    if (priceChanged) {
      pricesChanged++;
      if (priceDirection === "up") priceUpCount++;
      if (priceDirection === "down") priceDownCount++;
    }
    if (stockChanged) stockChangedCount++;
    if (droppedToZero) droppedToZeroCount++;
    if (hasInvertedCompareAt) invertedCompareAtCount++;
    if (priceChanged || stockChanged || compareAtChanged || costChanged) {
      totalChangedRows++;
    }
    cleanedValuesCount += cleanedNotes.length;

    diffRows.push({
      rowIndex,
      handle,
      sku: rawStoreKey.trim(),
      matchKey,
      productTitle,
      variantLabel,
      oldPrice,
      newPrice,
      computedPrice,
      priceDeltaPct,
      priceDirection,
      oldCompareAt,
      newCompareAt,
      oldQty,
      newQty,
      computedQty,
      oldCost,
      newCost,
      matched,
      priceChanged,
      stockChanged,
      droppedToZero,
      hasManualOverride,
      hasInvertedCompareAt,
      status,
      cleanedNotes,
    });
  }

  // Collect unique new supplier SKUs not present in storeSheet
  const newSkus: NewSupplierSkuRow[] = [];
  const seenNewSkuKeys = new Set<string>();
  for (let supplierRowIndex = 0; supplierRowIndex < supplierSheet.rows.length; supplierRowIndex++) {
    const supRow = supplierSheet.rows[supplierRowIndex];
    const rawSku = supMatchIdx >= 0 ? (supRow[supMatchIdx] ?? "") : "";
    if (rawSku.trim() === "") continue;
    const key = normalizeMatchKey(rawSku, mapping.normalizeMatchKey);
    if (key.trim() === "" || storeMatchKeys.has(key) || seenNewSkuKeys.has(key)) {
      continue;
    }
    seenNewSkuKeys.add(key);

    const cleanedNotes: string[] = [];
    if (duplicateSupplierKeySet.has(key)) {
      cleanedNotes.push("Duplicate SKU in supplier sheet — used first row");
    }

    const cleanedSkuRes = replaceSmartQuotes(rawSku);
    if (cleanedSkuRes.changed) {
      cleanedNotes.push(`SKU smart quotes normalized (${rawSku.trim()})`);
    }

    const rawTitle = supTitleIdx >= 0 ? (supRow[supTitleIdx] ?? "") : "";
    const cleanedTitleRes = replaceSmartQuotes(rawTitle);
    if (cleanedTitleRes.changed) {
      cleanedNotes.push(`Title smart quotes normalized (${rawTitle.trim()})`);
    }

    const rawPrice = supPriceIdx >= 0 ? (supRow[supPriceIdx] ?? "") : "";
    const rawCost = supCostIdx >= 0 ? (supRow[supCostIdx] ?? "") : "";
    const preferCostForNew = rules.mode === "markup" && rawCost.trim() !== "";
    const activeNewRawPrice = preferCostForNew ? rawCost : rawPrice;

    let computedPrice = "";
    if (activeNewRawPrice.trim() !== "") {
      const parsedPrice = parseFlexibleNumber(activeNewRawPrice);
      if (parsedPrice.value !== null && parsedPrice.value >= 0) {
        computedPrice = formatPrice(computePatchedPrice(parsedPrice.value, rules));
        collectNumericCleaningNotes(
          preferCostForNew ? "Wholesale Cost" : "Price",
          activeNewRawPrice,
          formatPrice(parsedPrice.value),
          parsedPrice,
          cleanedNotes
        );
      }
    }

    const rawQty = supQtyIdx >= 0 ? (supRow[supQtyIdx] ?? "") : "";
    if (rawQty.trim() !== "") {
      const parsedQty = parseFlexibleNumber(rawQty);
      if (parsedQty.value !== null) {
        collectNumericCleaningNotes(
          "Qty",
          rawQty,
          formatQuantity(parsedQty.value),
          parsedQty,
          cleanedNotes
        );
      }
    }

    if (rawCost.trim() !== "" && !preferCostForNew) {
      const parsedCost = parseFlexibleNumber(rawCost);
      if (parsedCost.value !== null && parsedCost.value >= 0) {
        collectNumericCleaningNotes(
          "Cost",
          rawCost,
          formatPrice(parsedCost.value),
          parsedCost,
          cleanedNotes
        );
      }
    }

    cleanedValuesCount += cleanedNotes.length;

    newSkus.push({
      supplierRowIndex,
      sku: cleanedSkuRes.value.trim(),
      title: cleanedTitleRes.value.trim(),
      rawPrice,
      computedPrice,
      rawQty,
      rawCost,
      cleanedNotes,
    });
  }

  return {
    rows: diffRows,
    newSkus,
    summary: {
      totalStoreRows: storeSheet.rows.length,
      variantRows: diffRows.length,
      imageOnlyRows,
      matchedCount,
      pricesChanged,
      priceUpCount,
      priceDownCount,
      stockChanged: stockChangedCount,
      droppedToZero: droppedToZeroCount,
      newSupplierSkus: newSkus.length,
      unmatchedStoreSkus,
      totalChangedRows,
      cleanedValuesCount,
      invertedCompareAtCount,
      duplicateSupplierSkus,
    },
    mapping: { ...mapping },
    rules: { ...rules },
    targetColumns: {
      ...targetColumns,
      willAppendCostCol,
    },
  };
}

function isStoreRowImageOnly(
  headers: string[],
  row: string[],
  storeMatchCol?: string
): boolean {
  const matchIdx = storeMatchCol
    ? resolveHeaderIndex(headers, storeMatchCol)
    : -1;
  const titleIdx = findHeaderIndex(headers, "Title");
  const skuIdx = findHeaderIndex(headers, "Variant SKU");
  const barcodeIdx = findHeaderIndex(headers, "Variant Barcode");
  const opt1Idx = findHeaderIndex(headers, "Option1 Value");
  const opt2Idx = findHeaderIndex(headers, "Option2 Value");
  const opt3Idx = findHeaderIndex(headers, "Option3 Value");
  const priceIdx = findHeaderIndex(headers, "Variant Price");

  const rawMatch = matchIdx >= 0 ? (row[matchIdx] ?? "") : "";
  const rawTitle = titleIdx >= 0 ? (row[titleIdx] ?? "") : "";
  const rawSku = skuIdx >= 0 ? (row[skuIdx] ?? "") : "";
  const rawBarcode = barcodeIdx >= 0 ? (row[barcodeIdx] ?? "") : "";
  const opt1Val = opt1Idx >= 0 ? (row[opt1Idx] ?? "") : "";
  const opt2Val = opt2Idx >= 0 ? (row[opt2Idx] ?? "") : "";
  const opt3Val = opt3Idx >= 0 ? (row[opt3Idx] ?? "") : "";
  const oldPrice = priceIdx >= 0 ? (row[priceIdx] ?? "") : "";

  return (
    rawMatch.trim() === "" &&
    rawTitle.trim() === "" &&
    rawSku.trim() === "" &&
    rawBarcode.trim() === "" &&
    opt1Val.trim() === "" &&
    opt2Val.trim() === "" &&
    opt3Val.trim() === "" &&
    oldPrice.trim() === ""
  );
}

/**
 * Produce the safe-patched Shopify sheet by mutating ONLY mapped numeric cells
 * on eligible rows while keeping row order, Handles, Option columns, and
 * non-mapped columns byte-for-byte identical.
 *
 * When `options.stripImageColumns` is true, excludes `Image Src`, `Image Position`,
 * `Image Alt Text`, and `Variant Image` columns and drops pure image-only rows so
 * Shopify does not reprocess or duplicate media URLs on overwrite.
 */
export function buildSafePatchedSheet(
  storeSheet: ParsedSheet,
  diffResult: PatchDiffResult,
  options?: SafePatchExportOptions
): ParsedSheet {
  const headers = [...storeSheet.headers];
  const rows = storeSheet.rows.map((row) => [...row]);

  const lockedIndices = new Set<number>();
  for (const lockedHeader of SHOPIFY_LOCKED_HEADERS) {
    const exactIdx = findExactHeaderIndex(headers, lockedHeader);
    if (exactIdx !== -1) lockedIndices.add(exactIdx);
    const ciIdx = findHeaderIndex(headers, lockedHeader);
    if (ciIdx !== -1) lockedIndices.add(ciIdx);
  }

  const storeMatchIdx = resolveHeaderIndex(
    headers,
    diffResult.mapping.storeMatchCol
  );
  if (storeMatchIdx !== -1) {
    lockedIndices.add(storeMatchIdx);
  }

  const opt1ValIdx = findHeaderIndex(headers, "Option1 Value");
  const opt2ValIdx = findHeaderIndex(headers, "Option2 Value");
  const opt3ValIdx = findHeaderIndex(headers, "Option3 Value");

  const priceIdx = resolveHeaderIndex(headers, diffResult.targetColumns.priceCol);
  const compareAtIdx = resolveHeaderIndex(
    headers,
    diffResult.targetColumns.compareAtCol
  );
  const qtyIdx = resolveHeaderIndex(headers, diffResult.targetColumns.qtyCol);
  let costIdx = resolveHeaderIndex(headers, diffResult.targetColumns.costCol);

  const shouldAppendCostCol =
    costIdx === -1 && Boolean(diffResult.targetColumns.willAppendCostCol);
  if (shouldAppendCostCol) {
    headers.push("Cost per item");
    costIdx = headers.length - 1;
    for (let r = 0; r < rows.length; r++) {
      rows[r].push("");
    }
  }

  const canWrite = (colIdx: number): boolean =>
    colIdx >= 0 && colIdx < headers.length && !lockedIndices.has(colIdx);

  for (const diffRow of diffResult.rows) {
    if (diffRow.rowIndex < 0 || diffRow.rowIndex >= rows.length) continue;
    const origRow = storeSheet.rows[diffRow.rowIndex];
    const targetRow = rows[diffRow.rowIndex];

    const rawStoreKey = storeMatchIdx >= 0 ? (origRow[storeMatchIdx] ?? "") : "";
    if (rawStoreKey.trim() === "") {
      // Never mutate any row with an empty match key (including image-only rows)
      continue;
    }

    const opt1Val = opt1ValIdx >= 0 ? (origRow[opt1ValIdx] ?? "") : "";
    const opt2Val = opt2ValIdx >= 0 ? (origRow[opt2ValIdx] ?? "") : "";
    const opt3Val = opt3ValIdx >= 0 ? (origRow[opt3ValIdx] ?? "") : "";
    const origPrice = priceIdx >= 0 ? (origRow[priceIdx] ?? "") : "";
    if (isImageOnlyStoreRow(rawStoreKey, opt1Val, opt2Val, opt3Val, origPrice)) {
      continue;
    }

    if (diffRow.matched) {
      if (canWrite(priceIdx) && (diffRow.priceChanged || diffRow.hasManualOverride)) {
        targetRow[priceIdx] = diffRow.newPrice;
      }
      if (canWrite(compareAtIdx) && diffRow.newCompareAt !== diffRow.oldCompareAt) {
        targetRow[compareAtIdx] = diffRow.newCompareAt;
      }
      if (canWrite(qtyIdx) && (diffRow.stockChanged || diffRow.hasManualOverride)) {
        targetRow[qtyIdx] = diffRow.newQty;
      }
      if (canWrite(costIdx) && diffRow.newCost !== diffRow.oldCost) {
        targetRow[costIdx] = diffRow.newCost;
      }
    } else {
      if (diffResult.rules.zeroUnmatchedInventory && canWrite(qtyIdx)) {
        targetRow[qtyIdx] = diffRow.newQty;
      }
      if (diffRow.hasManualOverride) {
        if (canWrite(priceIdx) && diffRow.newPrice !== diffRow.oldPrice) {
          targetRow[priceIdx] = diffRow.newPrice;
        }
        if (canWrite(qtyIdx) && diffRow.newQty !== diffRow.oldQty) {
          targetRow[qtyIdx] = diffRow.newQty;
        }
      }
    }
  }

  if (options?.stripImageColumns) {
    const keptColIndices: number[] = [];
    for (let c = 0; c < headers.length; c++) {
      if (!isImageColumnHeader(headers[c])) {
        keptColIndices.push(c);
      }
    }

    const strippedHeaders = keptColIndices.map((c) => headers[c]);
    const strippedRows: string[][] = [];

    for (let r = 0; r < rows.length; r++) {
      if (
        isStoreRowImageOnly(
          storeSheet.headers,
          storeSheet.rows[r],
          diffResult.mapping.storeMatchCol
        )
      ) {
        continue;
      }
      strippedRows.push(keptColIndices.map((c) => rows[r][c]));
    }

    return {
      fileName: storeSheet.fileName,
      headers: strippedHeaders,
      rows: strippedRows,
      sourceFormat: storeSheet.sourceFormat,
    };
  }

  return {
    fileName: storeSheet.fileName,
    headers,
    rows,
    sourceFormat: storeSheet.sourceFormat,
  };
}

/**
 * Byte-for-byte verification of Mode 1 Safe Patcher structural invariants.
 */
export function verifySafetyInvariants(
  original: ParsedSheet,
  patched: ParsedSheet,
  options?: SafePatchExportOptions
): { safe: boolean; checks: { label: string; passed: boolean }[] } {
  const appendedCostCol =
    findHeaderIndex(original.headers, "Cost per item") === -1 &&
    patched.headers.length > 0 &&
    patched.headers[patched.headers.length - 1] === "Cost per item";

  if (options?.stripImageColumns) {
    const expectedKeptColIndices: number[] = [];
    let strippedColCount = 0;
    for (let c = 0; c < original.headers.length; c++) {
      if (isImageColumnHeader(original.headers[c])) {
        strippedColCount++;
      } else {
        expectedKeptColIndices.push(c);
      }
    }

    const expectedHeaders = expectedKeptColIndices.map(
      (c) => original.headers[c]
    );
    if (appendedCostCol) {
      expectedHeaders.push("Cost per item");
    }
    const expectedKeptRowIndices: number[] = [];
    for (let r = 0; r < original.rows.length; r++) {
      if (!isStoreRowImageOnly(original.headers, original.rows[r])) {
        expectedKeptRowIndices.push(r);
      }
    }

    const droppedImageRows = original.rows.length - expectedKeptRowIndices.length;
    const rowCountEqual = patched.rows.length === expectedKeptRowIndices.length;
    const noImageHeadersLeft = patched.headers.every(
      (h) => !isImageColumnHeader(h)
    );
    const nonImageHeadersEqual =
      noImageHeadersLeft &&
      patched.headers.length === expectedHeaders.length &&
      patched.headers.every((h, idx) => h === expectedHeaders[idx]);

    const checkStrippedColumnsEqual = (columnNames: readonly string[]): boolean => {
      if (!rowCountEqual || !nonImageHeadersEqual) return false;
      const pairs = columnNames
        .map((name) => ({
          origIdx: findExactHeaderIndex(original.headers, name),
          patchedIdx: findExactHeaderIndex(patched.headers, name),
        }))
        .filter((p) => p.origIdx !== -1);

      if (pairs.some((p) => p.patchedIdx === -1)) return false;

      for (let i = 0; i < expectedKeptRowIndices.length; i++) {
        const origRow = original.rows[expectedKeptRowIndices[i]];
        const patchedRow = patched.rows[i];
        for (const { origIdx, patchedIdx } of pairs) {
          if ((origRow[origIdx] ?? "") !== (patchedRow[patchedIdx] ?? "")) {
            return false;
          }
        }
      }
      return true;
    };

    const handleAndOrderEqual = checkStrippedColumnsEqual(["Handle"]);
    const optionsEqual = checkStrippedColumnsEqual([
      "Option1 Name",
      "Option1 Value",
      "Option2 Name",
      "Option2 Value",
      "Option3 Name",
      "Option3 Value",
    ]);
    const noBlankImageRows = patched.rows.every(
      (row) => !isStoreRowImageOnly(patched.headers, row)
    );

    const checks: { label: string; passed: boolean }[] = [
      {
        label: `Variant rows preserved (${patched.rows.length} variants • ${droppedImageRows} image-only row${droppedImageRows === 1 ? "" : "s"} dropped)`,
        passed: rowCountEqual,
      },
      {
        label: `Image columns stripped (${strippedColCount} media col${strippedColCount === 1 ? "" : "s"} excluded) — zero media duplication risk`,
        passed: nonImageHeadersEqual,
      },
      {
        label: "Handle & variant row order byte-for-byte identical",
        passed: handleAndOrderEqual,
      },
      {
        label: "Option1/2/3 Name & Value byte-for-byte identical",
        passed: optionsEqual,
      },
      {
        label: "No blank image-only rows exported",
        passed: noBlankImageRows,
      },
    ];
    if (appendedCostCol) {
      checks.push({
        label: 'Appended "Cost per item" column cleanly',
        passed: nonImageHeadersEqual,
      });
    }

    return {
      safe: checks.every((c) => c.passed),
      checks,
    };
  }

  const expectedFullHeaders = appendedCostCol
    ? [...original.headers, "Cost per item"]
    : original.headers;
  const rowCountEqual = original.rows.length === patched.rows.length;
  const headersEqual =
    expectedFullHeaders.length === patched.headers.length &&
    expectedFullHeaders.every((h, idx) => h === patched.headers[idx]);

  const checkColumnsEqual = (columnNames: readonly string[]): boolean => {
    if (!rowCountEqual || !headersEqual) return false;
    const indices = columnNames
      .map((name) => findExactHeaderIndex(original.headers, name))
      .filter((idx) => idx !== -1);

    for (let r = 0; r < original.rows.length; r++) {
      const origRow = original.rows[r];
      const patchedRow = patched.rows[r];
      for (const colIdx of indices) {
        if ((origRow[colIdx] ?? "") !== (patchedRow[colIdx] ?? "")) {
          return false;
        }
      }
    }
    return true;
  };

  const handleAndOrderEqual = checkColumnsEqual(["Handle"]);
  const optionsEqual = checkColumnsEqual([
    "Option1 Name",
    "Option1 Value",
    "Option2 Name",
    "Option2 Value",
    "Option3 Name",
    "Option3 Value",
  ]);
  const imagesEqual = checkColumnsEqual([
    "Image Src",
    "Image Position",
    "Image Alt Text",
  ]);

  let imageOnlyRowsUntouched = rowCountEqual && headersEqual;
  if (imageOnlyRowsUntouched) {
    const skuIdx = findHeaderIndex(original.headers, "Variant SKU");
    const opt1Idx = findHeaderIndex(original.headers, "Option1 Value");
    const opt2Idx = findHeaderIndex(original.headers, "Option2 Value");
    const opt3Idx = findHeaderIndex(original.headers, "Option3 Value");
    const priceIdx = findHeaderIndex(original.headers, "Variant Price");

    for (let r = 0; r < original.rows.length; r++) {
      const origRow = original.rows[r];
      const patchedRow = patched.rows[r];
      const isImgOnly = isImageOnlyStoreRow(
        skuIdx >= 0 ? origRow[skuIdx] ?? "" : "",
        opt1Idx >= 0 ? origRow[opt1Idx] ?? "" : "",
        opt2Idx >= 0 ? origRow[opt2Idx] ?? "" : "",
        opt3Idx >= 0 ? origRow[opt3Idx] ?? "" : "",
        priceIdx >= 0 ? origRow[priceIdx] ?? "" : ""
      );
      if (isImgOnly) {
        const expectedLen = appendedCostCol
          ? origRow.length + 1
          : origRow.length;
        if (
          patchedRow.length !== expectedLen ||
          origRow.some((cell, c) => cell !== patchedRow[c]) ||
          (appendedCostCol && (patchedRow[origRow.length] ?? "") !== "")
        ) {
          imageOnlyRowsUntouched = false;
          break;
        }
      }
    }
  }

  const checks: { label: string; passed: boolean }[] = [
    {
      label: `Row count preserved (${patched.rows.length} / ${original.rows.length})`,
      passed: rowCountEqual,
    },
    {
      label: appendedCostCol
        ? 'Header order preserved + appended "Cost per item" column'
        : "Header order & column structure identical",
      passed: headersEqual,
    },
    {
      label: "Handle & row order byte-for-byte identical",
      passed: handleAndOrderEqual,
    },
    {
      label: "Option1/2/3 Name & Value byte-for-byte identical",
      passed: optionsEqual,
    },
    {
      label: "Image Src, Position & Alt Text byte-for-byte identical",
      passed: imagesEqual,
    },
    {
      label: "Image rows locked & preserved",
      passed: imageOnlyRowsUntouched,
    },
  ];

  return {
    safe: checks.every((c) => c.passed),
    checks,
  };
}

/**
 * Export the safely patched Shopify store CSV (RFC 4180 UTF-8).
 */
export function exportSafePatchCsv(
  storeSheet: ParsedSheet,
  diffResult: PatchDiffResult,
  options?: SafePatchExportOptions
): string {
  const patched = buildSafePatchedSheet(storeSheet, diffResult, options);
  return serializeToCsv(patched.headers, patched.rows);
}

/**
 * Build a Shopify-compliant multi-location Inventory CSV containing only rows
 * whose stock quantity changed, preserving raw string SKUs and carrying forward
 * parent Title and Option1/2/3 Names per Handle.
 */
export function buildInventoryOnlySheet(
  storeSheet: ParsedSheet,
  diffResult: PatchDiffResult,
  locationName = "Shop location"
): ParsedSheet {
  const headers = [...SHOPIFY_INVENTORY_CSV_HEADERS];
  const storeHeaders = storeSheet.headers;

  const handleIdx = findHeaderIndex(storeHeaders, "Handle");
  const titleIdx = findHeaderIndex(storeHeaders, "Title");
  const opt1NameIdx = findHeaderIndex(storeHeaders, "Option1 Name");
  const opt1ValIdx = findHeaderIndex(storeHeaders, "Option1 Value");
  const opt2NameIdx = findHeaderIndex(storeHeaders, "Option2 Name");
  const opt2ValIdx = findHeaderIndex(storeHeaders, "Option2 Value");
  const opt3NameIdx = findHeaderIndex(storeHeaders, "Option3 Name");
  const opt3ValIdx = findHeaderIndex(storeHeaders, "Option3 Value");
  const skuIdx = findHeaderIndex(storeHeaders, "Variant SKU");
  const fallbackMatchIdx = resolveHeaderIndex(
    storeHeaders,
    diffResult.mapping.storeMatchCol
  );
  const effectiveSkuIdx = skuIdx >= 0 ? skuIdx : fallbackMatchIdx;

  const hsCodeCol = findMatchingHeader(storeHeaders, [
    "HS Code",
    "Harmonized System Code",
    "Variant HS Code",
  ]);
  const hsCodeIdx = hsCodeCol ? resolveHeaderIndex(storeHeaders, hsCodeCol) : -1;

  const cooCol = findMatchingHeader(storeHeaders, [
    "COO",
    "Country of Origin",
    "Country/Region of Origin",
  ]);
  const cooIdx = cooCol ? resolveHeaderIndex(storeHeaders, cooCol) : -1;

  // Carry forward parent Title and Option1/2/3 Name per Handle
  const handleParentMeta = new Map<
    string,
    { title: string; opt1Name: string; opt2Name: string; opt3Name: string }
  >();

  for (const row of storeSheet.rows) {
    const handle = handleIdx >= 0 ? (row[handleIdx] ?? "").trim() : "";
    if (!handle) continue;
    const existing = handleParentMeta.get(handle) ?? {
      title: "",
      opt1Name: "",
      opt2Name: "",
      opt3Name: "",
    };
    const rowTitle = titleIdx >= 0 ? (row[titleIdx] ?? "") : "";
    const rowOpt1Name = opt1NameIdx >= 0 ? (row[opt1NameIdx] ?? "") : "";
    const rowOpt2Name = opt2NameIdx >= 0 ? (row[opt2NameIdx] ?? "") : "";
    const rowOpt3Name = opt3NameIdx >= 0 ? (row[opt3NameIdx] ?? "") : "";

    if (!existing.title && rowTitle.trim() !== "") existing.title = rowTitle;
    if (!existing.opt1Name && rowOpt1Name.trim() !== "") {
      existing.opt1Name = rowOpt1Name;
    }
    if (!existing.opt2Name && rowOpt2Name.trim() !== "") {
      existing.opt2Name = rowOpt2Name;
    }
    if (!existing.opt3Name && rowOpt3Name.trim() !== "") {
      existing.opt3Name = rowOpt3Name;
    }
    handleParentMeta.set(handle, existing);
  }

  const normalizedLocation = locationName.trim() || "Shop location";
  const rows: string[][] = [];

  for (const diffRow of diffResult.rows) {
    if (!diffRow.stockChanged) continue;
    if (diffRow.rowIndex < 0 || diffRow.rowIndex >= storeSheet.rows.length) {
      continue;
    }

    const origRow = storeSheet.rows[diffRow.rowIndex];
    const handle = handleIdx >= 0 ? (origRow[handleIdx] ?? "") : diffRow.handle;
    const parentMeta = handleParentMeta.get(handle.trim());

    const rowTitle = titleIdx >= 0 ? (origRow[titleIdx] ?? "") : "";
    const title =
      rowTitle.trim() !== ""
        ? rowTitle
        : (parentMeta?.title ?? diffRow.productTitle);

    const opt1Val = opt1ValIdx >= 0 ? (origRow[opt1ValIdx] ?? "") : "";
    const opt2Val = opt2ValIdx >= 0 ? (origRow[opt2ValIdx] ?? "") : "";
    const opt3Val = opt3ValIdx >= 0 ? (origRow[opt3ValIdx] ?? "") : "";

    const rawOpt1Name = opt1NameIdx >= 0 ? (origRow[opt1NameIdx] ?? "") : "";
    const rawOpt2Name = opt2NameIdx >= 0 ? (origRow[opt2NameIdx] ?? "") : "";
    const rawOpt3Name = opt3NameIdx >= 0 ? (origRow[opt3NameIdx] ?? "") : "";

    const opt1Name =
      rawOpt1Name.trim() !== ""
        ? rawOpt1Name
        : opt1Val.trim() !== ""
          ? (parentMeta?.opt1Name ?? "")
          : "";
    const opt2Name =
      rawOpt2Name.trim() !== ""
        ? rawOpt2Name
        : opt2Val.trim() !== ""
          ? (parentMeta?.opt2Name ?? "")
          : "";
    const opt3Name =
      rawOpt3Name.trim() !== ""
        ? rawOpt3Name
        : opt3Val.trim() !== ""
          ? (parentMeta?.opt3Name ?? "")
          : "";

    // Preserve raw string SKU exactly as present in File A
    const rawSku =
      effectiveSkuIdx >= 0 ? (origRow[effectiveSkuIdx] ?? "") : diffRow.sku;
    const hsCode = hsCodeIdx >= 0 ? (origRow[hsCodeIdx] ?? "") : "";
    const coo = cooIdx >= 0 ? (origRow[cooIdx] ?? "") : "";
    const parsedNewQty = parseFlexibleNumber(diffRow.newQty);
    const onHandNew =
      parsedNewQty.value !== null
        ? formatQuantity(parsedNewQty.value)
        : diffRow.newQty.trim();

    rows.push([
      handle,
      title,
      opt1Name,
      opt1Val,
      opt2Name,
      opt2Val,
      opt3Name,
      opt3Val,
      rawSku,
      hsCode,
      coo,
      normalizedLocation,
      "", // Bin name
      "", // Incoming (not editable)
      "", // Unavailable (not editable)
      "", // Committed (not editable)
      "", // Available (not editable)
      "", // On hand (current)
      onHandNew, // On hand (new)
    ]);
  }

  return {
    fileName: "skupatch-inventory.csv",
    headers,
    rows,
    sourceFormat: "csv",
  };
}

/**
 * Export Shopify-compliant Inventory CSV for Products > Inventory import
 * (RFC 4180 UTF-8, updated SKU rows only, raw string SKUs preserved).
 */
export function exportInventoryOnlyCsv(
  storeSheet: ParsedSheet,
  diffResult: PatchDiffResult,
  locationName = "Shop location"
): string {
  const sheet = buildInventoryOnlySheet(storeSheet, diffResult, locationName);
  return serializeToCsv(sheet.headers, sheet.rows);
}

/**
 * Export only new supplier SKU rows with original supplier headers for Mode 2 import.
 */
export function exportNewSupplierSkusCsv(
  supplierSheet: ParsedSheet,
  diffResult: PatchDiffResult
): string {
  const rows = diffResult.newSkus
    .map((item) => supplierSheet.rows[item.supplierRowIndex])
    .filter((row): row is string[] => Array.isArray(row));
  return serializeToCsv(supplierSheet.headers, rows);
}

/**
 * Export a full audit-ready CSV change log of all evaluated variant rows.
 */
export function exportChangeLogCsv(diffResult: PatchDiffResult): string {
  const headers = [
    "Row",
    "Handle",
    "SKU",
    "Product",
    "Variant",
    "Old Price",
    "New Price",
    "Price Delta %",
    "Old Qty",
    "New Qty",
    "Old Compare At",
    "New Compare At",
    "Old Cost",
    "New Cost",
    "Status",
    "Manual Override",
    "Cleaning Notes",
  ];

  const rows = diffResult.rows.map((row) => {
    let deltaFormatted = "";
    if (row.priceDeltaPct !== null) {
      deltaFormatted =
        row.priceDeltaPct > 0
          ? `+${row.priceDeltaPct}%`
          : `${row.priceDeltaPct}%`;
    }

    return [
      String(row.rowIndex + 2),
      row.handle,
      row.sku,
      row.productTitle,
      row.variantLabel,
      row.oldPrice,
      row.newPrice,
      deltaFormatted,
      row.oldQty,
      row.newQty,
      row.oldCompareAt,
      row.newCompareAt,
      row.oldCost,
      row.newCost,
      row.status,
      row.hasManualOverride ? "Yes" : "No",
      row.cleanedNotes.join("; "),
    ];
  });

  return serializeToCsv(headers, rows);
}

/**
 * Safely load saved supplier presets from browser localStorage.
 */
export function loadSupplierPresets(): SupplierPreset[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(PRESETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is SupplierPreset => {
      if (!item || typeof item !== "object") return false;
      const record = item as Record<string, unknown>;
      return (
        typeof record.id === "string" &&
        typeof record.name === "string" &&
        typeof record.savedAt === "string" &&
        typeof record.mapping === "object" &&
        record.mapping !== null &&
        typeof record.rules === "object" &&
        record.rules !== null
      );
    });
  } catch {
    return [];
  }
}

/**
 * Safely persist supplier presets to browser localStorage.
 */
export function saveSupplierPresets(presets: SupplierPreset[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PRESETS_STORAGE_KEY, JSON.stringify(presets));
  } catch {
    // Ignore storage quota / private-mode restrictions gracefully
  }
}
