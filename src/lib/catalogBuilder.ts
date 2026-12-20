import {
  type ParsedSheet,
  SHOPIFY_BUILDER_HEADERS,
  type ShopifyBuilderHeader,
  SHOPIFY_PARENT_ONLY_HEADERS,
  SHOPIFY_DAILY_VARIANT_LIMIT,
  serializeToCsv,
  parseFlexibleNumber,
  formatPrice,
  formatQuantity,
  replaceSmartQuotes,
  slugifyHandle,
  findHeaderIndex,
} from "./shopifySchema";

export interface CatalogBuilderDefaults {
  published: string;
  inventoryTracker: string;
  inventoryPolicy: "deny" | "continue";
  fulfillmentService: string;
  requiresShipping: string;
  taxable: string;
  status: "active" | "draft" | "archived";
  vendor?: string;
  option1Name: string;
  option2Name: string;
  option3Name: string;
}

export interface CatalogBuilderMapping {
  groupByColumn: string;
  columns: Partial<Record<ShopifyBuilderHeader, string>>;
  defaults: CatalogBuilderDefaults;
}

export interface OptionCellOverride {
  option1Value?: string;
  option2Value?: string;
  option3Value?: string;
}

export interface DuplicateOptionIssue {
  handle: string;
  productTitle: string;
  optionCombo: string;
  rowIndices: number[];
}

export interface BuiltCatalogRowMeta {
  outputRowIndex: number;
  sourceRowIndex: number;
  handle: string;
  isParentRow: boolean;
  title: string;
  sku: string;
  option1Value: string;
  option2Value: string;
  option3Value: string;
  price: string;
  qty: string;
  isDuplicateOption: boolean;
  duplicateKey: string;
}

export interface CatalogChunk {
  dayNumber: number;
  label: string;
  fileName: string;
  productCount: number;
  rowCount: number;
  handles: string[];
  rows: string[][];
  csv: string;
}

export interface CatalogBuildResult {
  headers: string[];
  rows: string[][];
  rowMeta: BuiltCatalogRowMeta[];
  productCount: number;
  variantRowCount: number;
  duplicateIssues: DuplicateOptionIssue[];
  duplicateRowIndices: number[];
  exceedsDailyLimit: boolean;
  chunks: CatalogChunk[];
  csv: string;
}

export const DEFAULT_BUILDER_DEFAULTS: CatalogBuilderDefaults = {
  published: "TRUE",
  inventoryTracker: "shopify",
  inventoryPolicy: "deny",
  fulfillmentService: "manual",
  requiresShipping: "TRUE",
  taxable: "TRUE",
  status: "active",
  vendor: "",
  option1Name: "",
  option2Name: "",
  option3Name: "",
};

const GROUP_BY_CANDIDATES = [
  "Style Code",
  "Parent SKU",
  "Parent",
  "Style",
  "Group",
  "Product Group",
  "Handle",
  "Title",
  "Product Title",
  "Name",
] as const;

const FIELD_CANDIDATES: ReadonlyArray<
  readonly [ShopifyBuilderHeader, readonly string[]]
> = [
  ["Handle", ["Handle", "Slug"]],
  ["Title", ["Title", "Product Title", "Name", "Product Name", "Item Name"]],
  [
    "Body (HTML)",
    ["Body (HTML)", "Description", "Short description", "HTML Description"],
  ],
  ["Vendor", ["Vendor", "Brand", "Manufacturer", "Supplier"]],
  [
    "Product Category",
    [
      "Product Category",
      "Shopify Product Category",
      "Standardized Product Type",
      "Google Shopping / Google Product Category",
    ],
  ],
  [
    "Type",
    [
      "Type",
      "Product Type",
      "Category",
      "Categories",
      "Product Categories",
      "Subcategory",
      "Department",
    ],
  ],
  ["Tags", ["Tags", "Tag"]],
  ["Published", ["Published"]],
  ["Option1 Name", ["Option1 Name", "Attribute 1 name"]],
  ["Option2 Name", ["Option2 Name", "Attribute 2 name"]],
  ["Option3 Name", ["Option3 Name", "Attribute 3 name"]],
  ["Variant SKU", ["Variant SKU", "SKU", "Supplier SKU", "Item Code"]],
  ["Variant Grams", ["Variant Grams", "Weight (g)", "Grams", "Weight"]],
  [
    "Variant Inventory Tracker",
    ["Variant Inventory Tracker", "Inventory Tracker"],
  ],
  [
    "Variant Inventory Qty",
    [
      "Variant Inventory Qty",
      "Stock Qty",
      "Inventory Qty",
      "Stock",
      "Qty",
      "Quantity",
      "Inventory",
      "Available",
      "Available Qty",
      "On Hand",
    ],
  ],
  [
    "Variant Inventory Policy",
    ["Variant Inventory Policy", "Inventory Policy"],
  ],
  [
    "Variant Fulfillment Service",
    ["Variant Fulfillment Service", "Fulfillment Service"],
  ],
  [
    "Variant Price",
    [
      "Variant Price",
      "New Price",
      "Unit Price",
      "Price",
      "Retail Price",
      "Selling Price",
      "Sale Price",
      "MSRP",
      "Regular price",
    ],
  ],
  [
    "Variant Compare At Price",
    [
      "Variant Compare At Price",
      "Compare At Price",
      "Compare-at Price",
      "Compare At",
      "Compare-At",
      "RRP",
      "List Price",
    ],
  ],
  [
    "Variant Requires Shipping",
    ["Variant Requires Shipping", "Requires Shipping"],
  ],
  ["Variant Taxable", ["Variant Taxable", "Taxable"]],
  ["Variant Barcode", ["Variant Barcode", "Barcode", "UPC", "EAN", "GTIN"]],
  ["Image Src", ["Image Src", "Image URL", "Image", "Images", "Photo URL"]],
  ["Image Alt Text", ["Image Alt Text", "Image Alt", "Alt Text"]],
  [
    "Cost per item",
    ["Cost per item", "Wholesale Cost", "Cost", "Unit Cost", "Wholesale Price"],
  ],
  ["Status", ["Status"]],
];

const OPTION1_VALUE_CANDIDATES = [
  "Option1 Value",
  "Color",
  "Colour",
  "Attribute 1 value(s)",
] as const;

const OPTION2_VALUE_CANDIDATES = [
  "Option2 Value",
  "Size",
  "Attribute 2 value(s)",
] as const;

const OPTION3_VALUE_CANDIDATES = [
  "Option3 Value",
  "Material",
  "Style",
  "Attribute 3 value(s)",
] as const;

const GENERIC_OPTION_VALUE_HEADERS = new Set([
  "option1 value",
  "option2 value",
  "option3 value",
  "attribute 1 value(s)",
  "attribute 2 value(s)",
  "attribute 3 value(s)",
]);

function normalizeHeaderLoose(header: string): string {
  return replaceSmartQuotes(header)
    .value.trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ");
}

function findCandidateHeader(
  headers: string[],
  candidates: readonly string[],
  excluded?: ReadonlySet<string>
): string | undefined {
  // Pass 1: exact or trimmed case-insensitive match via findHeaderIndex
  for (const candidate of candidates) {
    const idx = findHeaderIndex(headers, candidate);
    if (idx !== -1) {
      const matched = headers[idx];
      if (!excluded || !excluded.has(matched)) {
        return matched;
      }
    }
  }

  // Pass 2: separator-normalized match (e.g. style_code -> Style Code)
  const normalizedHeaders = headers.map((h) => normalizeHeaderLoose(h));
  for (const candidate of candidates) {
    const needle = normalizeHeaderLoose(candidate);
    const idx = normalizedHeaders.findIndex(
      (h, i) => h === needle && (!excluded || !excluded.has(headers[i]))
    );
    if (idx !== -1) {
      return headers[idx];
    }
  }

  return undefined;
}

function inferDefaultOptionName(matchedColumn: string | undefined): string {
  if (!matchedColumn) return "";
  const loose = normalizeHeaderLoose(matchedColumn);
  if (GENERIC_OPTION_VALUE_HEADERS.has(loose)) {
    return "";
  }
  if (loose === "color") return "Color";
  if (loose === "colour") return "Colour";
  if (loose === "size") return "Size";
  if (loose === "material") return "Material";
  if (loose === "style") return "Style";

  const trimmed = replaceSmartQuotes(matchedColumn).value.trim();
  if (!trimmed) return "";
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

/**
 * Auto-detect Shopify Catalog Builder column mappings from wholesale spreadsheets
 * and WooCommerce CSV/XLSX exports.
 */
export function autoDetectBuilderMapping(
  sheet: ParsedSheet
): CatalogBuilderMapping {
  const headers = sheet.headers;
  const columns: Partial<Record<ShopifyBuilderHeader, string>> = {};
  const defaults: CatalogBuilderDefaults = { ...DEFAULT_BUILDER_DEFAULTS };

  for (const [shopifyHeader, candidates] of FIELD_CANDIDATES) {
    const match = findCandidateHeader(headers, candidates);
    if (match !== undefined) {
      columns[shopifyHeader] = match;
    }
  }

  let groupByColumn = findCandidateHeader(headers, GROUP_BY_CANDIDATES) ?? "";
  if (!groupByColumn) {
    groupByColumn = columns.Title ?? columns.Handle ?? headers[0] ?? "";
  }

  const opt1ValMatch = findCandidateHeader(headers, OPTION1_VALUE_CANDIDATES);
  if (opt1ValMatch !== undefined) {
    columns["Option1 Value"] = opt1ValMatch;
    defaults.option1Name = inferDefaultOptionName(opt1ValMatch);
  }

  const excludedForOpt2 = new Set<string>();
  if (opt1ValMatch !== undefined) excludedForOpt2.add(opt1ValMatch);

  const opt2ValMatch = findCandidateHeader(
    headers,
    OPTION2_VALUE_CANDIDATES,
    excludedForOpt2
  );
  if (opt2ValMatch !== undefined) {
    columns["Option2 Value"] = opt2ValMatch;
    defaults.option2Name = inferDefaultOptionName(opt2ValMatch);
  }

  const excludedForOpt3 = new Set<string>();
  if (groupByColumn) excludedForOpt3.add(groupByColumn);
  if (opt1ValMatch !== undefined) excludedForOpt3.add(opt1ValMatch);
  if (opt2ValMatch !== undefined) excludedForOpt3.add(opt2ValMatch);

  const opt3ValMatch = findCandidateHeader(
    headers,
    OPTION3_VALUE_CANDIDATES,
    excludedForOpt3
  );
  if (opt3ValMatch !== undefined) {
    columns["Option3 Value"] = opt3ValMatch;
    defaults.option3Name = inferDefaultOptionName(opt3ValMatch);
  }

  return {
    groupByColumn,
    columns,
    defaults,
  };
}

function cleanText(raw: string): string {
  if (!raw) return "";
  return replaceSmartQuotes(raw).value.trim();
}

/**
 * Strip full <script>...</script> and <style>...</style> blocks (including
 * their inner code/text and unclosed trailing tags) from Body (HTML) so script
 * or CSS bodies never leak into Shopify product descriptions.
 */
export function sanitizeBodyHtml(raw: string): string {
  if (!raw) return "";
  return replaceSmartQuotes(raw)
    .value.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*$/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*$/gi, "")
    .trim();
}

function getCell(row: string[], colIdx: number): string {
  if (colIdx < 0 || colIdx >= row.length) return "";
  return row[colIdx] ?? "";
}

function formatMoneyField(raw: string): string {
  const cleaned = cleanText(raw);
  if (cleaned === "") return "";
  const parsed = parseFlexibleNumber(cleaned);
  if (parsed.value !== null && parsed.value >= 0) {
    return formatPrice(parsed.value);
  }
  return "";
}

function formatQtyField(raw: string, tracker: string): string {
  const cleaned = cleanText(raw);
  const isShopifyTracked = tracker.trim().toLowerCase() === "shopify";
  if (cleaned === "") {
    return isShopifyTracked ? "0" : "";
  }
  const parsed = parseFlexibleNumber(cleaned);
  if (parsed.value !== null) {
    return formatQuantity(parsed.value);
  }
  return isShopifyTracked ? "0" : "";
}

function formatGramsField(raw: string): string {
  const cleaned = cleanText(raw);
  if (cleaned === "") return "";
  const kgMatch = cleaned.match(/^(.+?)\s*(?:kg|kilograms?)$/i);
  if (kgMatch) {
    const parsedKg = parseFlexibleNumber(kgMatch[1].trim());
    if (parsedKg.value !== null) {
      return String(Math.max(0, Math.round(parsedKg.value * 1000)));
    }
  }
  const withoutUnit = cleaned.replace(/\s*(g|grams?)$/i, "").trim();
  const parsed = parseFlexibleNumber(withoutUnit);
  if (parsed.value !== null) {
    return String(Math.max(0, Math.round(parsed.value)));
  }
  return "";
}

function formatImageSrc(raw: string): string {
  const cleaned = cleanText(raw);
  if (cleaned === "") return "";
  const parts = cleaned.split(/,\s*(?=https?:\/\/)/i);
  return parts[0].trim();
}

function normalizeShopifyBoolean(raw: string, fallback: string): string {
  const s = cleanText(raw).toLowerCase();
  if (s === "") {
    const fb = cleanText(fallback);
    if (fb === "") return "";
    if (fb.toLowerCase() === "true") return "TRUE";
    if (fb.toLowerCase() === "false") return "FALSE";
    return fb;
  }
  if (
    s === "true" ||
    s === "1" ||
    s === "yes" ||
    s === "y" ||
    s === "published" ||
    s === "active"
  ) {
    return "TRUE";
  }
  if (
    s === "false" ||
    s === "0" ||
    s === "no" ||
    s === "n" ||
    s === "unpublished" ||
    s === "draft"
  ) {
    return "FALSE";
  }
  return cleanText(raw);
}

function normalizeInventoryPolicy(
  raw: string,
  fallback: "deny" | "continue"
): string {
  const s = cleanText(raw).toLowerCase();
  if (s === "deny" || s === "continue") return s;
  return fallback;
}

function normalizeStatus(
  raw: string,
  fallback: "active" | "draft" | "archived"
): string {
  const s = cleanText(raw).toLowerCase();
  if (s === "active" || s === "draft" || s === "archived") return s;
  if (s === "published" || s === "publish") return "active";
  return fallback;
}

function normalizeTracker(raw: string, fallback: string): string {
  const value = cleanText(raw) || cleanText(fallback);
  if (value.toLowerCase() === "shopify") return "shopify";
  return value;
}

function formatOptionComboDisplay(
  opt1: string,
  opt2: string,
  opt3: string
): string {
  const nonEmpty = [opt1.trim(), opt2.trim(), opt3.trim()].filter(Boolean);
  return nonEmpty.length > 0 ? nonEmpty.join(" / ") : "(blank options)";
}

interface SourceGroupEntry {
  sourceRowIndex: number;
  row: string[];
}

interface ProductGroup {
  rawGroupKey: string;
  entries: SourceGroupEntry[];
}

function getFirstNonEmptyInGroup(
  entries: SourceGroupEntry[],
  colIdx: number
): string {
  if (colIdx < 0) return "";
  for (const entry of entries) {
    const val = cleanText(getCell(entry.row, colIdx));
    if (val !== "") return val;
  }
  return "";
}

/**
 * Splits a Shopify catalog CSV matrix into daily chunks without EVER splitting
 * rows that share the same Handle across two chunks.
 */
export function splitCatalogIntoChunks(
  headers: string[],
  rows: string[][],
  maxVariantsPerChunk = SHOPIFY_DAILY_VARIANT_LIMIT,
  baseFileName = "skupatch-catalog"
): CatalogChunk[] {
  if (rows.length === 0) {
    return [];
  }

  const limit = Math.max(
    1,
    Math.floor(
      Number.isFinite(maxVariantsPerChunk)
        ? maxVariantsPerChunk
        : SHOPIFY_DAILY_VARIANT_LIMIT
    )
  );

  const cleanBase =
    baseFileName
      .trim()
      .replace(/\.csv$/i, "")
      .trim() || "skupatch-catalog";

  const handleColIdx = findHeaderIndex(headers, "Handle");
  const effectiveHandleIdx = handleColIdx !== -1 ? handleColIdx : 0;

  // Group all rows by Handle while preserving first-seen Handle order and
  // relative row order within each Handle (hard invariant: same Handle never split).
  const blockOrder: string[] = [];
  const blockMap = new Map<string, { handle: string; rows: string[][] }>();

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rawHandle = (row[effectiveHandleIdx] ?? "").trim();
    const key =
      rawHandle !== ""
        ? `h:${rawHandle.toLowerCase()}`
        : blockOrder.length > 0
          ? blockOrder[blockOrder.length - 1]
          : `empty:${i}`;

    const existing = blockMap.get(key);
    if (existing) {
      existing.rows.push([...row]);
    } else {
      blockOrder.push(key);
      blockMap.set(key, {
        handle: rawHandle,
        rows: [[...row]],
      });
    }
  }

  const chunks: CatalogChunk[] = [];
  let currentHandles: string[] = [];
  let currentRows: string[][] = [];

  const flushChunk = (): void => {
    if (currentRows.length === 0) return;
    const dayNumber = chunks.length + 1;
    chunks.push({
      dayNumber,
      label: `Day ${dayNumber}`,
      fileName: `${cleanBase}-day-${dayNumber}.csv`,
      productCount: currentHandles.length,
      rowCount: currentRows.length,
      handles: currentHandles,
      rows: currentRows,
      csv: serializeToCsv(headers, currentRows),
    });
    currentHandles = [];
    currentRows = [];
  };

  for (const key of blockOrder) {
    const block = blockMap.get(key)!;
    if (
      currentRows.length > 0 &&
      currentRows.length + block.rows.length > limit
    ) {
      flushChunk();
    }
    currentHandles.push(block.handle);
    currentRows.push(...block.rows);
  }

  flushChunk();
  return chunks;
}

/**
 * Mode 2 Engine: Builds a Shopify-ready, variant-safe product catalog CSV from
 * a raw supplier or WooCommerce spreadsheet, including duplicate option detection,
 * inline override support, and Handle-safe daily chunking.
 */
export function buildShopifyCatalog(
  sheet: ParsedSheet,
  mapping: CatalogBuilderMapping,
  optionOverrides?: Record<number, OptionCellOverride>,
  maxVariantsPerChunk = SHOPIFY_DAILY_VARIANT_LIMIT
): CatalogBuildResult {
  const headers: string[] = [...SHOPIFY_BUILDER_HEADERS];
  const effectiveLimit = Math.max(
    1,
    Math.floor(
      Number.isFinite(maxVariantsPerChunk)
        ? maxVariantsPerChunk
        : SHOPIFY_DAILY_VARIANT_LIMIT
    )
  );

  if (sheet.rows.length === 0) {
    return {
      headers,
      rows: [],
      rowMeta: [],
      productCount: 0,
      variantRowCount: 0,
      duplicateIssues: [],
      duplicateRowIndices: [],
      exceedsDailyLimit: false,
      chunks: [],
      csv: serializeToCsv(headers, []),
    };
  }

  const colIndex = (field: ShopifyBuilderHeader): number => {
    const mappedName = mapping.columns[field];
    if (!mappedName) return -1;
    return findHeaderIndex(sheet.headers, mappedName);
  };

  const groupByIdx = mapping.groupByColumn
    ? findHeaderIndex(sheet.headers, mapping.groupByColumn)
    : -1;

  const idxHandle = colIndex("Handle");
  const idxTitle = colIndex("Title");
  const idxBody = colIndex("Body (HTML)");
  const idxVendor = colIndex("Vendor");
  const idxCategory = colIndex("Product Category");
  const idxType = colIndex("Type");
  const idxTags = colIndex("Tags");
  const idxPublished = colIndex("Published");
  const idxOpt1Name = colIndex("Option1 Name");
  const idxOpt1Val = colIndex("Option1 Value");
  const idxOpt2Name = colIndex("Option2 Name");
  const idxOpt2Val = colIndex("Option2 Value");
  const idxOpt3Name = colIndex("Option3 Name");
  const idxOpt3Val = colIndex("Option3 Value");
  const idxSku = colIndex("Variant SKU");
  const idxGrams = colIndex("Variant Grams");
  const idxTracker = colIndex("Variant Inventory Tracker");
  const idxQty = colIndex("Variant Inventory Qty");
  const idxPolicy = colIndex("Variant Inventory Policy");
  const idxFulfillment = colIndex("Variant Fulfillment Service");
  const idxPrice = colIndex("Variant Price");
  const idxCompareAt = colIndex("Variant Compare At Price");
  const idxShipping = colIndex("Variant Requires Shipping");
  const idxTaxable = colIndex("Variant Taxable");
  const idxBarcode = colIndex("Variant Barcode");
  const idxImageSrc = colIndex("Image Src");
  const idxImageAlt = colIndex("Image Alt Text");
  const idxCost = colIndex("Cost per item");
  const idxStatus = colIndex("Status");

  // 1. Group source rows by groupByColumn (preserving order of first appearance).
  const groupOrder: string[] = [];
  const groups = new Map<string, ProductGroup>();

  for (let sourceRowIndex = 0; sourceRowIndex < sheet.rows.length; sourceRowIndex++) {
    const row = sheet.rows[sourceRowIndex];
    if (row.every((cell) => cell.trim() === "")) {
      continue;
    }

    const rawGroup = cleanText(getCell(row, groupByIdx));
    const rawTitle = cleanText(getCell(row, idxTitle));

    let mapKey: string;
    let displayGroupKey: string;

    if (rawGroup !== "") {
      mapKey = rawGroup.toLowerCase();
      displayGroupKey = rawGroup;
    } else if (rawTitle !== "") {
      mapKey = rawTitle.toLowerCase();
      displayGroupKey = rawTitle;
    } else {
      mapKey = `__row_${sourceRowIndex}`;
      displayGroupKey = "";
    }

    const existing = groups.get(mapKey);
    if (existing) {
      existing.entries.push({ sourceRowIndex, row });
    } else {
      groupOrder.push(mapKey);
      groups.set(mapKey, {
        rawGroupKey: displayGroupKey,
        entries: [{ sourceRowIndex, row }],
      });
    }
  }

  // 2. Build Shopify output rows and row metadata per product group.
  const outputRows: string[][] = [];
  const rowMeta: BuiltCatalogRowMeta[] = [];
  const duplicateIssues: DuplicateOptionIssue[] = [];
  const duplicateRowIndexSet = new Set<number>();
  const usedHandles = new Set<string>();

  for (const mapKey of groupOrder) {
    const group = groups.get(mapKey)!;
    const entries = group.entries;

    // Generate clean, unique URL-safe Handle for this group.
    const rawHandle = getFirstNonEmptyInGroup(entries, idxHandle);
    const rawTitle = getFirstNonEmptyInGroup(entries, idxTitle);
    const rawSku = getFirstNonEmptyInGroup(entries, idxSku);

    const handleSeed = rawHandle || rawTitle || group.rawGroupKey || rawSku;
    const baseSlug = slugifyHandle(handleSeed);
    let handle = baseSlug;
    let disambiguator = 2;
    while (usedHandles.has(handle)) {
      handle = `${baseSlug}-${disambiguator}`;
      disambiguator += 1;
    }
    usedHandles.add(handle);

    const productTitle = rawTitle || group.rawGroupKey || handle;
    let bodyHtml = "";
    if (idxBody >= 0) {
      for (const entry of entries) {
        const sanitized = sanitizeBodyHtml(getCell(entry.row, idxBody));
        if (sanitized !== "") {
          bodyHtml = sanitized;
          break;
        }
      }
    }
    const vendor =
      getFirstNonEmptyInGroup(entries, idxVendor) ||
      cleanText(mapping.defaults.vendor ?? "");
    const productCategory = getFirstNonEmptyInGroup(entries, idxCategory);
    const productType = getFirstNonEmptyInGroup(entries, idxType);
    const tags = getFirstNonEmptyInGroup(entries, idxTags);
    const published = normalizeShopifyBoolean(
      getFirstNonEmptyInGroup(entries, idxPublished),
      mapping.defaults.published
    );
    const status = normalizeStatus(
      getFirstNonEmptyInGroup(entries, idxStatus),
      mapping.defaults.status
    );

    // Pre-compute raw option values and names, then compact blank Option slots
    // left-to-right per product so Shopify never receives an empty Option1 with
    // populated Option2/Option3 (or empty Option2 with populated Option3).
    const groupStartOutputIdx = outputRows.length;
    const rawOptNames: [string, string, string] = [
      getFirstNonEmptyInGroup(entries, idxOpt1Name) ||
        cleanText(mapping.defaults.option1Name),
      getFirstNonEmptyInGroup(entries, idxOpt2Name) ||
        cleanText(mapping.defaults.option2Name),
      getFirstNonEmptyInGroup(entries, idxOpt3Name) ||
        cleanText(mapping.defaults.option3Name),
    ];

    const rawSlotsByEntry = entries.map((entry) => [
      cleanText(getCell(entry.row, idxOpt1Val)),
      cleanText(getCell(entry.row, idxOpt2Val)),
      cleanText(getCell(entry.row, idxOpt3Val)),
    ]);

    const activeRawSlotIndices = [0, 1, 2].filter((slotIdx) =>
      rawSlotsByEntry.some((vals) => vals[slotIdx] !== "")
    );

    const compactedInitialNames: [string, string, string] =
      activeRawSlotIndices.length > 0
        ? [
            rawOptNames[activeRawSlotIndices[0]] ?? "",
            activeRawSlotIndices[1] !== undefined
              ? (rawOptNames[activeRawSlotIndices[1]] ?? "")
              : "",
            activeRawSlotIndices[2] !== undefined
              ? (rawOptNames[activeRawSlotIndices[2]] ?? "")
              : "",
          ]
        : [...rawOptNames];

    const preparedVariants = entries.map((entry, idxInGroup) => {
      const outputRowIndex = groupStartOutputIdx + idxInGroup;
      const override = optionOverrides?.[outputRowIndex];
      const rawVals = rawSlotsByEntry[idxInGroup];

      let opt1Val =
        activeRawSlotIndices[0] !== undefined
          ? rawVals[activeRawSlotIndices[0]]
          : "";
      let opt2Val =
        activeRawSlotIndices[1] !== undefined
          ? rawVals[activeRawSlotIndices[1]]
          : "";
      let opt3Val =
        activeRawSlotIndices[2] !== undefined
          ? rawVals[activeRawSlotIndices[2]]
          : "";

      if (override?.option1Value !== undefined) {
        opt1Val = cleanText(override.option1Value);
      }
      if (override?.option2Value !== undefined) {
        opt2Val = cleanText(override.option2Value);
      }
      if (override?.option3Value !== undefined) {
        opt3Val = cleanText(override.option3Value);
      }

      return {
        entry,
        idxInGroup,
        outputRowIndex,
        opt1Val,
        opt2Val,
        opt3Val,
      };
    });

    // Re-compact left-to-right if inline overrides emptied an earlier slot while a later slot still has values.
    const activeFinalSlotIndices = [0, 1, 2].filter((slotIdx) =>
      preparedVariants.some((v) => {
        const val =
          slotIdx === 0 ? v.opt1Val : slotIdx === 1 ? v.opt2Val : v.opt3Val;
        return val !== "";
      })
    );

    let resolvedOpt1Name = compactedInitialNames[0];
    let resolvedOpt2Name = compactedInitialNames[1];
    let resolvedOpt3Name = compactedInitialNames[2];

    const needsPostOverrideCompaction =
      activeFinalSlotIndices.length > 0 &&
      activeFinalSlotIndices.some((slotIdx, pos) => slotIdx !== pos);

    if (needsPostOverrideCompaction) {
      const nextNames: [string, string, string] = [
        compactedInitialNames[activeFinalSlotIndices[0]] ?? "",
        activeFinalSlotIndices[1] !== undefined
          ? (compactedInitialNames[activeFinalSlotIndices[1]] ?? "")
          : "",
        activeFinalSlotIndices[2] !== undefined
          ? (compactedInitialNames[activeFinalSlotIndices[2]] ?? "")
          : "",
      ];
      resolvedOpt1Name = nextNames[0];
      resolvedOpt2Name = nextNames[1];
      resolvedOpt3Name = nextNames[2];

      for (const variant of preparedVariants) {
        const cur = [variant.opt1Val, variant.opt2Val, variant.opt3Val];
        variant.opt1Val =
          activeFinalSlotIndices[0] !== undefined
            ? cur[activeFinalSlotIndices[0]]
            : "";
        variant.opt2Val =
          activeFinalSlotIndices[1] !== undefined
            ? cur[activeFinalSlotIndices[1]]
            : "";
        variant.opt3Val =
          activeFinalSlotIndices[2] !== undefined
            ? cur[activeFinalSlotIndices[2]]
            : "";
      }
    }

    const hasOpt1Val = preparedVariants.some((v) => v.opt1Val !== "");
    const hasOpt2Val = preparedVariants.some((v) => v.opt2Val !== "");
    const hasOpt3Val = preparedVariants.some((v) => v.opt3Val !== "");

    let parentOpt1Name = "";
    let parentOpt2Name = "";
    let parentOpt3Name = "";

    const isSingleVariantWithoutOptions =
      preparedVariants.length === 1 &&
      !hasOpt1Val &&
      !hasOpt2Val &&
      !hasOpt3Val;

    if (isSingleVariantWithoutOptions) {
      parentOpt1Name = "Title";
      preparedVariants[0].opt1Val = "Default Title";
    } else {
      if (hasOpt1Val) {
        parentOpt1Name = resolvedOpt1Name || "Option 1";
      } else if (
        preparedVariants.length > 1 &&
        !hasOpt2Val &&
        !hasOpt3Val &&
        resolvedOpt1Name
      ) {
        parentOpt1Name = resolvedOpt1Name;
      }
      if (hasOpt2Val) {
        parentOpt2Name = resolvedOpt2Name || "Option 2";
      }
      if (hasOpt3Val) {
        parentOpt3Name = resolvedOpt3Name || "Option 3";
      }
    }

    // Duplicate option detection within this Handle (after overrides).
    const comboMap = new Map<
      string,
      {
        optionCombo: string;
        rowIndices: number[];
      }
    >();

    for (const variant of preparedVariants) {
      const o1 = variant.opt1Val.trim().toLowerCase();
      const o2 = variant.opt2Val.trim().toLowerCase();
      const o3 = variant.opt3Val.trim().toLowerCase();
      const comboKey = `${handle}::${o1}|${o2}|${o3}`;

      const existing = comboMap.get(comboKey);
      if (existing) {
        existing.rowIndices.push(variant.outputRowIndex);
      } else {
        comboMap.set(comboKey, {
          optionCombo: formatOptionComboDisplay(
            variant.opt1Val,
            variant.opt2Val,
            variant.opt3Val
          ),
          rowIndices: [variant.outputRowIndex],
        });
      }
    }

    const dupKeyByRow = new Map<number, string>();
    for (const [comboKey, info] of comboMap.entries()) {
      if (info.rowIndices.length >= 2) {
        duplicateIssues.push({
          handle,
          productTitle,
          optionCombo: info.optionCombo,
          rowIndices: [...info.rowIndices],
        });
        for (const rIdx of info.rowIndices) {
          duplicateRowIndexSet.add(rIdx);
          dupKeyByRow.set(rIdx, comboKey);
        }
      }
    }

    // Emit Shopify rows for this group.
    for (const variant of preparedVariants) {
      const { entry, idxInGroup, outputRowIndex, opt1Val, opt2Val, opt3Val } =
        variant;
      const isParentRow = idxInGroup === 0;
      const srcRow = entry.row;

      const sku = cleanText(getCell(srcRow, idxSku));
      const grams = formatGramsField(getCell(srcRow, idxGrams));
      const tracker = normalizeTracker(
        getCell(srcRow, idxTracker),
        mapping.defaults.inventoryTracker
      );
      const qty = formatQtyField(getCell(srcRow, idxQty), tracker);
      const policy = normalizeInventoryPolicy(
        getCell(srcRow, idxPolicy),
        mapping.defaults.inventoryPolicy
      );
      const fulfillment =
        cleanText(getCell(srcRow, idxFulfillment)) ||
        cleanText(mapping.defaults.fulfillmentService);
      const price = formatMoneyField(getCell(srcRow, idxPrice));
      const compareAtPrice = formatMoneyField(getCell(srcRow, idxCompareAt));
      const requiresShipping = normalizeShopifyBoolean(
        getCell(srcRow, idxShipping),
        mapping.defaults.requiresShipping
      );
      const taxable = normalizeShopifyBoolean(
        getCell(srcRow, idxTaxable),
        mapping.defaults.taxable
      );
      const barcode = cleanText(getCell(srcRow, idxBarcode));
      const imageSrc = formatImageSrc(getCell(srcRow, idxImageSrc));
      const imageAlt = cleanText(getCell(srcRow, idxImageAlt));
      const costPerItem = formatMoneyField(getCell(srcRow, idxCost));

      const valuesByHeader: Record<ShopifyBuilderHeader, string> = {
        Handle: handle,
        Title: productTitle,
        "Body (HTML)": bodyHtml,
        Vendor: vendor,
        "Product Category": productCategory,
        Type: productType,
        Tags: tags,
        Published: published,
        "Option1 Name": parentOpt1Name,
        "Option1 Value": opt1Val,
        "Option2 Name": parentOpt2Name,
        "Option2 Value": opt2Val,
        "Option3 Name": parentOpt3Name,
        "Option3 Value": opt3Val,
        "Variant SKU": sku,
        "Variant Grams": grams,
        "Variant Inventory Tracker": tracker,
        "Variant Inventory Qty": qty,
        "Variant Inventory Policy": policy,
        "Variant Fulfillment Service": fulfillment,
        "Variant Price": price,
        "Variant Compare At Price": compareAtPrice,
        "Variant Requires Shipping": requiresShipping,
        "Variant Taxable": taxable,
        "Variant Barcode": barcode,
        "Image Src": imageSrc,
        "Image Alt Text": imageAlt,
        "Cost per item": costPerItem,
        Status: status,
      };

      const builtRow = SHOPIFY_BUILDER_HEADERS.map((header) => {
        if (!isParentRow && SHOPIFY_PARENT_ONLY_HEADERS.has(header)) {
          return "";
        }
        return valuesByHeader[header];
      });

      outputRows.push(builtRow);

      const dupKey = dupKeyByRow.get(outputRowIndex) ?? "";
      rowMeta.push({
        outputRowIndex,
        sourceRowIndex: entry.sourceRowIndex,
        handle,
        isParentRow,
        title: isParentRow ? productTitle : "",
        sku,
        option1Value: opt1Val,
        option2Value: opt2Val,
        option3Value: opt3Val,
        price,
        qty,
        isDuplicateOption: dupKey !== "",
        duplicateKey: dupKey,
      });
    }
  }

  const duplicateRowIndices = Array.from(duplicateRowIndexSet).sort(
    (a, b) => a - b
  );
  const chunks = splitCatalogIntoChunks(headers, outputRows, effectiveLimit);
  const exceedsDailyLimit = outputRows.length > effectiveLimit;
  const csv = serializeToCsv(headers, outputRows);

  return {
    headers,
    rows: outputRows,
    rowMeta,
    productCount: groupOrder.length,
    variantRowCount: outputRows.length,
    duplicateIssues,
    duplicateRowIndices,
    exceedsDailyLimit,
    chunks,
    csv,
  };
}
