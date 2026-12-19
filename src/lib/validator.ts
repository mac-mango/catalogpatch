import {
  ParsedSheet,
  OFFICIAL_SHOPIFY_HEADERS,
  SHOPIFY_NUMERIC_HEADERS,
  VALID_INVENTORY_POLICIES,
  serializeToCsv,
  hasSmartQuotes,
  replaceSmartQuotes,
  findHeaderIndex,
  parseFlexibleNumber,
  formatPrice,
} from "./shopifySchema";
import { SHOPIFY_INVENTORY_CSV_HEADERS } from "./patcher";

export type ValidationIssueCode =
  | "NON_CONTIGUOUS_HANDLES"
  | "SCIENTIFIC_NOTATION_BARCODE"
  | "SMART_QUOTES"
  | "EUROPEAN_DECIMAL_COMMA"
  | "INVALID_INVENTORY_POLICY"
  | "BLANK_INVENTORY_QTY"
  | "DUPLICATE_OPTION_COMBO"
  | "HEADER_ISSUE"
  | "MALFORMED_IMAGE_URL"
  | "INVALID_STATUS";

export type IssueSeverity = "error" | "warning";

export interface ValidationIssue {
  id: string;
  code: ValidationIssueCode;
  severity: IssueSeverity;
  autoFixable: boolean;
  title: string;
  description: string;
  /** 1-based CSV row numbers where row 1 is header, row 2 is first data row, or 1 for header issues */
  rowNumbers: number[];
  /** 0-based index into sheet.rows when tied to a specific row */
  rowIndex?: number;
  colIndex?: number;
  columnName?: string;
  currentValue?: string;
  suggestedValue?: string;
  handle?: string;
}

export interface CheckCategorySummary {
  code: ValidationIssueCode;
  label: string;
  description: string;
  status: "pass" | "fail" | "warn";
  issueCount: number;
  autoFixableCount: number;
  manualCount: number;
}

export interface ValidationReport {
  issues: ValidationIssue[];
  categories: CheckCategorySummary[];
  summary: {
    totalRows: number;
    totalIssues: number;
    errorCount: number;
    warningCount: number;
    autoFixableCount: number;
    manualCount: number;
    passedCategories: number;
    totalCategories: number;
    readyForShopify: boolean;
  };
}

export interface ValidatorCellEdit {
  rowIndex: number;
  colIndex: number;
  value: string;
}

export interface ValidatorFixOptions {
  categories?: ValidationIssueCode[];
  defaultInventoryPolicy?: "deny" | "continue";
  cellEdits?: ValidatorCellEdit[];
}

export interface AppliedFixSummary {
  code: ValidationIssueCode;
  label: string;
  count: number;
}

export interface ValidatorFixResult {
  fixedSheet: ParsedSheet;
  beforeReport: ValidationReport;
  afterReport: ValidationReport;
  fixedIssueCount: number;
  remainingManualCount: number;
  appliedFixes: AppliedFixSummary[];
  fixedCsv: string;
}

interface CategoryMetadata {
  code: ValidationIssueCode;
  label: string;
  description: string;
}

const CATEGORY_METADATA: readonly CategoryMetadata[] = [
  {
    code: "NON_CONTIGUOUS_HANDLES",
    label: "Non-Contiguous Handles",
    description:
      "All rows sharing a product Handle must appear consecutively in one unbroken block.",
  },
  {
    code: "SCIENTIFIC_NOTATION_BARCODE",
    label: "Scientific Notation Barcodes",
    description:
      "Barcodes corrupted by Excel into scientific notation (e.g. 8.01E+12) have permanently truncated digits.",
  },
  {
    code: "SMART_QUOTES",
    label: "Curly / Smart Quotes",
    description:
      "Typographic smart quotes in headers or cells can break CSV parsing, HTML attributes, or option matching.",
  },
  {
    code: "EUROPEAN_DECIMAL_COMMA",
    label: "Price & Number Formatting",
    description:
      "Numeric price, cost, and weight columns must use plain dot decimals (39.95) with no comma decimals or currency symbols.",
  },
  {
    code: "INVALID_INVENTORY_POLICY",
    label: "Invalid Inventory Policy",
    description:
      "Variant Inventory Policy must be lowercase 'deny' or 'continue' on active variant rows.",
  },
  {
    code: "BLANK_INVENTORY_QTY",
    label: "Invalid / Blank Inventory Qty",
    description:
      "Rows tracked by 'shopify' require a non-negative integer Variant Inventory Qty value.",
  },
  {
    code: "DUPLICATE_OPTION_COMBO",
    label: "Duplicate Option Combinations",
    description:
      "Variants within the same Handle must each have a unique (Option1, Option2, Option3) value tuple.",
  },
  {
    code: "HEADER_ISSUE",
    label: "Header Formatting & Schema",
    description:
      "Verifies required Shopify columns (Handle, Title), stray header whitespace, and official header names.",
  },
  {
    code: "MALFORMED_IMAGE_URL",
    label: "Malformed Image URLs",
    description:
      "Image Src and Variant Image values must be valid http:// or https:// URLs without whitespace.",
  },
  {
    code: "INVALID_STATUS",
    label: "Invalid Product Status",
    description:
      "Status must be lowercase 'active', 'draft', or 'archived' (Shopify rejects uppercase or custom statuses).",
  },
] as const;

const CATEGORY_LABEL_MAP: Record<ValidationIssueCode, string> = CATEGORY_METADATA.reduce(
  (acc, item) => {
    acc[item.code] = item.label;
    return acc;
  },
  {} as Record<ValidationIssueCode, string>
);

const ALL_AUTO_FIXABLE_CATEGORIES: readonly ValidationIssueCode[] = [
  "HEADER_ISSUE",
  "SMART_QUOTES",
  "EUROPEAN_DECIMAL_COMMA",
  "INVALID_INVENTORY_POLICY",
  "BLANK_INVENTORY_QTY",
  "MALFORMED_IMAGE_URL",
  "INVALID_STATUS",
  "NON_CONTIGUOUS_HANDLES",
];

const VALID_SHOPIFY_STATUSES = new Set(["active", "draft", "archived"]);

const AUTO_FIX_STATUS_ALIASES: Readonly<Record<string, "active" | "draft" | "archived">> = {
  active: "active",
  published: "active",
  publish: "active",
  enabled: "active",
  live: "active",
  draft: "draft",
  unpublished: "draft",
  hidden: "draft",
  disabled: "draft",
  archived: "archived",
  archive: "archived",
};

const NON_NEGATIVE_INT_RE = /^\d+$/;
const NEGATIVE_INT_RE = /^-\d+$/;

const NUMERIC_HEADER_LOWER_SET = new Set(
  SHOPIFY_NUMERIC_HEADERS.map((header) => header.trim().toLowerCase())
);

const IMAGE_URL_HEADER_LOWER_SET = new Set(["image src", "variant image"]);

const SCIENTIFIC_NOTATION_RE = /^[+-]?\d+(?:[.,]\d+)?[eE][+-]?\d+$/;

const EU_SIMPLE_DECIMAL_RE = /^-?\d+,\d{1,2}$/;
const EU_DOT_THOUSANDS_DECIMAL_RE = /^-?\d{1,3}(?:\.\d{3})+,\d{1,2}$/;
const EU_SPACE_THOUSANDS_DECIMAL_RE = /^-?\d{1,3}(?:[\s\u00A0]\d{3})+,\d{1,2}$/;

const PROTOCOL_RELATIVE_URL_RE =
  /^\/\/(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?::\d{1,5})?(?:\/\S*)?$/i;
const BARE_DOMAIN_URL_RE =
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}(?::\d{1,5})?\/\S+$/i;

const OFFICIAL_HEADERS_ARRAY = Array.from(OFFICIAL_SHOPIFY_HEADERS);

const OFFICIAL_HEADER_BY_LOWER = new Map<string, string>(
  OFFICIAL_HEADERS_ARRAY.map((header) => [header.toLowerCase(), header])
);

const OFFICIAL_HEADER_BY_COMPACT = new Map<string, string>(
  OFFICIAL_HEADERS_ARRAY.map((header) => [compactHeaderKey(header), header])
);

const COMMON_HEADER_ALIASES: Readonly<Record<string, string>> = {
  "variant compare-at price": "Variant Compare At Price",
  "compare at price": "Variant Compare At Price",
  "compare-at price": "Variant Compare At Price",
  msrp: "Variant Compare At Price",
  sku: "Variant SKU",
  "product sku": "Variant SKU",
  "item sku": "Variant SKU",
  price: "Variant Price",
  "retail price": "Variant Price",
  "sale price": "Variant Price",
  barcode: "Variant Barcode",
  upc: "Variant Barcode",
  ean: "Variant Barcode",
  gtin: "Variant Barcode",
  isbn: "Variant Barcode",
  cost: "Cost per item",
  "unit cost": "Cost per item",
  cogs: "Cost per item",
  qty: "Variant Inventory Qty",
  quantity: "Variant Inventory Qty",
  stock: "Variant Inventory Qty",
  inventory: "Variant Inventory Qty",
  "inventory qty": "Variant Inventory Qty",
  "inventory quantity": "Variant Inventory Qty",
  "inventory policy": "Variant Inventory Policy",
  "inventory tracker": "Variant Inventory Tracker",
  "fulfillment service": "Variant Fulfillment Service",
  grams: "Variant Grams",
  weight: "Variant Grams",
  "weight grams": "Variant Grams",
  description: "Body (HTML)",
  body: "Body (HTML)",
  "body html": "Body (HTML)",
  "product description": "Body (HTML)",
  "product type": "Type",
  category: "Product Category",
  brand: "Vendor",
  image: "Image Src",
  "image url": "Image Src",
  "image link": "Image Src",
  "image alt": "Image Alt Text",
  "alt text": "Image Alt Text",
  "variant image url": "Variant Image",
  "product title": "Title",
  "product name": "Title",
  name: "Title",
  slug: "Handle",
  "url handle": "Handle",
  "requires shipping": "Variant Requires Shipping",
  taxable: "Variant Taxable",
  "option 1 name": "Option1 Name",
  "option 1 value": "Option1 Value",
  "option 2 name": "Option2 Name",
  "option 2 value": "Option2 Value",
  "option 3 name": "Option3 Name",
  "option 3 value": "Option3 Value",
};

function compactHeaderKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function getCell(row: readonly string[], colIndex: number): string {
  if (colIndex < 0 || colIndex >= row.length) return "";
  return row[colIndex] ?? "";
}

function toCsvRowNumber(rowIndex: number): number {
  return rowIndex + 2;
}

function formatRowNumberList(rowNumbers: readonly number[], maxVisible = 8): string {
  if (rowNumbers.length <= maxVisible) {
    return rowNumbers.join(", ");
  }
  const head = rowNumbers.slice(0, maxVisible).join(", ");
  return `${head} (+${rowNumbers.length - maxVisible} more)`;
}

function findMatchingHeaderIndices(
  headers: readonly string[],
  lowerTargets: ReadonlySet<string>
): number[] {
  const indices: number[] = [];
  for (let i = 0; i < headers.length; i++) {
    const normalized = (headers[i] ?? "").trim().toLowerCase();
    if (lowerTargets.has(normalized)) {
      indices.push(i);
    }
  }
  return indices;
}

function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = new Array<number>(b.length + 1);
  let curr = new Array<number>(b.length + 1);

  for (let j = 0; j <= b.length; j++) {
    prev[j] = j;
  }

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    const aChar = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = aChar === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[b.length];
}

function suggestOfficialHeader(trimmedHeader: string): string | undefined {
  if (!trimmedHeader) return undefined;

  const lower = trimmedHeader.toLowerCase();

  const exactCaseInsensitive = OFFICIAL_HEADER_BY_LOWER.get(lower);
  if (exactCaseInsensitive) return exactCaseInsensitive;

  const aliasMatch = COMMON_HEADER_ALIASES[lower];
  if (aliasMatch) return aliasMatch;

  const compact = compactHeaderKey(trimmedHeader);
  if (compact) {
    const compactMatch = OFFICIAL_HEADER_BY_COMPACT.get(compact);
    if (compactMatch) return compactMatch;
  }

  if (lower.length >= 4) {
    let bestCandidate: string | undefined;
    let bestDistance = Infinity;
    const maxDistance = lower.length <= 6 ? 1 : 2;

    for (const candidate of OFFICIAL_HEADERS_ARRAY) {
      const candLower = candidate.toLowerCase();
      if (Math.abs(candLower.length - lower.length) > maxDistance) continue;
      const dist = levenshteinDistance(lower, candLower);
      if (dist <= maxDistance && dist < bestDistance) {
        bestDistance = dist;
        bestCandidate = candidate;
      }
    }

    if (bestCandidate) return bestCandidate;
  }

  return undefined;
}

/**
 * Detect European decimal comma notation (e.g. "39,95", "1.299,50", "€19,99")
 * OR currency symbols/ISO codes in numeric Shopify fields (e.g. "$199.00", "199.00 USD")
 * and return the plain dot-decimal Shopify representation, or null if already clean.
 */
function detectEuropeanDecimalComma(raw: string): string | null {
  if (!raw || raw.trim() === "") return null;

  const trimmed = raw.trim();
  // Already a clean plain Shopify number (e.g. "39.95", "460", "0")
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) {
    return null;
  }

  let s = replaceSmartQuotes(raw).value.trim();
  if (!s) return null;

  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }

  // Strip leading or trailing currency symbols / ISO codes while keeping any negative sign.
  let cleaned = s
    .replace(/^(?:(?:EUR|USD|GBP|CAD|AUD|NZD|CHF|INR|JPY|PLN|SEK|NOK|DKK)\s*|[€$£¥₹]\s*)/i, "")
    .replace(/(?:\s*(?:EUR|USD|GBP|CAD|AUD|NZD|CHF|INR|JPY|PLN|SEK|NOK|DKK)|\s*[€$£¥₹])$/i, "")
    .trim();

  // Also handle "-€19,99" or "- EUR 19,99"
  cleaned = cleaned
    .replace(/^(-)\s*(?:(?:EUR|USD|GBP|CAD|AUD|NZD|CHF|INR|JPY|PLN|SEK|NOK|DKK)\s*|[€$£¥₹]\s*)/i, "$1")
    .trim();

  if (EU_SIMPLE_DECIMAL_RE.test(cleaned)) {
    return cleaned.replace(",", ".");
  }

  if (EU_DOT_THOUSANDS_DECIMAL_RE.test(cleaned)) {
    return cleaned.replace(/\./g, "").replace(",", ".");
  }

  if (EU_SPACE_THOUSANDS_DECIMAL_RE.test(cleaned)) {
    return cleaned.replace(/[\s\u00A0]/g, "").replace(",", ".");
  }

  // Catch currency symbols / ISO codes / US thousands commas on dot-decimal values (e.g. "$199.00", "199.00 USD", "$1,299.50")
  const hasCurrencyOrThousands =
    /[$€£¥₹]|(?:USD|EUR|GBP|CAD|AUD|NZD|CHF|INR|JPY|PLN|SEK|NOK|DKK)/i.test(s) ||
    /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(cleaned);
  if (hasCurrencyOrThousands) {
    const parsed = parseFlexibleNumber(s);
    if (parsed.value !== null) {
      return Number.isInteger(parsed.value) && !s.includes(".") && !s.includes(",")
        ? String(parsed.value)
        : formatPrice(parsed.value);
    }
  }

  return null;
}

function isValidHttpImageUrl(raw: string): boolean {
  if (/\s/.test(raw)) return false;
  if (!/^https?:\/\//i.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.hostname.length > 0
    );
  } catch {
    return false;
  }
}

/**
 * Return an auto-fixed https:// URL for protocol-relative ("//...") or bare-domain URLs
 * ("cdn.example.com/img.jpg"), or null when the URL is already valid or cannot be auto-fixed.
 */
function getAutoFixedImageUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || isValidHttpImageUrl(raw)) return null;
  if (/\s/.test(trimmed)) return null;

  if (PROTOCOL_RELATIVE_URL_RE.test(trimmed)) {
    return `https:${trimmed}`;
  }

  if (BARE_DOMAIN_URL_RE.test(trimmed)) {
    return `https://${trimmed}`;
  }

  return null;
}

interface NonContiguousHandleInfo {
  key: string;
  displayHandle: string;
  rowIndices: number[];
  firstDisjointRowIndex: number;
  blockCount: number;
}

function findNonContiguousHandles(
  rows: readonly string[][],
  handleCol: number
): NonContiguousHandleInfo[] {
  if (handleCol === -1) return [];

  interface Tracker {
    displayHandle: string;
    rowIndices: number[];
    firstDisjointRowIndex: number | null;
    blockCount: number;
  }

  const trackers = new Map<string, Tracker>();
  let lastNonEmptyHandleKey: string | null = null;

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const trimmed = getCell(rows[rowIndex], handleCol).trim();
    if (!trimmed) continue;

    const key = trimmed.toLowerCase();
    const existing = trackers.get(key);

    if (!existing) {
      trackers.set(key, {
        displayHandle: trimmed,
        rowIndices: [rowIndex],
        firstDisjointRowIndex: null,
        blockCount: 1,
      });
    } else {
      existing.rowIndices.push(rowIndex);
      if (lastNonEmptyHandleKey !== null && lastNonEmptyHandleKey !== key) {
        existing.blockCount += 1;
        if (existing.firstDisjointRowIndex === null) {
          existing.firstDisjointRowIndex = rowIndex;
        }
      }
    }

    lastNonEmptyHandleKey = key;
  }

  const result: NonContiguousHandleInfo[] = [];
  for (const [key, tracker] of trackers.entries()) {
    if (tracker.firstDisjointRowIndex !== null) {
      result.push({
        key,
        displayHandle: tracker.displayHandle,
        rowIndices: tracker.rowIndices,
        firstDisjointRowIndex: tracker.firstDisjointRowIndex,
        blockCount: tracker.blockCount,
      });
    }
  }

  return result;
}

function isPureImageOnlyRow(
  row: readonly string[],
  opt1Col: number,
  opt2Col: number,
  opt3Col: number,
  skuCol: number,
  priceCol: number
): boolean {
  return (
    getCell(row, opt1Col).trim() === "" &&
    getCell(row, opt2Col).trim() === "" &&
    getCell(row, opt3Col).trim() === "" &&
    getCell(row, skuCol).trim() === "" &&
    getCell(row, priceCol).trim() === ""
  );
}

/**
 * Run all 9 Shopify pre-flight validation checks against a parsed CSV/spreadsheet.
 */
export function auditShopifyCsv(sheet: ParsedSheet): ValidationReport {
  const issues: ValidationIssue[] = [];
  let issueSeq = 0;
  const nextId = (code: ValidationIssueCode): string => {
    issueSeq += 1;
    return `${code.toLowerCase()}-${issueSeq}`;
  };

  const { headers, rows } = sheet;

  const handleCol = findHeaderIndex(headers, "Handle");
  const barcodeCol = findHeaderIndex(headers, "Variant Barcode");
  const policyCol = findHeaderIndex(headers, "Variant Inventory Policy");
  const trackerCol = findHeaderIndex(headers, "Variant Inventory Tracker");
  const qtyCol = findHeaderIndex(headers, "Variant Inventory Qty");
  const skuCol = findHeaderIndex(headers, "Variant SKU");
  const priceCol = findHeaderIndex(headers, "Variant Price");
  const opt1Col = findHeaderIndex(headers, "Option1 Value");
  const opt2Col = findHeaderIndex(headers, "Option2 Value");
  const opt3Col = findHeaderIndex(headers, "Option3 Value");

  const numericCols = findMatchingHeaderIndices(headers, NUMERIC_HEADER_LOWER_SET);
  const imageCols = findMatchingHeaderIndices(headers, IMAGE_URL_HEADER_LOWER_SET);

  const rowHandleAt = (rowIndex: number): string | undefined => {
    if (handleCol === -1) return undefined;
    const h = getCell(rows[rowIndex], handleCol).trim();
    return h || undefined;
  };

  // -------------------------------------------------------------------------
  // 1. NON_CONTIGUOUS_HANDLES
  // -------------------------------------------------------------------------
  if (handleCol !== -1) {
    const nonContiguous = findNonContiguousHandles(rows, handleCol);
    const handleColName = headers[handleCol];

    for (const entry of nonContiguous) {
      const rowNumbers = entry.rowIndices.map(toCsvRowNumber);
      issues.push({
        id: nextId("NON_CONTIGUOUS_HANDLES"),
        code: "NON_CONTIGUOUS_HANDLES",
        severity: "error",
        autoFixable: true,
        title: `Non-contiguous Handle "${entry.displayHandle}"`,
        description: `Handle "${entry.displayHandle}" is split across ${entry.blockCount} separate blocks (CSV rows ${formatRowNumberList(rowNumbers)}). Shopify requires all rows for a product Handle to appear consecutively.`,
        rowNumbers,
        rowIndex: entry.firstDisjointRowIndex,
        colIndex: handleCol,
        columnName: handleColName,
        currentValue: entry.displayHandle,
        suggestedValue: "Regroup Handle rows contiguously",
        handle: entry.displayHandle,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 2. SCIENTIFIC_NOTATION_BARCODE
  // -------------------------------------------------------------------------
  if (barcodeCol !== -1) {
    const barcodeColName = headers[barcodeCol];
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const raw = getCell(rows[rowIndex], barcodeCol);
      const trimmed = raw.trim();
      if (!trimmed) continue;

      if (SCIENTIFIC_NOTATION_RE.test(trimmed)) {
        const csvRow = toCsvRowNumber(rowIndex);
        issues.push({
          id: nextId("SCIENTIFIC_NOTATION_BARCODE"),
          code: "SCIENTIFIC_NOTATION_BARCODE",
          severity: "error",
          autoFixable: false,
          title: `Excel scientific notation barcode on row ${csvRow}`,
          description: `Barcode "${trimmed}" was converted into scientific notation by Excel, which permanently truncated the trailing digits. Restore the original full barcode from your supplier or ERP.`,
          rowNumbers: [csvRow],
          rowIndex,
          colIndex: barcodeCol,
          columnName: barcodeColName,
          currentValue: raw,
          handle: rowHandleAt(rowIndex),
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // 3. SMART_QUOTES (headers + cells)
  // -------------------------------------------------------------------------
  for (let colIndex = 0; colIndex < headers.length; colIndex++) {
    const header = headers[colIndex] ?? "";
    if (hasSmartQuotes(header)) {
      const suggested = replaceSmartQuotes(header).value;
      issues.push({
        id: nextId("SMART_QUOTES"),
        code: "SMART_QUOTES",
        severity: "warning",
        autoFixable: true,
        title: `Smart quotes in header "${header}"`,
        description: `Column header "${header}" contains typographic curly/smart quotes that should be replaced with straight ASCII quotes.`,
        rowNumbers: [1],
        colIndex,
        columnName: header,
        currentValue: header,
        suggestedValue: suggested,
      });
    }
  }

  for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    const row = rows[rowIndex];
    const colLimit = Math.max(headers.length, row.length);
    const csvRow = toCsvRowNumber(rowIndex);
    const handle = rowHandleAt(rowIndex);

    for (let colIndex = 0; colIndex < colLimit; colIndex++) {
      const val = getCell(row, colIndex);
      if (!val || !hasSmartQuotes(val)) continue;

      const suggested = replaceSmartQuotes(val).value;
      const colName = headers[colIndex] ?? `Column ${colIndex + 1}`;
      issues.push({
        id: nextId("SMART_QUOTES"),
        code: "SMART_QUOTES",
        severity: "warning",
        autoFixable: true,
        title: `Smart quotes in ${colName} (row ${csvRow})`,
        description: `Row ${csvRow}, column "${colName}" contains curly/smart quotes that can corrupt HTML attributes or option matching. Replace with standard straight quotes.`,
        rowNumbers: [csvRow],
        rowIndex,
        colIndex,
        columnName: colName,
        currentValue: val,
        suggestedValue: suggested,
        handle,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 4. EUROPEAN_DECIMAL_COMMA
  // -------------------------------------------------------------------------
  for (const colIndex of numericCols) {
    const colName = headers[colIndex];
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const raw = getCell(rows[rowIndex], colIndex);
      const suggested = detectEuropeanDecimalComma(raw);
      if (suggested === null) continue;

      const csvRow = toCsvRowNumber(rowIndex);
      issues.push({
        id: nextId("EUROPEAN_DECIMAL_COMMA"),
        code: "EUROPEAN_DECIMAL_COMMA",
        severity: "error",
        autoFixable: true,
        title: raw.includes(",")
          ? `European decimal comma in ${colName} (row ${csvRow})`
          : `Formatted price/number in ${colName} (row ${csvRow})`,
        description: `Value "${raw.trim()}" in "${colName}" is not plain dot-decimal format. Shopify requires plain numeric formatting ("${suggested}") without commas or currency symbols.`,
        rowNumbers: [csvRow],
        rowIndex,
        colIndex,
        columnName: colName,
        currentValue: raw,
        suggestedValue: suggested,
        handle: rowHandleAt(rowIndex),
      });
    }
  }

  // -------------------------------------------------------------------------
  // 5. INVALID_INVENTORY_POLICY
  // -------------------------------------------------------------------------
  if (policyCol !== -1) {
    const policyColName = headers[policyCol];
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      const rawPolicy = getCell(row, policyCol);
      const trimmedPolicy = rawPolicy.trim();
      if (!trimmedPolicy) continue;

      const hasVariantSignal =
        trimmedPolicy !== "" ||
        getCell(row, skuCol).trim() !== "" ||
        getCell(row, priceCol).trim() !== "" ||
        getCell(row, opt1Col).trim() !== "" ||
        getCell(row, opt2Col).trim() !== "" ||
        getCell(row, opt3Col).trim() !== "";

      if (!hasVariantSignal) continue;

      if (!VALID_INVENTORY_POLICIES.has(trimmedPolicy)) {
        const lowerPolicy = trimmedPolicy.toLowerCase();
        const isCasingOnly = VALID_INVENTORY_POLICIES.has(lowerPolicy);
        const csvRow = toCsvRowNumber(rowIndex);
        issues.push({
          id: nextId("INVALID_INVENTORY_POLICY"),
          code: "INVALID_INVENTORY_POLICY",
          severity: "error",
          autoFixable: true,
          title: `Invalid inventory policy "${trimmedPolicy}" (row ${csvRow})`,
          description: isCasingOnly
            ? `Variant Inventory Policy on row ${csvRow} is "${trimmedPolicy}", but Shopify requires lowercase "${lowerPolicy}".`
            : `Variant Inventory Policy on row ${csvRow} is "${trimmedPolicy}", but Shopify only accepts lowercase "deny" or "continue".`,
          rowNumbers: [csvRow],
          rowIndex,
          colIndex: policyCol,
          columnName: policyColName,
          currentValue: rawPolicy,
          suggestedValue: isCasingOnly ? lowerPolicy : "deny",
          handle: rowHandleAt(rowIndex),
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // 6. BLANK_INVENTORY_QTY (blank, negative, or non-integer tracked qty)
  // -------------------------------------------------------------------------
  if (trackerCol !== -1 && qtyCol !== -1) {
    const qtyColName = headers[qtyCol];
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      const tracker = getCell(row, trackerCol).trim().toLowerCase();
      if (tracker !== "shopify") continue;

      const rawQty = getCell(row, qtyCol);
      const trimmedQty = rawQty.trim();
      if (NON_NEGATIVE_INT_RE.test(trimmedQty)) continue;

      const csvRow = toCsvRowNumber(rowIndex);
      if (trimmedQty === "") {
        issues.push({
          id: nextId("BLANK_INVENTORY_QTY"),
          code: "BLANK_INVENTORY_QTY",
          severity: "error",
          autoFixable: true,
          title: `Blank inventory quantity on tracked variant (row ${csvRow})`,
          description: `Row ${csvRow} sets Variant Inventory Tracker to "shopify" while Variant Inventory Qty is blank. Set an integer stock quantity (default "0").`,
          rowNumbers: [csvRow],
          rowIndex,
          colIndex: qtyCol,
          columnName: qtyColName,
          currentValue: rawQty,
          suggestedValue: "0",
          handle: rowHandleAt(rowIndex),
        });
      } else if (NEGATIVE_INT_RE.test(trimmedQty)) {
        issues.push({
          id: nextId("BLANK_INVENTORY_QTY"),
          code: "BLANK_INVENTORY_QTY",
          severity: "error",
          autoFixable: true,
          title: `Negative inventory quantity "${trimmedQty}" (row ${csvRow})`,
          description: `Row ${csvRow} has negative Variant Inventory Qty "${trimmedQty}". Clamp to "0" so Shopify Admin accepts the import.`,
          rowNumbers: [csvRow],
          rowIndex,
          colIndex: qtyCol,
          columnName: qtyColName,
          currentValue: rawQty,
          suggestedValue: "0",
          handle: rowHandleAt(rowIndex),
        });
      } else {
        issues.push({
          id: nextId("BLANK_INVENTORY_QTY"),
          code: "BLANK_INVENTORY_QTY",
          severity: "error",
          autoFixable: false,
          title: `Non-numeric inventory quantity "${trimmedQty}" (row ${csvRow})`,
          description: `Row ${csvRow} has invalid Variant Inventory Qty "${trimmedQty}" while tracked by "shopify". Enter a whole number (e.g. "0" or "25").`,
          rowNumbers: [csvRow],
          rowIndex,
          colIndex: qtyCol,
          columnName: qtyColName,
          currentValue: rawQty,
          handle: rowHandleAt(rowIndex),
        });
      }
    }
  }

  // -------------------------------------------------------------------------
  // 7. DUPLICATE_OPTION_COMBO
  // -------------------------------------------------------------------------
  if (handleCol !== -1) {
    interface OptionComboGroup {
      displayHandle: string;
      comboDisplay: string;
      rowIndices: number[];
    }

    const byHandle = new Map<string, Map<string, OptionComboGroup>>();

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      const displayHandle = getCell(row, handleCol).trim();
      if (!displayHandle) continue;

      if (isPureImageOnlyRow(row, opt1Col, opt2Col, opt3Col, skuCol, priceCol)) {
        continue;
      }

      const opt1 = getCell(row, opt1Col).trim();
      const opt2 = getCell(row, opt2Col).trim();
      const opt3 = getCell(row, opt3Col).trim();

      const handleKey = displayHandle.toLowerCase();
      const comboKey = `${opt1.toLowerCase()}\u0000${opt2.toLowerCase()}\u0000${opt3.toLowerCase()}`;
      const nonEmptyOpts = [opt1, opt2, opt3].filter(Boolean);
      const comboDisplay = nonEmptyOpts.length > 0 ? nonEmptyOpts.join(" / ") : "(blank options)";

      let combos = byHandle.get(handleKey);
      if (!combos) {
        combos = new Map<string, OptionComboGroup>();
        byHandle.set(handleKey, combos);
      }

      const existing = combos.get(comboKey);
      if (!existing) {
        combos.set(comboKey, {
          displayHandle,
          comboDisplay,
          rowIndices: [rowIndex],
        });
      } else {
        existing.rowIndices.push(rowIndex);
      }
    }

    for (const combos of byHandle.values()) {
      for (const group of combos.values()) {
        if (group.rowIndices.length < 2) continue;

        const allRowNumbers = group.rowIndices.map(toCsvRowNumber);

        for (let i = 1; i < group.rowIndices.length; i++) {
          const dupRowIndex = group.rowIndices[i];
          const dupRow = rows[dupRowIndex];
          const opt2Val = getCell(dupRow, opt2Col).trim();
          const opt3Val = getCell(dupRow, opt3Col).trim();

          let targetColIndex: number | undefined;
          if (opt3Col !== -1 && opt3Val !== "") {
            targetColIndex = opt3Col;
          } else if (opt2Col !== -1 && opt2Val !== "") {
            targetColIndex = opt2Col;
          } else if (opt1Col !== -1) {
            targetColIndex = opt1Col;
          }

          const targetColName =
            targetColIndex !== undefined ? headers[targetColIndex] : undefined;
          const currentCellValue =
            targetColIndex !== undefined ? getCell(dupRow, targetColIndex) : group.comboDisplay;

          issues.push({
            id: nextId("DUPLICATE_OPTION_COMBO"),
            code: "DUPLICATE_OPTION_COMBO",
            severity: "error",
            autoFixable: false,
            title: `Duplicate option combo "${group.comboDisplay}" on "${group.displayHandle}"`,
            description: `Handle "${group.displayHandle}" repeats option combination "${group.comboDisplay}" on CSV rows ${formatRowNumberList(allRowNumbers)}. Each variant under the same Handle must have unique Option1/Option2/Option3 values.`,
            rowNumbers: allRowNumbers,
            rowIndex: dupRowIndex,
            colIndex: targetColIndex,
            columnName: targetColName,
            currentValue: currentCellValue,
            handle: group.displayHandle,
          });
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // 8. HEADER_ISSUE
  // -------------------------------------------------------------------------
  if (findHeaderIndex(headers, "Handle") === -1) {
    issues.push({
      id: nextId("HEADER_ISSUE"),
      code: "HEADER_ISSUE",
      severity: "error",
      autoFixable: false,
      title: 'Missing required column "Handle"',
      description:
        'Shopify product CSVs require a "Handle" column to group variants and identify products.',
      rowNumbers: [1],
      columnName: "Handle",
      suggestedValue: "Handle",
    });
  }

  if (findHeaderIndex(headers, "Title") === -1) {
    issues.push({
      id: nextId("HEADER_ISSUE"),
      code: "HEADER_ISSUE",
      severity: "error",
      autoFixable: false,
      title: 'Missing required column "Title"',
      description:
        'Shopify product CSVs require a "Title" column for product titles on parent rows.',
      rowNumbers: [1],
      columnName: "Title",
      suggestedValue: "Title",
    });
  }

  let lastNonEmptyHeaderIndex = -1;
  for (let i = headers.length - 1; i >= 0; i--) {
    if ((headers[i] ?? "").trim() !== "") {
      lastNonEmptyHeaderIndex = i;
      break;
    }
  }

  for (let colIndex = 0; colIndex < headers.length; colIndex++) {
    const header = headers[colIndex] ?? "";
    const trimmed = header.trim();

    // Ignore empty trailing headers (e.g. stray trailing comma)
    if (trimmed === "" && colIndex > lastNonEmptyHeaderIndex) {
      continue;
    }

    if (header !== trimmed) {
      issues.push({
        id: nextId("HEADER_ISSUE"),
        code: "HEADER_ISSUE",
        severity: "warning",
        autoFixable: true,
        title: `Header "${header}" has stray whitespace`,
        description: `Column header "${header}" has leading or trailing whitespace. Trim it to "${trimmed}" so Shopify matches the column reliably.`,
        rowNumbers: [1],
        colIndex,
        columnName: header,
        currentValue: header,
        suggestedValue: trimmed,
      });
    }

    if (!OFFICIAL_SHOPIFY_HEADERS.has(trimmed)) {
      const suggestion = suggestOfficialHeader(trimmed);
      const isExactLegacyCompareAt = trimmed === "Variant Compare-at Price";
      const suggestionText = suggestion ? ` Did you mean "${suggestion}"?` : "";

      issues.push({
        id: nextId("HEADER_ISSUE"),
        code: "HEADER_ISSUE",
        severity: "warning",
        autoFixable: isExactLegacyCompareAt,
        title:
          trimmed === ""
            ? `Blank column header at column ${colIndex + 1}`
            : `Unrecognized Shopify header "${trimmed}"`,
        description:
          trimmed === ""
            ? `Column ${colIndex + 1} has an empty header name and will be ignored or rejected by Shopify.`
            : `"${trimmed}" is not a standard official Shopify product CSV header.${suggestionText}`,
        rowNumbers: [1],
        colIndex,
        columnName: header,
        currentValue: header,
        suggestedValue: suggestion,
      });
    }
  }

  // -------------------------------------------------------------------------
  // 9. MALFORMED_IMAGE_URL
  // -------------------------------------------------------------------------
  for (const colIndex of imageCols) {
    const colName = headers[colIndex];
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const raw = getCell(rows[rowIndex], colIndex);
      if (raw.trim() === "") continue;
      if (isValidHttpImageUrl(raw)) continue;

      const csvRow = toCsvRowNumber(rowIndex);
      const suggested = getAutoFixedImageUrl(raw);
      const autoFixable = suggested !== null;

      issues.push({
        id: nextId("MALFORMED_IMAGE_URL"),
        code: "MALFORMED_IMAGE_URL",
        severity: "error",
        autoFixable,
        title: `Malformed image URL in ${colName} (row ${csvRow})`,
        description: autoFixable
          ? `Row ${csvRow} has image URL "${raw.trim()}" missing the "https://" protocol. Prepending "https://" produces "${suggested}".`
          : `Row ${csvRow} has invalid image URL "${raw}" in "${colName}". Shopify requires a full http:// or https:// URL containing no whitespace.`,
        rowNumbers: [csvRow],
        rowIndex,
        colIndex,
        columnName: colName,
        currentValue: raw,
        suggestedValue: suggested ?? undefined,
        handle: rowHandleAt(rowIndex),
      });
    }
  }

  // -------------------------------------------------------------------------
  // 10. INVALID_STATUS
  // -------------------------------------------------------------------------
  const statusCol = findHeaderIndex(headers, "Status");
  if (statusCol !== -1) {
    const statusColName = headers[statusCol];
    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const rawStatus = getCell(rows[rowIndex], statusCol);
      const trimmedStatus = rawStatus.trim();
      if (!trimmedStatus) continue;
      if (VALID_SHOPIFY_STATUSES.has(trimmedStatus)) continue;

      const aliasTarget = AUTO_FIX_STATUS_ALIASES[trimmedStatus.toLowerCase()];
      const csvRow = toCsvRowNumber(rowIndex);
      issues.push({
        id: nextId("INVALID_STATUS"),
        code: "INVALID_STATUS",
        severity: "error",
        autoFixable: Boolean(aliasTarget),
        title: `Invalid Status "${trimmedStatus}" (row ${csvRow})`,
        description: aliasTarget
          ? `Status on row ${csvRow} is "${trimmedStatus}", but Shopify only accepts lowercase "active", "draft", or "archived". Auto-fix converts it to "${aliasTarget}".`
          : `Status on row ${csvRow} is "${trimmedStatus}", which Shopify Admin rejects. Change it to "active", "draft", or "archived".`,
        rowNumbers: [csvRow],
        rowIndex,
        colIndex: statusCol,
        columnName: statusColName,
        currentValue: rawStatus,
        suggestedValue: aliasTarget,
        handle: rowHandleAt(rowIndex),
      });
    }
  }

  // -------------------------------------------------------------------------
  // Aggregate per-category summaries and overall report summary
  // -------------------------------------------------------------------------
  const issuesByCode = new Map<ValidationIssueCode, ValidationIssue[]>();
  for (const meta of CATEGORY_METADATA) {
    issuesByCode.set(meta.code, []);
  }
  for (const issue of issues) {
    issuesByCode.get(issue.code)?.push(issue);
  }

  const categories: CheckCategorySummary[] = CATEGORY_METADATA.map((meta) => {
    const catIssues = issuesByCode.get(meta.code) ?? [];
    const issueCount = catIssues.length;
    const autoFixableCount = catIssues.filter((i) => i.autoFixable).length;
    const manualCount = issueCount - autoFixableCount;
    const hasError = catIssues.some((i) => i.severity === "error");

    const status: "pass" | "fail" | "warn" =
      issueCount === 0 ? "pass" : hasError ? "fail" : "warn";

    return {
      code: meta.code,
      label: meta.label,
      description: meta.description,
      status,
      issueCount,
      autoFixableCount,
      manualCount,
    };
  });

  const errorCount = issues.filter((i) => i.severity === "error").length;
  const warningCount = issues.length - errorCount;
  const autoFixableCount = issues.filter((i) => i.autoFixable).length;
  const manualCount = issues.length - autoFixableCount;
  const passedCategories = categories.filter((c) => c.status === "pass").length;

  return {
    issues,
    categories,
    summary: {
      totalRows: rows.length,
      totalIssues: issues.length,
      errorCount,
      warningCount,
      autoFixableCount,
      manualCount,
      passedCategories,
      totalCategories: categories.length,
      readyForShopify: errorCount === 0,
    },
  };
}

/**
 * Stably regroup rows by Handle (preserving first-seen Handle order; within each Handle,
 * keeps parent rows with non-empty Title first, followed by variant rows in relative order,
 * followed by pure image-only rows in relative order).
 */
function regroupRowsByHandle(headers: readonly string[], rows: string[][]): string[][] {
  const handleCol = findHeaderIndex([...headers], "Handle");
  if (handleCol === -1) return rows;

  const titleCol = findHeaderIndex([...headers], "Title");
  const opt1Col = findHeaderIndex([...headers], "Option1 Value");
  const opt2Col = findHeaderIndex([...headers], "Option2 Value");
  const opt3Col = findHeaderIndex([...headers], "Option3 Value");
  const skuCol = findHeaderIndex([...headers], "Variant SKU");
  const priceCol = findHeaderIndex([...headers], "Variant Price");

  interface HandleGroupBuckets {
    parentRows: string[][];
    variantRows: string[][];
    imageOnlyRows: string[][];
  }

  const groups = new Map<string, HandleGroupBuckets>();
  const emptyHandleRows: string[][] = [];

  for (const row of rows) {
    const trimmedHandle = getCell(row, handleCol).trim();
    if (!trimmedHandle) {
      emptyHandleRows.push(row);
      continue;
    }

    const key = trimmedHandle.toLowerCase();
    let bucket = groups.get(key);
    if (!bucket) {
      bucket = { parentRows: [], variantRows: [], imageOnlyRows: [] };
      groups.set(key, bucket);
    }

    const hasTitle = titleCol !== -1 && getCell(row, titleCol).trim() !== "";
    if (hasTitle) {
      bucket.parentRows.push(row);
    } else if (isPureImageOnlyRow(row, opt1Col, opt2Col, opt3Col, skuCol, priceCol)) {
      bucket.imageOnlyRows.push(row);
    } else {
      bucket.variantRows.push(row);
    }
  }

  const regrouped: string[][] = [];
  for (const bucket of groups.values()) {
    regrouped.push(...bucket.parentRows, ...bucket.variantRows, ...bucket.imageOnlyRows);
  }
  regrouped.push(...emptyHandleRows);

  return regrouped;
}

/**
 * Apply manual cell edits and selected Shopify pre-flight auto-fixes without mutating the input sheet.
 */
export function applyValidatorFixes(
  sheet: ParsedSheet,
  options?: ValidatorFixOptions
): ValidatorFixResult {
  const beforeReport = auditShopifyCsv(sheet);

  const headers = [...sheet.headers];
  const colCount = headers.length;
  let rows = sheet.rows.map((row) => {
    const copy = [...row];
    if (copy.length < colCount) {
      copy.push(...new Array<string>(colCount - copy.length).fill(""));
    }
    return copy;
  });

  // 1. Apply any manual cell edits on current rowIndex/colIndex BEFORE regrouping.
  if (options?.cellEdits && options.cellEdits.length > 0) {
    for (const edit of options.cellEdits) {
      if (
        edit.rowIndex >= 0 &&
        edit.rowIndex < rows.length &&
        edit.colIndex >= 0 &&
        edit.colIndex < Math.max(colCount, rows[edit.rowIndex].length)
      ) {
        rows[edit.rowIndex][edit.colIndex] = edit.value;
      }
    }
  }

  const enabledCategories = new Set<ValidationIssueCode>(
    options?.categories !== undefined ? options.categories : ALL_AUTO_FIXABLE_CATEGORIES
  );

  const appliedFixes: AppliedFixSummary[] = [];
  const recordApplied = (code: ValidationIssueCode, count: number): void => {
    if (count > 0) {
      appliedFixes.push({
        code,
        label: CATEGORY_LABEL_MAP[code],
        count,
      });
    }
  };

  // 2. HEADER_ISSUE: trim leading/trailing header whitespace + rename exact "Variant Compare-at Price"
  if (enabledCategories.has("HEADER_ISSUE")) {
    let headerFixCount = 0;

    let lastNonEmptyHeaderIndex = -1;
    for (let i = headers.length - 1; i >= 0; i--) {
      if ((headers[i] ?? "").trim() !== "") {
        lastNonEmptyHeaderIndex = i;
        break;
      }
    }

    for (let colIndex = 0; colIndex < headers.length; colIndex++) {
      const original = headers[colIndex] ?? "";
      const trimmed = original.trim();

      if (trimmed === "" && colIndex > lastNonEmptyHeaderIndex) {
        continue;
      }

      if (original !== trimmed) {
        headers[colIndex] = trimmed;
        headerFixCount += 1;
      }

      if (headers[colIndex] === "Variant Compare-at Price") {
        headers[colIndex] = "Variant Compare At Price";
        headerFixCount += 1;
      }
    }

    recordApplied("HEADER_ISSUE", headerFixCount);
  }

  // 3. SMART_QUOTES: convert curly/smart quotes to straight quotes across headers and cells
  if (enabledCategories.has("SMART_QUOTES")) {
    let smartQuoteFixCount = 0;

    for (let colIndex = 0; colIndex < headers.length; colIndex++) {
      const header = headers[colIndex] ?? "";
      if (hasSmartQuotes(header)) {
        headers[colIndex] = replaceSmartQuotes(header).value;
        smartQuoteFixCount += 1;
      }
    }

    for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      const row = rows[rowIndex];
      for (let colIndex = 0; colIndex < row.length; colIndex++) {
        const val = row[colIndex] ?? "";
        if (val && hasSmartQuotes(val)) {
          row[colIndex] = replaceSmartQuotes(val).value;
          smartQuoteFixCount += 1;
        }
      }
    }

    recordApplied("SMART_QUOTES", smartQuoteFixCount);
  }

  // 4. EUROPEAN_DECIMAL_COMMA: normalize decimal commas in numeric columns
  if (enabledCategories.has("EUROPEAN_DECIMAL_COMMA")) {
    let decimalFixCount = 0;
    const numericCols = findMatchingHeaderIndices(headers, NUMERIC_HEADER_LOWER_SET);

    for (const colIndex of numericCols) {
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const raw = getCell(rows[rowIndex], colIndex);
        const normalized = detectEuropeanDecimalComma(raw);
        if (normalized !== null) {
          rows[rowIndex][colIndex] = normalized;
          decimalFixCount += 1;
        }
      }
    }

    recordApplied("EUROPEAN_DECIMAL_COMMA", decimalFixCount);
  }

  // 5. INVALID_INVENTORY_POLICY: normalize casing or replace invalid policy values with defaultInventoryPolicy ("deny")
  if (enabledCategories.has("INVALID_INVENTORY_POLICY")) {
    let policyFixCount = 0;
    const defaultPolicy = options?.defaultInventoryPolicy ?? "deny";
    const policyCol = findHeaderIndex(headers, "Variant Inventory Policy");

    if (policyCol !== -1) {
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const raw = getCell(rows[rowIndex], policyCol);
        const trimmed = raw.trim();
        if (trimmed !== "" && !VALID_INVENTORY_POLICIES.has(trimmed)) {
          const lower = trimmed.toLowerCase();
          rows[rowIndex][policyCol] = VALID_INVENTORY_POLICIES.has(lower)
            ? lower
            : defaultPolicy;
          policyFixCount += 1;
        }
      }
    }

    recordApplied("INVALID_INVENTORY_POLICY", policyFixCount);
  }

  // 6. BLANK_INVENTORY_QTY: fill blank or clamp negative Variant Inventory Qty to "0" when tracker is "shopify"
  if (enabledCategories.has("BLANK_INVENTORY_QTY")) {
    let qtyFixCount = 0;
    const trackerCol = findHeaderIndex(headers, "Variant Inventory Tracker");
    const qtyCol = findHeaderIndex(headers, "Variant Inventory Qty");

    if (trackerCol !== -1 && qtyCol !== -1) {
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const tracker = getCell(rows[rowIndex], trackerCol).trim().toLowerCase();
        const trimmedQty = getCell(rows[rowIndex], qtyCol).trim();
        if (
          tracker === "shopify" &&
          (trimmedQty === "" || NEGATIVE_INT_RE.test(trimmedQty))
        ) {
          rows[rowIndex][qtyCol] = "0";
          qtyFixCount += 1;
        }
      }
    }

    recordApplied("BLANK_INVENTORY_QTY", qtyFixCount);
  }

  // 7. MALFORMED_IMAGE_URL: prepend https: to //... or https:// to bare domains
  if (enabledCategories.has("MALFORMED_IMAGE_URL")) {
    let imageFixCount = 0;
    const imageCols = findMatchingHeaderIndices(headers, IMAGE_URL_HEADER_LOWER_SET);

    for (const colIndex of imageCols) {
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const raw = getCell(rows[rowIndex], colIndex);
        const fixed = getAutoFixedImageUrl(raw);
        if (fixed !== null) {
          rows[rowIndex][colIndex] = fixed;
          imageFixCount += 1;
        }
      }
    }

    recordApplied("MALFORMED_IMAGE_URL", imageFixCount);
  }

  // 8. INVALID_STATUS: normalize known Status casing/aliases (Active -> active, published -> active, etc.)
  if (enabledCategories.has("INVALID_STATUS")) {
    let statusFixCount = 0;
    const statusCol = findHeaderIndex(headers, "Status");
    if (statusCol !== -1) {
      for (let rowIndex = 0; rowIndex < rows.length; rowIndex++) {
        const raw = getCell(rows[rowIndex], statusCol);
        const trimmed = raw.trim();
        if (trimmed !== "" && !VALID_SHOPIFY_STATUSES.has(trimmed)) {
          const aliasTarget = AUTO_FIX_STATUS_ALIASES[trimmed.toLowerCase()];
          if (aliasTarget) {
            rows[rowIndex][statusCol] = aliasTarget;
            statusFixCount += 1;
          }
        }
      }
    }
    recordApplied("INVALID_STATUS", statusFixCount);
  }

  // 9. NON_CONTIGUOUS_HANDLES: stably regroup rows by Handle if any Handle is split
  if (enabledCategories.has("NON_CONTIGUOUS_HANDLES")) {
    const handleCol = findHeaderIndex(headers, "Handle");
    if (handleCol !== -1) {
      const nonContiguous = findNonContiguousHandles(rows, handleCol);
      if (nonContiguous.length > 0) {
        rows = regroupRowsByHandle(headers, rows);
        recordApplied("NON_CONTIGUOUS_HANDLES", nonContiguous.length);
      }
    }
  }

  const fixedSheet: ParsedSheet = {
    fileName: sheet.fileName,
    headers,
    rows,
    sourceFormat: sheet.sourceFormat,
  };

  const afterReport = auditShopifyCsv(fixedSheet);
  const fixedIssueCount = Math.max(
    0,
    beforeReport.summary.totalIssues - afterReport.summary.totalIssues
  );
  const remainingManualCount = afterReport.summary.manualCount;
  const fixedCsv = serializeToCsv(fixedSheet.headers, fixedSheet.rows);

  return {
    fixedSheet,
    beforeReport,
    afterReport,
    fixedIssueCount,
    remainingManualCount,
    appliedFixes,
    fixedCsv,
  };
}

/**
 * Export a Shopify-compliant 13-column Inventory CSV from a validated Product CSV
 * for multi-location stores (Products > Inventory import), carrying forward parent
 * Title and Option1/2/3 Names per Handle and preserving raw string SKUs.
 */
export function exportInventoryCsvFromValidatedSheet(
  sheet: ParsedSheet,
  locationName = "Shop location"
): { csv: string; rowCount: number } {
  const headers = [...SHOPIFY_INVENTORY_CSV_HEADERS];
  const srcHeaders = sheet.headers;

  const handleCol = findHeaderIndex(srcHeaders, "Handle");
  const titleCol = findHeaderIndex(srcHeaders, "Title");
  const opt1NameCol = findHeaderIndex(srcHeaders, "Option1 Name");
  const opt1ValCol = findHeaderIndex(srcHeaders, "Option1 Value");
  const opt2NameCol = findHeaderIndex(srcHeaders, "Option2 Name");
  const opt2ValCol = findHeaderIndex(srcHeaders, "Option2 Value");
  const opt3NameCol = findHeaderIndex(srcHeaders, "Option3 Name");
  const opt3ValCol = findHeaderIndex(srcHeaders, "Option3 Value");
  const skuCol = findHeaderIndex(srcHeaders, "Variant SKU");
  const priceCol = findHeaderIndex(srcHeaders, "Variant Price");
  const qtyCol = findHeaderIndex(srcHeaders, "Variant Inventory Qty");
  const hsCodeCol =
    findHeaderIndex(srcHeaders, "HS Code") !== -1
      ? findHeaderIndex(srcHeaders, "HS Code")
      : findHeaderIndex(srcHeaders, "Harmonized System Code");
  const cooCol =
    findHeaderIndex(srcHeaders, "COO") !== -1
      ? findHeaderIndex(srcHeaders, "COO")
      : findHeaderIndex(srcHeaders, "Country of Origin");

  const handleParentMeta = new Map<
    string,
    { title: string; opt1Name: string; opt2Name: string; opt3Name: string }
  >();

  for (const row of sheet.rows) {
    const handle = getCell(row, handleCol).trim();
    if (!handle) continue;
    const existing = handleParentMeta.get(handle) ?? {
      title: "",
      opt1Name: "",
      opt2Name: "",
      opt3Name: "",
    };
    const rowTitle = getCell(row, titleCol);
    const rowOpt1Name = getCell(row, opt1NameCol);
    const rowOpt2Name = getCell(row, opt2NameCol);
    const rowOpt3Name = getCell(row, opt3NameCol);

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
  const outRows: string[][] = [];

  for (const row of sheet.rows) {
    if (isPureImageOnlyRow(row, opt1ValCol, opt2ValCol, opt3ValCol, skuCol, priceCol)) {
      continue;
    }

    const rawQty = getCell(row, qtyCol).trim();
    if (!NON_NEGATIVE_INT_RE.test(rawQty)) continue;

    const handle = getCell(row, handleCol);
    const parentMeta = handleParentMeta.get(handle.trim());
    const rowTitle = getCell(row, titleCol);
    const title = rowTitle.trim() !== "" ? rowTitle : (parentMeta?.title ?? "");

    const opt1Val = getCell(row, opt1ValCol);
    const opt2Val = getCell(row, opt2ValCol);
    const opt3Val = getCell(row, opt3ValCol);

    const rawOpt1Name = getCell(row, opt1NameCol);
    const rawOpt2Name = getCell(row, opt2NameCol);
    const rawOpt3Name = getCell(row, opt3NameCol);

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

    outRows.push([
      handle,
      title,
      opt1Name,
      opt1Val,
      opt2Name,
      opt2Val,
      opt3Name,
      opt3Val,
      getCell(row, skuCol),
      getCell(row, hsCodeCol),
      getCell(row, cooCol),
      normalizedLocation,
      rawQty,
    ]);
  }

  return {
    csv: serializeToCsv(headers, outRows),
    rowCount: outRows.length,
  };
}
