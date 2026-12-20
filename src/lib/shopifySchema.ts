import Papa from "papaparse";
import * as XLSX from "xlsx";

/**
 * Lossless tabular representation preserving exact header order and cell strings.
 * Storing rows as string[][] guarantees zero key collisions or column reordering.
 */
export interface ParsedSheet {
  fileName: string;
  headers: string[];
  rows: string[][];
  sourceFormat: "csv" | "xlsx" | "xls";
}

/**
 * Official Shopify product CSV headers supported by Catalog Builder and Validator.
 */
export const SHOPIFY_BUILDER_HEADERS = [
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
  "Variant SKU",
  "Variant Grams",
  "Variant Inventory Tracker",
  "Variant Inventory Qty",
  "Variant Inventory Policy",
  "Variant Fulfillment Service",
  "Variant Price",
  "Variant Compare At Price",
  "Variant Requires Shipping",
  "Variant Taxable",
  "Variant Barcode",
  "Image Src",
  "Image Alt Text",
  "Cost per item",
  "Status",
] as const;

export type ShopifyBuilderHeader = (typeof SHOPIFY_BUILDER_HEADERS)[number];

/**
 * Extended canonical set of recognized official Shopify product CSV columns
 * (used by Validator to flag unknown or misspelled headers).
 */
export const OFFICIAL_SHOPIFY_HEADERS: ReadonlySet<string> = new Set([
  ...SHOPIFY_BUILDER_HEADERS,
  "Option1 Linked To",
  "Option2 Linked To",
  "Option3 Linked To",
  "Image Position",
  "Gift Card",
  "SEO Title",
  "SEO Description",
  "Google Shopping / Google Product Category",
  "Google Shopping / Gender",
  "Google Shopping / Age Group",
  "Google Shopping / MPN",
  "Google Shopping / Condition",
  "Google Shopping / Custom Product",
  "Google Shopping / Custom Label 0",
  "Google Shopping / Custom Label 1",
  "Google Shopping / Custom Label 2",
  "Google Shopping / Custom Label 3",
  "Google Shopping / Custom Label 4",
  "Variant Image",
  "Variant Weight Unit",
  "Variant Tax Code",
  "Included / United States",
  "Price / United States",
  "Compare At Price / United States",
  "Included / International",
  "Price / International",
  "Compare At Price / International",
  "Collection",
  "Unit Price Total Measure",
  "Unit Price Total Measure Unit",
  "Unit Price Base Measure",
  "Unit Price Base Measure Unit",
]);

/**
 * Parent-level product columns that belong only on the first row of each Handle.
 */
export const SHOPIFY_PARENT_ONLY_HEADERS: ReadonlySet<string> = new Set([
  "Title",
  "Body (HTML)",
  "Vendor",
  "Product Category",
  "Type",
  "Tags",
  "Published",
  "Option1 Name",
  "Option2 Name",
  "Option3 Name",
  "Status",
]);

/**
 * Columns that must NEVER be mutated during Mode 1 Safe Patching.
 */
export const SHOPIFY_LOCKED_HEADERS = [
  "Handle",
  "Option1 Name",
  "Option1 Value",
  "Option2 Name",
  "Option2 Value",
  "Option3 Name",
  "Option3 Value",
  "Image Src",
  "Image Position",
  "Image Alt Text",
] as const;

/**
 * Numeric fields checked for European decimal commas in Validator.
 */
export const SHOPIFY_NUMERIC_HEADERS = [
  "Variant Price",
  "Variant Compare At Price",
  "Variant Compare-at Price",
  "Cost per item",
  "Variant Grams",
] as const;

export const VALID_INVENTORY_POLICIES = new Set(["deny", "continue"]);

export const SHOPIFY_DAILY_VARIANT_LIMIT = 1000;

/**
 * Strip UTF-8 BOM if present.
 */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Parse a UTF-8 CSV string losslessly into headers + 2D string rows using PapaParse (RFC 4180).
 */
export function parseCsvString(csvText: string, fileName = "upload.csv"): ParsedSheet {
  const cleanedText = stripBom(csvText);
  const result = Papa.parse<string[]>(cleanedText, {
    header: false,
    skipEmptyLines: "greedy",
  });

  const rawRows = (result.data ?? []).map((row) =>
    Array.isArray(row) ? row.map((cell) => (cell === null || cell === undefined ? "" : String(cell))) : []
  );

  if (rawRows.length === 0) {
    return { fileName, headers: [], rows: [], sourceFormat: "csv" };
  }

  const headers = rawRows[0];
  const colCount = headers.length;
  const rows = rawRows.slice(1).map((row) => {
    if (row.length === colCount) return row;
    if (row.length < colCount) {
      return [...row, ...new Array<string>(colCount - row.length).fill("")];
    }
    return row.slice(0, colCount);
  });

  return {
    fileName,
    headers,
    rows,
    sourceFormat: "csv",
  };
}

/**
 * Parse a browser File (.csv, .xlsx, or .xls) completely client-side.
 */
export async function parseSpreadsheetFile(file: File): Promise<ParsedSheet> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".xlsx") || lower.endsWith(".xls")) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array", raw: false });
    const firstSheetName = workbook.SheetNames[0];
    if (!firstSheetName) {
      return {
        fileName: file.name,
        headers: [],
        rows: [],
        sourceFormat: lower.endsWith(".xls") ? "xls" : "xlsx",
      };
    }
    const sheet = workbook.Sheets[firstSheetName];
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: "",
      raw: false,
    });

    const nonEmpty = matrix
      .map((r) => (Array.isArray(r) ? r.map((c) => (c === null || c === undefined ? "" : String(c))) : []))
      .filter((r) => r.some((cell) => cell.trim() !== ""));

    if (nonEmpty.length === 0) {
      return {
        fileName: file.name,
        headers: [],
        rows: [],
        sourceFormat: lower.endsWith(".xls") ? "xls" : "xlsx",
      };
    }

    const headers = nonEmpty[0];
    const colCount = headers.length;
    const rows = nonEmpty.slice(1).map((row) => {
      if (row.length === colCount) return row;
      if (row.length < colCount) {
        return [...row, ...new Array<string>(colCount - row.length).fill("")];
      }
      return row.slice(0, colCount);
    });

    return {
      fileName: file.name,
      headers,
      rows,
      sourceFormat: lower.endsWith(".xls") ? "xls" : "xlsx",
    };
  }

  const text = await file.text();
  return parseCsvString(text, file.name);
}

/**
 * Export headers and rows to RFC 4180 UTF-8 CSV using PapaParse.
 */
export function serializeToCsv(headers: string[], rows: string[][]): string {
  return Papa.unparse(
    {
      fields: headers,
      data: rows,
    },
    {
      quotes: false,
      quoteChar: '"',
      escapeChar: '"',
      delimiter: ",",
      header: true,
      newline: "\r\n",
    }
  );
}

/**
 * Trigger a 100% browser-local UTF-8 CSV download.
 */
export function downloadCsvFile(csvContent: string, fileName: string): void {
  if (typeof window === "undefined") return;
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName.endsWith(".csv") ? fileName : `${fileName}.csv`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Find exact column header index (case-sensitive, exact bytes).
 */
export function findExactHeaderIndex(headers: string[], name: string): number {
  return headers.indexOf(name);
}

/**
 * Find column header index (exact match first, then trimmed case-insensitive match).
 */
export function findHeaderIndex(headers: string[], name: string): number {
  const exact = headers.indexOf(name);
  if (exact !== -1) return exact;
  const needle = name.trim().toLowerCase();
  return headers.findIndex((h) => h.trim().toLowerCase() === needle);
}

/**
 * Detect whether a string contains curly/smart quotes.
 */
export function hasSmartQuotes(value: string): boolean {
  return /[\u201C\u201D\u201E\u201F\u2018\u2019\u201A\u201B]/.test(value);
}

/**
 * Convert curly/smart quotes to standard straight ASCII quotes.
 */
export function replaceSmartQuotes(value: string): { value: string; changed: boolean } {
  const replaced = value
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'");
  return { value: replaced, changed: replaced !== value };
}

export interface ParsedNumberResult {
  value: number | null;
  cleanedFromComma: boolean;
  cleanedQuotes: boolean;
  cleanedCurrency: boolean;
}

/**
 * Parse prices, costs, and quantities resiliently across US and EU locales,
 * currency symbols, and accidentally wrapped smart quotes (e.g. "45,50", "€19,99", "$1,299.00").
 */
export function parseFlexibleNumber(raw: string): ParsedNumberResult {
  if (!raw || raw.trim() === "") {
    return { value: null, cleanedFromComma: false, cleanedQuotes: false, cleanedCurrency: false };
  }

  const quoteRes = replaceSmartQuotes(raw);
  let s = quoteRes.value.trim();

  // Strip surrounding straight quotes if supplier wrapped a cell in literal quotes
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1).trim();
  }

  // Strip leading/trailing currency symbols and ISO codes while preserving any leading negative sign
  let isNegative = false;
  let working = s;
  if (working.startsWith("-")) {
    isNegative = true;
    working = working.slice(1).trim();
  }

  const currencyIsoPattern = "(?:USD|EUR|GBP|CAD|AUD|NZD|CHF|INR|JPY|PLN|SEK|NOK|DKK)";
  const strippedCurrency = working
    .replace(new RegExp(`^${currencyIsoPattern}\\s*`, "i"), "")
    .replace(new RegExp(`\\s*${currencyIsoPattern}$`, "i"), "")
    .replace(/^[$€£¥₹]\s*/, "")
    .replace(/\s*[$€£¥₹]$/, "")
    .trim();

  let workingAfterCurrency = strippedCurrency;
  if (!isNegative && workingAfterCurrency.startsWith("-")) {
    isNegative = true;
    workingAfterCurrency = workingAfterCurrency.slice(1).trim();
  }
  const finalNoSymbols = workingAfterCurrency
    .replace(new RegExp(`^${currencyIsoPattern}\\s*`, "i"), "")
    .replace(new RegExp(`\\s*${currencyIsoPattern}$`, "i"), "")
    .replace(/[$€£¥₹\s\u00A0]/g, "");

  const reconstructed = `${isNegative ? "-" : ""}${finalNoSymbols}`;
  const cleanedCurrency = reconstructed !== s.replace(/\s+/g, "");
  s = reconstructed;

  let cleanedFromComma = false;

  if (s.includes(",") && s.includes(".")) {
    const lastComma = s.lastIndexOf(",");
    const lastDot = s.lastIndexOf(".");
    if (lastComma > lastDot) {
      // European format: 1.234,56
      s = s.replace(/\./g, "").replace(",", ".");
      cleanedFromComma = true;
    } else {
      // US format: 1,234.56
      s = s.replace(/,/g, "");
    }
  } else if (s.includes(",")) {
    const parts = s.split(",");
    if (parts.length === 2 && parts[1].length >= 1 && parts[1].length <= 2) {
      // European decimal comma: 45,50 or 19,9
      s = `${parts[0]}.${parts[1]}`;
      cleanedFromComma = true;
    } else if (parts.length > 1 && parts.slice(1).every((p) => p.length === 3)) {
      // US thousands separator: 1,250
      s = s.replace(/,/g, "");
    } else {
      // Fallback: treat single comma as decimal separator
      s = s.replace(",", ".");
      cleanedFromComma = true;
    }
  }

  if (!/^-?\d+(\.\d+)?$/.test(s)) {
    return {
      value: null,
      cleanedFromComma,
      cleanedQuotes: quoteRes.changed,
      cleanedCurrency,
    };
  }

  const parsed = Number.parseFloat(s);
  if (!Number.isFinite(parsed)) {
    return {
      value: null,
      cleanedFromComma,
      cleanedQuotes: quoteRes.changed,
      cleanedCurrency,
    };
  }

  return {
    value: parsed,
    cleanedFromComma,
    cleanedQuotes: quoteRes.changed,
    cleanedCurrency,
  };
}

/**
 * Format numeric price to standard 2-decimal Shopify string.
 */
export function formatPrice(value: number): string {
  return (Math.round(value * 100) / 100).toFixed(2);
}

/**
 * Format integer stock quantity cleanly.
 */
export function formatQuantity(value: number): string {
  return String(Math.max(0, Math.round(value)));
}

/**
 * Generate a clean, URL-safe Shopify product Handle.
 */
export function slugifyHandle(input: string): string {
  const cleaned = replaceSmartQuotes(input)
    .value.replace(/[™®©℠]/g, "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .replace(/-{2,}/g, "-");
  return cleaned || "untitled-product";
}

/**
 * Normalize SKU or Barcode match keys according to user setting.
 */
export function normalizeMatchKey(raw: string, normalizeCaseAndSpace: boolean): string {
  const stripped = replaceSmartQuotes(raw).value;
  if (!normalizeCaseAndSpace) return stripped;
  return stripped.trim().replace(/\s+/g, " ").toUpperCase();
}

const UNSAFE_HTML_BLOCK_RE = /<(?:script|style)\b/i;

/**
 * Detect <script> or <style> tags inside HTML content (e.g. Body (HTML)).
 */
export function hasUnsafeHtmlBlocks(raw: string): boolean {
  if (!raw) return false;
  return UNSAFE_HTML_BLOCK_RE.test(raw);
}

/**
 * Strip full <script>...</script> and <style>...</style> blocks (including
 * inner code/text and unclosed trailing tags) without altering valid HTML.
 */
export function stripUnsafeHtmlBlocks(raw: string): string {
  if (!raw) return "";
  return raw
    .replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style\s*>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*$/gi, "")
    .replace(/<style\b[^>]*>[\s\S]*$/gi, "")
    .trim();
}
