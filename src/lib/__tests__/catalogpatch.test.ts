import { describe, expect, it } from "vitest";
import {
  DEFAULT_BUILDER_DEFAULTS,
  autoDetectBuilderMapping,
  buildShopifyCatalog,
  splitCatalogIntoChunks,
  type CatalogBuilderMapping,
} from "../catalogBuilder";
import {
  DEFAULT_PRICING_RULES,
  SHOPIFY_IMAGE_STRIP_HEADERS,
  SHOPIFY_INVENTORY_CSV_HEADERS,
  applySmartRounding,
  autoDetectPatcherMapping,
  buildInventoryOnlySheet,
  buildSafePatchedSheet,
  computePatchedPrice,
  exportChangeLogCsv,
  exportInventoryOnlyCsv,
  exportNewSupplierSkusCsv,
  exportSafePatchCsv,
  runPatchDiff,
  verifySafetyInvariants,
  type ManualOverride,
  type PatcherMapping,
  type PricingRules,
} from "../patcher";
import {
  getSampleMode1Sheets,
  getSampleMode2Sheet,
  getSampleMode3Sheet,
} from "../sampleData";
import {
  SHOPIFY_BUILDER_HEADERS,
  SHOPIFY_DAILY_VARIANT_LIMIT,
  SHOPIFY_LOCKED_HEADERS,
  SHOPIFY_PARENT_ONLY_HEADERS,
  findExactHeaderIndex,
  findHeaderIndex,
  normalizeMatchKey,
  parseCsvString,
  parseFlexibleNumber,
  replaceSmartQuotes,
  serializeToCsv,
  slugifyHandle,
  type ParsedSheet,
} from "../shopifySchema";
import {
  applyValidatorFixes,
  auditShopifyCsv,
  exportInventoryCsvFromValidatedSheet,
  type ValidationIssueCode,
  type ValidatorCellEdit,
} from "../validator";

/**
 * Helper to create an immutable deep snapshot of a ParsedSheet for verifying
 * zero input mutation and byte-for-byte invariants.
 */
function cloneSheet(sheet: ParsedSheet): ParsedSheet {
  return {
    fileName: sheet.fileName,
    headers: [...sheet.headers],
    rows: sheet.rows.map((row) => [...row]),
    sourceFormat: sheet.sourceFormat,
  };
}

/**
 * Helper to assert Mode 1 Hard Invariants 1-4 on both an in-memory patched
 * ParsedSheet and a round-trip parsed CSV string.
 */
function assertMode1HardInvariants(
  originalStore: ParsedSheet,
  patched: ParsedSheet,
  allowedMutableHeaders: ReadonlySet<string>,
  imageOnlyRowIndices: readonly number[],
  unchangedRowIndices?: readonly number[]
): void {
  // HARD INVARIANT 1: Exact row count & header preservation
  expect(patched.rows.length).toBe(originalStore.rows.length);
  expect(patched.headers).toEqual(originalStore.headers);

  // Built-in verifier must pass every check
  const safety = verifySafetyInvariants(originalStore, patched);
  expect(safety.safe).toBe(true);
  expect(safety.checks.every((check) => check.passed)).toBe(true);

  // HARD INVARIANT 2: Locked columns and EVERY non-mapped column are 100%
  // byte-for-byte identical on every row in the original row order.
  for (const lockedHeader of SHOPIFY_LOCKED_HEADERS) {
    const colIdx = findExactHeaderIndex(originalStore.headers, lockedHeader);
    expect(colIdx).toBeGreaterThanOrEqual(0);
    for (let r = 0; r < originalStore.rows.length; r++) {
      expect(patched.rows[r][colIdx]).toBe(originalStore.rows[r][colIdx]);
    }
  }

  for (let c = 0; c < originalStore.headers.length; c++) {
    const header = originalStore.headers[c];
    if (allowedMutableHeaders.has(header)) continue;
    for (let r = 0; r < originalStore.rows.length; r++) {
      expect(patched.rows[r][c]).toBe(originalStore.rows[r][c]);
    }
  }

  // HARD INVARIANT 3: Image-only rows are 100% byte-for-byte identical across EVERY column
  for (const imgRowIdx of imageOnlyRowIndices) {
    expect(patched.rows[imgRowIdx]).toEqual(originalStore.rows[imgRowIdx]);
  }

  // Optional check: rows that should not mutate at all (e.g. unmatched rows when zeroUnmatchedInventory=false)
  if (unchangedRowIndices) {
    for (const rowIdx of unchangedRowIndices) {
      expect(patched.rows[rowIdx]).toEqual(originalStore.rows[rowIdx]);
    }
  }
}

/**
 * Helper to generate a realistic multi-product supplier sheet for Mode 2
 * 1,000-variant daily chunk splitter tests.
 */
function buildSyntheticSupplierSheet(
  productVariantCounts: readonly number[]
): ParsedSheet {
  const headers = [
    "Style Code",
    "Title",
    "Vendor",
    "Type",
    "Color",
    "Size",
    "Wholesale Cost",
    "MSRP",
    "SKU",
    "Stock",
    "Weight (g)",
    "Image URL",
  ];

  const colors = ["Navy", "Black", "Forest", "Sand", "Slate", "Rust", "Ivory", "Cobalt"];
  const sizes = ["XS", "S", "M", "L", "XL", "XXL", "30", "32", "34", "36"];
  const rows: string[][] = [];

  for (let p = 0; p < productVariantCounts.length; p++) {
    const productNum = String(p + 1).padStart(4, "0");
    const styleCode = `STY-${productNum}`;
    const title = `Alpine Expedition Jacket ${productNum}`;
    const variantCount = productVariantCounts[p];

    for (let v = 0; v < variantCount; v++) {
      const color = colors[Math.floor(v / sizes.length) % colors.length];
      const size = sizes[v % sizes.length];
      rows.push([
        styleCode,
        title,
        "Northwind Outdoor",
        "Outerwear",
        color,
        size,
        "55.00",
        "129.00",
        `NW-${productNum}-V${String(v + 1).padStart(2, "0")}`,
        String(10 + (v % 25)),
        "420",
        `https://cdn.northwindgear.example/catalog/${styleCode.toLowerCase()}.jpg`,
      ]);
    }
  }

  return {
    fileName: "synthetic-large-catalog.csv",
    headers,
    rows,
    sourceFormat: "csv",
  };
}

describe("Shared Shopify Schema Utilities", () => {
  it("parses UTF-8 BOM and RFC 4180 quoted fields losslessly and round-trips via serializeToCsv", () => {
    const rawCsv =
      '\uFEFFHandle,Title,"Body (HTML)",Variant Price\r\n' +
      'alpha-pack,"Alpha, ""Pro"" Pack","<p>Line 1\nLine 2</p>",149.99\r\n';
    const parsed = parseCsvString(rawCsv, "bom-test.csv");

    expect(parsed.headers).toEqual(["Handle", "Title", "Body (HTML)", "Variant Price"]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toEqual([
      "alpha-pack",
      'Alpha, "Pro" Pack',
      "<p>Line 1\nLine 2</p>",
      "149.99",
    ]);

    const reparsed = parseCsvString(serializeToCsv(parsed.headers, parsed.rows));
    expect(reparsed.headers).toEqual(parsed.headers);
    expect(reparsed.rows).toEqual(parsed.rows);
  });

  it("parses US/EU prices, currency symbols, smart quotes, handles, and match keys cleanly", () => {
    expect(parseFlexibleNumber("45,50")).toEqual({
      value: 45.5,
      cleanedFromComma: true,
      cleanedQuotes: false,
      cleanedCurrency: false,
    });
    expect(parseFlexibleNumber("\u201C129.00\u201D")).toEqual({
      value: 129,
      cleanedFromComma: false,
      cleanedQuotes: true,
      cleanedCurrency: false,
    });
    expect(parseFlexibleNumber("€1.299,50")).toEqual({
      value: 1299.5,
      cleanedFromComma: true,
      cleanedQuotes: false,
      cleanedCurrency: true,
    });
    expect(parseFlexibleNumber("$1,250.75")).toEqual({
      value: 1250.75,
      cleanedFromComma: false,
      cleanedQuotes: false,
      cleanedCurrency: true,
    });

    expect(replaceSmartQuotes("Men\u2019s \u201CPro\u201D Shell")).toEqual({
      value: `Men's "Pro" Shell`,
      changed: true,
    });
    expect(slugifyHandle("Men\u2019s Café 3L Shell — Pro!")).toBe("men-s-cafe-3l-shell-pro");
    expect(normalizeMatchKey("  nw-grs-nvy-m  ", true)).toBe("NW-GRS-NVY-M");
    expect(normalizeMatchKey("  nw-grs-nvy-m  ", false)).toBe("  nw-grs-nvy-m  ");
  });
});

describe("Mode 1: Safe Price & Stock Patcher Hard Invariants", () => {
  const TARGET_MUTABLE_HEADERS = new Set([
    "Variant Price",
    "Variant Compare At Price",
    "Variant Inventory Qty",
    "Cost per item",
  ]);
  const SAMPLE_IMAGE_ONLY_ROW_INDICES = [3, 7, 14] as const;
  const SAMPLE_UNMATCHED_ROW_INDICES = [10, 12, 17] as const;

  it("auto-detects sample mapping and reports exact sample counts, EU comma cleanup, and curly quote cleanup", () => {
    const { storeSheet, supplierSheet } = getSampleMode1Sheets();
    const mapping = autoDetectPatcherMapping(storeSheet, supplierSheet);

    expect(mapping).toEqual<PatcherMapping>({
      storeMatchCol: "Variant SKU",
      supplierMatchCol: "Supplier SKU",
      normalizeMatchKey: true,
      supplierPriceCol: "Unit Price",
      supplierCompareAtCol: "Compare At",
      supplierQtyCol: "Stock Qty",
      supplierCostCol: "Wholesale Cost",
    });

    const diff = runPatchDiff(storeSheet, supplierSheet, mapping, DEFAULT_PRICING_RULES);

    // Exact sample counts
    expect(diff.summary.totalStoreRows).toBe(18);
    expect(diff.summary.variantRows).toBe(15);
    expect(diff.summary.imageOnlyRows).toBe(3);
    expect(diff.summary.matchedCount).toBe(12);
    expect(diff.summary.priceUpCount).toBe(6);
    expect(diff.summary.priceDownCount).toBe(2);
    expect(diff.summary.pricesChanged).toBe(8);
    expect(diff.summary.droppedToZero).toBe(2);
    expect(diff.summary.newSupplierSkus).toBe(2);
    expect(diff.summary.unmatchedStoreSkus).toBe(3);
    expect(diff.summary.unmatchedStoreSkus).toBeGreaterThan(0);

    // EU decimal comma "45,50" cleaned to "45.50" (and cost "20,25" -> "20.25")
    const euRow = diff.rows.find((row) => row.sku === "NW-ATB-CHR-M");
    expect(euRow).toBeDefined();
    expect(euRow?.oldPrice).toBe("39.00");
    expect(euRow?.newPrice).toBe("45.50");
    expect(euRow?.newCost).toBe("20.25");
    expect(euRow?.cleanedNotes.some((n) => n.includes("45,50") && n.includes("45.50"))).toBe(true);
    expect(euRow?.cleanedNotes.some((n) => n.toLowerCase().includes("smart quotes"))).toBe(true);

    // Curly quotes “129.00” cleaned to "129.00"
    const curlyPriceRow = diff.rows.find((row) => row.sku === "NW-CTP-KHK-32");
    expect(curlyPriceRow).toBeDefined();
    expect(curlyPriceRow?.oldPrice).toBe("115.00");
    expect(curlyPriceRow?.newPrice).toBe("129.00");
    expect(curlyPriceRow?.cleanedNotes.some((n) => n.toLowerCase().includes("smart quotes"))).toBe(
      true
    );

    // Dropped-to-zero SKUs
    const zeroSkus = diff.rows.filter((r) => r.droppedToZero).map((r) => r.sku);
    expect(zeroSkus).toEqual(["NW-GRS-SLT-M", "NW-SDH-OBS-L"]);

    // Brand-new supplier SKUs
    expect(diff.newSkus.map((s) => s.sku)).toEqual(["NW-GRS-EMB-L", "NW-TLP-SLV-OS"]);
  });

  it("enforces Hard Invariants 1-4 in buildSafePatchedSheet AND after exportSafePatchCsv -> parseCsvString round-trip without mutating inputs", () => {
    const { storeSheet, supplierSheet } = getSampleMode1Sheets();
    const originalStoreSnapshot = cloneSheet(storeSheet);
    const originalSupplierSnapshot = cloneSheet(supplierSheet);

    const mapping = autoDetectPatcherMapping(storeSheet, supplierSheet);
    const diff = runPatchDiff(storeSheet, supplierSheet, mapping, DEFAULT_PRICING_RULES);

    const patchedSheet = buildSafePatchedSheet(storeSheet, diff);
    const exportedCsv = exportSafePatchCsv(storeSheet, diff);
    const roundTripSheet = parseCsvString(exportedCsv, storeSheet.fileName);

    // Input sheets must never be mutated
    expect(storeSheet).toEqual(originalStoreSnapshot);
    expect(supplierSheet).toEqual(originalSupplierSnapshot);

    // Verify Hard Invariants 1, 2, 3, 4 on both in-memory patched sheet and CSV round-trip
    assertMode1HardInvariants(
      originalStoreSnapshot,
      patchedSheet,
      TARGET_MUTABLE_HEADERS,
      SAMPLE_IMAGE_ONLY_ROW_INDICES,
      SAMPLE_UNMATCHED_ROW_INDICES
    );
    assertMode1HardInvariants(
      originalStoreSnapshot,
      roundTripSheet,
      TARGET_MUTABLE_HEADERS,
      SAMPLE_IMAGE_ONLY_ROW_INDICES,
      SAMPLE_UNMATCHED_ROW_INDICES
    );

    // Hard Invariant 4: Verify exact cells updated on matched rows in both patched & round-trip CSV
    const priceIdx = findExactHeaderIndex(originalStoreSnapshot.headers, "Variant Price");
    const compareAtIdx = findExactHeaderIndex(
      originalStoreSnapshot.headers,
      "Variant Compare At Price"
    );
    const qtyIdx = findExactHeaderIndex(originalStoreSnapshot.headers, "Variant Inventory Qty");
    const costIdx = findExactHeaderIndex(originalStoreSnapshot.headers, "Cost per item");

    // Row 0: NW-GRS-NVY-M (249->269, compareAt 289->299, qty 18->24, cost 112->121)
    expect(roundTripSheet.rows[0][priceIdx]).toBe("269.00");
    expect(roundTripSheet.rows[0][compareAtIdx]).toBe("299.00");
    expect(roundTripSheet.rows[0][qtyIdx]).toBe("24");
    expect(roundTripSheet.rows[0][costIdx]).toBe("121.00");

    // Row 2: NW-GRS-SLT-M (qty 9->0, price unchanged at 249.00)
    expect(roundTripSheet.rows[2][priceIdx]).toBe("249.00");
    expect(roundTripSheet.rows[2][qtyIdx]).toBe("0");

    // Row 8: NW-ATB-CHR-M (EU comma 45,50 -> 45.50, cost 20,25 -> 20.25)
    expect(roundTripSheet.rows[8][priceIdx]).toBe("45.50");
    expect(roundTripSheet.rows[8][costIdx]).toBe("20.25");

    // Row 11: NW-CTP-KHK-32 (curly quote “129.00” -> 129.00, compareAt 149.00)
    expect(roundTripSheet.rows[11][priceIdx]).toBe("129.00");
    expect(roundTripSheet.rows[11][compareAtIdx]).toBe("149.00");

    // Row 15: NW-RWP-COB-SM (price drop 159.00 -> 139.00, cost 72.00 -> 64.00)
    expect(roundTripSheet.rows[15][priceIdx]).toBe("139.00");
    expect(roundTripSheet.rows[15][costIdx]).toBe("64.00");

    // Row 13: NW-CTP-GRP-32 (matched but completely unchanged)
    expect(roundTripSheet.rows[13]).toEqual(originalStoreSnapshot.rows[13]);

    // Verify ONLY allowed target cells changed across the entire 18x30 matrix
    const matchedRowIndices = new Set(diff.rows.filter((r) => r.matched).map((r) => r.rowIndex));
    for (let r = 0; r < originalStoreSnapshot.rows.length; r++) {
      for (let c = 0; c < originalStoreSnapshot.headers.length; c++) {
        if (roundTripSheet.rows[r][c] !== originalStoreSnapshot.rows[r][c]) {
          expect(matchedRowIndices.has(r)).toBe(true);
          expect(TARGET_MUTABLE_HEADERS.has(originalStoreSnapshot.headers[c])).toBe(true);
        }
      }
    }
  });

  it("supports direct pricing mode with .99, .95, and whole smart rounding", () => {
    expect(applySmartRounding(45.5, "99")).toBe(45.99);
    expect(applySmartRounding(45.5, "95")).toBe(45.95);
    expect(applySmartRounding(45.5, "whole")).toBe(46);
    expect(applySmartRounding(45.49, "whole")).toBe(45);
    expect(applySmartRounding(45.5, "none")).toBe(45.5);
    expect(applySmartRounding(0, "99")).toBe(0);
    expect(applySmartRounding(-10, "95")).toBe(0);

    const { storeSheet, supplierSheet } = getSampleMode1Sheets();
    const mapping = autoDetectPatcherMapping(storeSheet, supplierSheet);

    const diff99 = runPatchDiff(storeSheet, supplierSheet, mapping, {
      ...DEFAULT_PRICING_RULES,
      mode: "direct",
      rounding: "99",
    });
    expect(diff99.rows.find((r) => r.sku === "NW-ATB-CHR-M")?.newPrice).toBe("45.99");
    expect(diff99.rows.find((r) => r.sku === "NW-GRS-NVY-M")?.newPrice).toBe("269.99");

    const diff95 = runPatchDiff(storeSheet, supplierSheet, mapping, {
      ...DEFAULT_PRICING_RULES,
      mode: "direct",
      rounding: "95",
    });
    expect(diff95.rows.find((r) => r.sku === "NW-ATB-CHR-M")?.newPrice).toBe("45.95");
    expect(diff95.rows.find((r) => r.sku === "NW-GRS-NVY-M")?.newPrice).toBe("269.95");

    const diffWhole = runPatchDiff(storeSheet, supplierSheet, mapping, {
      ...DEFAULT_PRICING_RULES,
      mode: "direct",
      rounding: "whole",
    });
    expect(diffWhole.rows.find((r) => r.sku === "NW-ATB-CHR-M")?.newPrice).toBe("46.00");
    expect(diffWhole.rows.find((r) => r.sku === "NW-GRS-NVY-M")?.newPrice).toBe("269.00");
  });

  it("supports markup pricing mode with multiplier (2.2x) and margin (50% -> 2x cost)", () => {
    const multiplierRules: PricingRules = {
      ...DEFAULT_PRICING_RULES,
      mode: "markup",
      markupType: "multiplier",
      multiplier: 2.2,
      rounding: "none",
    };
    expect(computePatchedPrice(100, multiplierRules)).toBe(220);
    expect(computePatchedPrice(50, { ...multiplierRules, rounding: "99" })).toBe(110.99);

    const marginRules: PricingRules = {
      ...DEFAULT_PRICING_RULES,
      mode: "markup",
      markupType: "margin",
      marginPercent: 50,
      rounding: "none",
    };
    // 50% gross margin => cost / (1 - 0.50) = 2x cost
    expect(computePatchedPrice(100, marginRules)).toBe(200);
    expect(computePatchedPrice(60, { ...marginRules, marginPercent: 60 })).toBe(150);

    // End-to-end Mode 1 diff using Wholesale Cost as supplierPriceCol
    const { storeSheet, supplierSheet } = getSampleMode1Sheets();
    const costBasedMapping: PatcherMapping = {
      ...autoDetectPatcherMapping(storeSheet, supplierSheet),
      supplierPriceCol: "Wholesale Cost",
    };

    const diffMultiplier = runPatchDiff(
      storeSheet,
      supplierSheet,
      costBasedMapping,
      multiplierRules
    );
    // NW-GRS-NVY-M cost = 121.00 -> 121 * 2.2 = 266.20
    expect(diffMultiplier.rows.find((r) => r.sku === "NW-GRS-NVY-M")?.newPrice).toBe("266.20");
    // NW-ATB-CHR-M cost = "20,25" -> 20.25 * 2.2 = 44.55
    expect(diffMultiplier.rows.find((r) => r.sku === "NW-ATB-CHR-M")?.newPrice).toBe("44.55");

    const diffMargin = runPatchDiff(storeSheet, supplierSheet, costBasedMapping, marginRules);
    // NW-GRS-NVY-M cost = 121.00 -> 50% margin = 242.00
    expect(diffMargin.rows.find((r) => r.sku === "NW-GRS-NVY-M")?.newPrice).toBe("242.00");
    // NW-ATB-CHR-M cost = 20.25 -> 50% margin = 40.50
    expect(diffMargin.rows.find((r) => r.sku === "NW-ATB-CHR-M")?.newPrice).toBe("40.50");
  });

  it("computes autoCompareAt (+20% over new price) on matched rows only and preserves safety invariants", () => {
    const { storeSheet, supplierSheet } = getSampleMode1Sheets();
    const mapping = autoDetectPatcherMapping(storeSheet, supplierSheet);
    const rules: PricingRules = {
      ...DEFAULT_PRICING_RULES,
      autoCompareAt: true,
      autoCompareAtPercent: 20,
      rounding: "none",
    };

    const diff = runPatchDiff(storeSheet, supplierSheet, mapping, rules);
    const patched = buildSafePatchedSheet(storeSheet, diff);
    const compareAtIdx = findExactHeaderIndex(storeSheet.headers, "Variant Compare At Price");

    // NW-GRS-NVY-M: newPrice 269.00 -> +20% = 322.80
    expect(diff.rows.find((r) => r.sku === "NW-GRS-NVY-M")?.newCompareAt).toBe("322.80");
    expect(patched.rows[0][compareAtIdx]).toBe("322.80");

    // NW-ATB-CHR-M: newPrice 45.50 -> +20% = 54.60 (even when store compareAt was blank)
    expect(diff.rows.find((r) => r.sku === "NW-ATB-CHR-M")?.newCompareAt).toBe("54.60");
    expect(patched.rows[8][compareAtIdx]).toBe("54.60");

    // Unmatched rows keep original Compare At untouched
    expect(patched.rows[10][compareAtIdx]).toBe(storeSheet.rows[10][compareAtIdx]);
    expect(patched.rows[12][compareAtIdx]).toBe(storeSheet.rows[12][compareAtIdx]);

    assertMode1HardInvariants(
      storeSheet,
      patched,
      TARGET_MUTABLE_HEADERS,
      SAMPLE_IMAGE_ONLY_ROW_INDICES,
      SAMPLE_UNMATCHED_ROW_INDICES
    );
  });

  it("zeroes unmatched variant SKUs when zeroUnmatchedInventory is true while leaving image-only rows 100% untouched", () => {
    const { storeSheet, supplierSheet } = getSampleMode1Sheets();
    const mapping = autoDetectPatcherMapping(storeSheet, supplierSheet);
    const rules: PricingRules = {
      ...DEFAULT_PRICING_RULES,
      zeroUnmatchedInventory: true,
    };

    const diff = runPatchDiff(storeSheet, supplierSheet, mapping, rules);
    const patched = buildSafePatchedSheet(storeSheet, diff);
    const roundTrip = parseCsvString(exportSafePatchCsv(storeSheet, diff));
    const qtyIdx = findExactHeaderIndex(storeSheet.headers, "Variant Inventory Qty");

    // 2 matched SKUs dropped to 0 + 3 unmatched SKUs zeroed = 5 droppedToZero
    expect(diff.summary.droppedToZero).toBe(5);
    expect(diff.summary.unmatchedStoreSkus).toBe(3);

    for (const unmatchedIdx of SAMPLE_UNMATCHED_ROW_INDICES) {
      const diffRow = diff.rows.find((r) => r.rowIndex === unmatchedIdx);
      expect(diffRow?.matched).toBe(false);
      expect(diffRow?.newQty).toBe("0");
      expect(diffRow?.droppedToZero).toBe(true);
      expect(diffRow?.status).toBe("out_of_stock");

      // Only Variant Inventory Qty changed on unmatched rows
      expect(patched.rows[unmatchedIdx][qtyIdx]).toBe("0");
      expect(roundTrip.rows[unmatchedIdx][qtyIdx]).toBe("0");
      for (let c = 0; c < storeSheet.headers.length; c++) {
        if (c === qtyIdx) continue;
        expect(roundTrip.rows[unmatchedIdx][c]).toBe(storeSheet.rows[unmatchedIdx][c]);
      }
    }

    // HARD INVARIANT 3: Image-only rows (empty SKU) remain 100% byte-for-byte identical across EVERY column!
    for (const imgIdx of SAMPLE_IMAGE_ONLY_ROW_INDICES) {
      expect(patched.rows[imgIdx]).toEqual(storeSheet.rows[imgIdx]);
      expect(roundTrip.rows[imgIdx]).toEqual(storeSheet.rows[imgIdx]);
      expect(roundTrip.rows[imgIdx][qtyIdx]).toBe("");
    }

    assertMode1HardInvariants(
      storeSheet,
      patched,
      TARGET_MUTABLE_HEADERS,
      SAMPLE_IMAGE_ONLY_ROW_INDICES
    );
    assertMode1HardInvariants(
      storeSheet,
      roundTrip,
      TARGET_MUTABLE_HEADERS,
      SAMPLE_IMAGE_ONLY_ROW_INDICES
    );
  });

  it("propagates manual inline overrides (newPrice, newQty) to diff KPIs, patched CSV, and change log CSV while keeping image-only rows immune", () => {
    const { storeSheet, supplierSheet } = getSampleMode1Sheets();
    const mapping = autoDetectPatcherMapping(storeSheet, supplierSheet);

    const overrides: Record<number, ManualOverride> = {
      // Override matched row 0 (NW-GRS-NVY-M)
      0: { newPrice: "279.99", newQty: "50" },
      // Override matched-unchanged row 13 (NW-CTP-GRP-32: 115.00->99.00 drop, qty 16->0 out of stock)
      13: { newPrice: "99.00", newQty: "0" },
      // Attempted override on image-only row 3 must be ignored
      3: { newPrice: "123.45", newQty: "99" },
    };

    const diff = runPatchDiff(storeSheet, supplierSheet, mapping, DEFAULT_PRICING_RULES, overrides);

    // KPIs reflect manual overrides: +1 price drop (2 -> 3) and +1 dropped to zero (2 -> 3)
    expect(diff.summary.priceUpCount).toBe(6);
    expect(diff.summary.priceDownCount).toBe(3);
    expect(diff.summary.pricesChanged).toBe(9);
    expect(diff.summary.droppedToZero).toBe(3);

    const row0 = diff.rows.find((r) => r.rowIndex === 0);
    expect(row0?.hasManualOverride).toBe(true);
    expect(row0?.newPrice).toBe("279.99");
    expect(row0?.newQty).toBe("50");

    const row13 = diff.rows.find((r) => r.rowIndex === 13);
    expect(row13?.hasManualOverride).toBe(true);
    expect(row13?.newPrice).toBe("99.00");
    expect(row13?.newQty).toBe("0");
    expect(row13?.droppedToZero).toBe(true);

    // Verify propagation to exported patched CSV
    const patchedRoundTrip = parseCsvString(exportSafePatchCsv(storeSheet, diff));
    const priceIdx = findExactHeaderIndex(storeSheet.headers, "Variant Price");
    const qtyIdx = findExactHeaderIndex(storeSheet.headers, "Variant Inventory Qty");

    expect(patchedRoundTrip.rows[0][priceIdx]).toBe("279.99");
    expect(patchedRoundTrip.rows[0][qtyIdx]).toBe("50");
    expect(patchedRoundTrip.rows[13][priceIdx]).toBe("99.00");
    expect(patchedRoundTrip.rows[13][qtyIdx]).toBe("0");

    // Image-only row 3 remains completely untouched despite override entry
    expect(patchedRoundTrip.rows[3]).toEqual(storeSheet.rows[3]);

    // Verify propagation to change log CSV
    const changeLogSheet = parseCsvString(exportChangeLogCsv(diff), "changelog.csv");
    expect(changeLogSheet.rows).toHaveLength(15);

    const skuCol = findExactHeaderIndex(changeLogSheet.headers, "SKU");
    const newPriceCol = findExactHeaderIndex(changeLogSheet.headers, "New Price");
    const newQtyCol = findExactHeaderIndex(changeLogSheet.headers, "New Qty");
    const overrideCol = findExactHeaderIndex(changeLogSheet.headers, "Manual Override");
    const rowNumCol = findExactHeaderIndex(changeLogSheet.headers, "Row");

    const logRow0 = changeLogSheet.rows.find((r) => r[skuCol] === "NW-GRS-NVY-M");
    expect(logRow0?.[rowNumCol]).toBe("2");
    expect(logRow0?.[newPriceCol]).toBe("279.99");
    expect(logRow0?.[newQtyCol]).toBe("50");
    expect(logRow0?.[overrideCol]).toBe("Yes");

    const logRow13 = changeLogSheet.rows.find((r) => r[skuCol] === "NW-CTP-GRP-32");
    expect(logRow13?.[rowNumCol]).toBe("15");
    expect(logRow13?.[newPriceCol]).toBe("99.00");
    expect(logRow13?.[newQtyCol]).toBe("0");
    expect(logRow13?.[overrideCol]).toBe("Yes");

    const logRow1 = changeLogSheet.rows.find((r) => r[skuCol] === "NW-GRS-NVY-L");
    expect(logRow1?.[overrideCol]).toBe("No");
  });

  it("exports only the 2 brand-new supplier SKUs with original supplier headers and exports full audit change log CSV", () => {
    const { storeSheet, supplierSheet } = getSampleMode1Sheets();
    const mapping = autoDetectPatcherMapping(storeSheet, supplierSheet);
    const diff = runPatchDiff(storeSheet, supplierSheet, mapping, DEFAULT_PRICING_RULES);

    const newSkusCsv = exportNewSupplierSkusCsv(supplierSheet, diff);
    const parsedNewSkus = parseCsvString(newSkusCsv, "new-skus.csv");

    expect(parsedNewSkus.headers).toEqual(supplierSheet.headers);
    expect(parsedNewSkus.rows).toHaveLength(2);
    expect(parsedNewSkus.rows[0]).toEqual([
      "NW-GRS-EMB-L",
      "Glacier Ridge 3L Shell - Ember L",
      "269.00",
      "299.00",
      "20",
      "121.00",
    ]);
    expect(parsedNewSkus.rows[1]).toEqual([
      "NW-TLP-SLV-OS",
      "Timberline Carbon Trekking Poles",
      "94.00",
      "110.00",
      "35",
      "41.50",
    ]);

    const changeLogCsv = exportChangeLogCsv(diff);
    const parsedLog = parseCsvString(changeLogCsv, "change-log.csv");

    expect(parsedLog.headers).toEqual([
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
    ]);
    expect(parsedLog.rows).toHaveLength(15);

    const skuCol = findExactHeaderIndex(parsedLog.headers, "SKU");
    const deltaCol = findExactHeaderIndex(parsedLog.headers, "Price Delta %");
    const notesCol = findExactHeaderIndex(parsedLog.headers, "Cleaning Notes");

    const euLogRow = parsedLog.rows.find((r) => r[skuCol] === "NW-ATB-CHR-M");
    expect(euLogRow?.[deltaCol]).toBe("+16.7%");
    expect(euLogRow?.[notesCol]).toContain("45,50");
    expect(euLogRow?.[notesCol]).toContain("45.50");
  });

  it("respects normalizeMatchKey toggle when supplier SKUs differ in case or surrounding whitespace", () => {
    const { storeSheet, supplierSheet } = getSampleMode1Sheets();
    const messySupplier = cloneSheet(supplierSheet);
    // Lowercase + whitespace-pad the first supplier SKU (NW-GRS-NVY-M)
    messySupplier.rows[0][0] = "  nw-grs-nvy-m  ";

    const normalizedMapping = autoDetectPatcherMapping(storeSheet, messySupplier);
    const diffNormalized = runPatchDiff(
      storeSheet,
      messySupplier,
      { ...normalizedMapping, normalizeMatchKey: true },
      DEFAULT_PRICING_RULES
    );
    expect(diffNormalized.rows.find((r) => r.sku === "NW-GRS-NVY-M")?.matched).toBe(true);
    expect(diffNormalized.rows.find((r) => r.sku === "NW-GRS-NVY-M")?.newPrice).toBe("269.00");

    const diffExact = runPatchDiff(
      storeSheet,
      messySupplier,
      { ...normalizedMapping, normalizeMatchKey: false },
      DEFAULT_PRICING_RULES
    );
    expect(diffExact.rows.find((r) => r.sku === "NW-GRS-NVY-M")?.matched).toBe(false);
    expect(diffExact.rows.find((r) => r.sku === "NW-GRS-NVY-M")?.newPrice).toBe("249.00");
  });

  it("strips Image Src, Image Position, Image Alt Text, and Variant Image columns and drops pure image-only rows when stripImageColumns is enabled", () => {
    const { storeSheet, supplierSheet } = getSampleMode1Sheets();
    // Inject a Variant Image column to verify all 4 media columns are excluded
    const storeWithVariantImage: ParsedSheet = {
      ...cloneSheet(storeSheet),
      headers: [...storeSheet.headers, "Variant Image"],
      rows: storeSheet.rows.map((row, idx) => [
        ...row,
        idx === 0 ? "https://cdn.northwindgear.example/images/variant-navy-m.jpg" : "",
      ]),
    };

    const mapping = autoDetectPatcherMapping(storeWithVariantImage, supplierSheet);
    const diff = runPatchDiff(
      storeWithVariantImage,
      supplierSheet,
      mapping,
      DEFAULT_PRICING_RULES
    );

    const strippedSheet = buildSafePatchedSheet(storeWithVariantImage, diff, {
      stripImageColumns: true,
    });

    // 18 input rows minus 3 pure image-only rows === 15 variant rows
    expect(strippedSheet.rows).toHaveLength(15);
    // All 4 image columns removed (31 -> 27 columns)
    expect(strippedSheet.headers).toHaveLength(storeWithVariantImage.headers.length - 4);
    for (const imgCol of SHOPIFY_IMAGE_STRIP_HEADERS) {
      expect(strippedSheet.headers).not.toContain(imgCol);
    }

    // Safety invariant verifier must pass in strip mode
    const safety = verifySafetyInvariants(storeWithVariantImage, strippedSheet, {
      stripImageColumns: true,
    });
    expect(safety.safe).toBe(true);
    expect(safety.checks.every((c) => c.passed)).toBe(true);
    expect(
      safety.checks.some((c) =>
        c.label.includes("zero media duplication risk")
      )
    ).toBe(true);

    // Round-trip CSV check: no blank rows, prices updated, Handles/Options preserved
    const csv = exportSafePatchCsv(storeWithVariantImage, diff, {
      stripImageColumns: true,
    });
    const reparsed = parseCsvString(csv, "stripped-patched.csv");
    expect(reparsed.rows).toHaveLength(15);
    for (const imgCol of SHOPIFY_IMAGE_STRIP_HEADERS) {
      expect(reparsed.headers).not.toContain(imgCol);
    }
    const skuIdx = findExactHeaderIndex(reparsed.headers, "Variant SKU");
    const priceIdx = findExactHeaderIndex(reparsed.headers, "Variant Price");
    expect(reparsed.rows.every((r) => r[skuIdx].trim() !== "")).toBe(true);
    const nvyM = reparsed.rows.find((r) => r[skuIdx] === "NW-GRS-NVY-M");
    expect(nvyM?.[priceIdx]).toBe("269.00");

    // When unchecked (stripImageColumns: false), preserves all 18 rows and all image columns
    const preservedSheet = buildSafePatchedSheet(storeWithVariantImage, diff, {
      stripImageColumns: false,
    });
    expect(preservedSheet.rows).toHaveLength(18);
    expect(preservedSheet.headers).toEqual(storeWithVariantImage.headers);
    const preservedSafety = verifySafetyInvariants(
      storeWithVariantImage,
      preservedSheet,
      { stripImageColumns: false }
    );
    expect(preservedSafety.safe).toBe(true);
    expect(
      preservedSafety.checks.some((c) =>
        c.label.includes("Image rows locked & preserved")
      )
    ).toBe(true);
  });

  it("exports Shopify-compliant Inventory-Only CSV with only stock-changed SKUs, carried-forward options, custom Location, and raw string SKUs preserved", () => {
    const { storeSheet, supplierSheet } = getSampleMode1Sheets();
    // Give one stock-changed SKU a leading-zero string SKU to prove zero numeric coercion
    const storeLeadingZero = cloneSheet(storeSheet);
    const supplierLeadingZero = cloneSheet(supplierSheet);
    const storeSkuIdx = findExactHeaderIndex(storeLeadingZero.headers, "Variant SKU");
    // Row index 4 is NW-SDH-FOR-M? Let's locate NW-SDH-FOR-M dynamically (child row with blank Title/Option1 Name/Option2 Name!)
    const targetStoreRow = storeLeadingZero.rows.findIndex(
      (r) => r[storeSkuIdx] === "NW-SDH-FOR-M"
    );
    const targetSupplierRow = supplierLeadingZero.rows.findIndex(
      (r) => r[0] === "NW-SDH-FOR-M"
    );
    expect(targetStoreRow).toBeGreaterThan(0);
    expect(targetSupplierRow).toBeGreaterThanOrEqual(0);
    storeLeadingZero.rows[targetStoreRow][storeSkuIdx] = "00099412";
    supplierLeadingZero.rows[targetSupplierRow][0] = "00099412";

    const mapping = autoDetectPatcherMapping(storeLeadingZero, supplierLeadingZero);
    const diff = runPatchDiff(
      storeLeadingZero,
      supplierLeadingZero,
      mapping,
      DEFAULT_PRICING_RULES
    );

    // 5 stock changes in the Northwind sample
    expect(diff.summary.stockChanged).toBe(5);

    const invSheet = buildInventoryOnlySheet(
      storeLeadingZero,
      diff,
      "West Coast 3PL"
    );
    expect(invSheet.headers).toEqual([...SHOPIFY_INVENTORY_CSV_HEADERS]);
    expect(invSheet.rows).toHaveLength(5);

    const invCsv = exportInventoryOnlyCsv(
      storeLeadingZero,
      diff,
      "West Coast 3PL"
    );
    const parsed = parseCsvString(invCsv, "inventory.csv");
    expect(parsed.headers).toEqual([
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
    ]);
    expect(parsed.rows).toHaveLength(5);

    // Verify child row carried forward Title, Option1 Name, Option2 Name, and preserved raw leading-zero SKU
    const leadingZeroRow = parsed.rows.find((r) => r[8] === "00099412");
    expect(leadingZeroRow).toBeDefined();
    expect(leadingZeroRow?.[0]).toBe("summit-down-hoodie");
    expect(leadingZeroRow?.[1]).toBe("Summit 800-Fill Down Hoodie");
    expect(leadingZeroRow?.[2]).toBe("Color");
    expect(leadingZeroRow?.[3]).toBe("Forest");
    expect(leadingZeroRow?.[4]).toBe("Size");
    expect(leadingZeroRow?.[5]).toBe("M");
    expect(leadingZeroRow?.[6]).toBe("");
    expect(leadingZeroRow?.[7]).toBe("");
    expect(leadingZeroRow?.[8]).toBe("00099412");
    expect(leadingZeroRow?.[9]).toBe("");
    expect(leadingZeroRow?.[10]).toBe("");
    expect(leadingZeroRow?.[11]).toBe("West Coast 3PL");
    expect(leadingZeroRow?.[12]).toBe(""); // Bin name
    expect(leadingZeroRow?.[13]).toBe(""); // Incoming (not editable)
    expect(leadingZeroRow?.[14]).toBe(""); // Unavailable (not editable)
    expect(leadingZeroRow?.[15]).toBe(""); // Committed (not editable)
    expect(leadingZeroRow?.[16]).toBe(""); // Available (not editable)
    expect(leadingZeroRow?.[17]).toBe(""); // On hand (current)
    expect(leadingZeroRow?.[18]).toBe("28"); // On hand (new)

    // Verify blank location falls back to "Shop location"
    const defaultLocCsv = exportInventoryOnlyCsv(storeLeadingZero, diff, "   ");
    const defaultParsed = parseCsvString(defaultLocCsv);
    expect(defaultParsed.rows.every((r) => r[11] === "Shop location")).toBe(true);
  });
});

describe("Mode 2: Variant-Safe New Catalog Builder Invariants", () => {
  it("groups the 12-row sample sheet into 4 multi-variant products with clean URL-safe Handles and strict parent-only fields", () => {
    const sampleSheet = getSampleMode2Sheet();
    const mapping = autoDetectBuilderMapping(sampleSheet);

    expect(mapping.groupByColumn).toBe("Style Code");
    expect(mapping.columns.Title).toBe("Title");
    expect(mapping.columns.Vendor).toBe("Vendor");
    expect(mapping.columns.Type).toBe("Type");
    expect(mapping.columns["Option1 Value"]).toBe("Color");
    expect(mapping.columns["Option2 Value"]).toBe("Size");
    expect(mapping.defaults.option1Name).toBe("Color");
    expect(mapping.defaults.option2Name).toBe("Size");

    const result = buildShopifyCatalog(sampleSheet, mapping);

    expect(result.headers).toEqual([...SHOPIFY_BUILDER_HEADERS]);
    expect(result.productCount).toBe(4);
    expect(result.variantRowCount).toBe(12);
    expect(result.rows).toHaveLength(12);
    expect(result.duplicateIssues).toHaveLength(0);
    expect(result.exceedsDailyLimit).toBe(false);
    expect(result.chunks).toHaveLength(1);

    const handleIdx = findExactHeaderIndex(result.headers, "Handle");
    const uniqueHandles = Array.from(new Set(result.rows.map((r) => r[handleIdx])));
    expect(uniqueHandles).toEqual([
      "coastal-linen-camp-shirt",
      "mercer-heavyweight-pocket-tee",
      "bayside-organic-cotton-chino",
      "marin-packable-windbreaker",
    ]);

    // Every Handle is strictly URL-safe lowercase slug
    for (const handle of uniqueHandles) {
      expect(handle).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    }

    // Verify parent-only fields appear ONLY on the first row of each Handle and are strictly "" on all child rows
    const checkedParentHeaders = [
      "Title",
      "Vendor",
      "Type",
      "Published",
      "Option1 Name",
      "Option2 Name",
      "Status",
    ] as const;

    const seenHandles = new Set<string>();
    for (let r = 0; r < result.rows.length; r++) {
      const row = result.rows[r];
      const handle = row[handleIdx];
      const isFirstRowForHandle = !seenHandles.has(handle);
      seenHandles.add(handle);

      expect(result.rowMeta[r].isParentRow).toBe(isFirstRowForHandle);

      for (const header of checkedParentHeaders) {
        const colIdx = findExactHeaderIndex(result.headers, header);
        if (isFirstRowForHandle) {
          expect(row[colIdx]).not.toBe("");
        } else {
          expect(row[colIdx]).toBe("");
        }
      }

      // Also verify ALL SHOPIFY_PARENT_ONLY_HEADERS are strictly "" on every child row
      if (!isFirstRowForHandle) {
        for (const parentOnlyHeader of SHOPIFY_PARENT_ONLY_HEADERS) {
          const colIdx = findExactHeaderIndex(result.headers, parentOnlyHeader);
          if (colIdx !== -1) {
            expect(row[colIdx]).toBe("");
          }
        }
      }
    }

    // Cross-mode sanity: exported Mode 2 CSV must pass Mode 3 pre-flight validator with 9/9 checks!
    const parsedCatalog = parseCsvString(result.csv, "built-catalog.csv");
    const validation = auditShopifyCsv(parsedCatalog);
    expect(validation.summary.readyForShopify).toBe(true);
    expect(validation.summary.passedCategories).toBe(18);
  });

  it("detects duplicate (Color, Size) option combinations within a Handle and clears them via optionOverrides", () => {
    const baseSheet = getSampleMode2Sheet();
    const dupSheet = cloneSheet(baseSheet);
    const sizeIdx = findExactHeaderIndex(dupSheet.headers, "Size");

    // Make row 1 (SPR-101 Sand / L) collide with row 0 (SPR-101 Sand / M)
    dupSheet.rows[1][sizeIdx] = "M";

    const mapping = autoDetectBuilderMapping(dupSheet);
    const beforeFix = buildShopifyCatalog(dupSheet, mapping);

    expect(beforeFix.duplicateIssues.length).toBeGreaterThan(0);
    expect(beforeFix.duplicateIssues).toHaveLength(1);
    expect(beforeFix.duplicateIssues[0].handle).toBe("coastal-linen-camp-shirt");
    expect(beforeFix.duplicateIssues[0].optionCombo).toBe("Sand / M");
    expect(beforeFix.duplicateIssues[0].rowIndices).toEqual([0, 1]);
    expect(beforeFix.duplicateRowIndices).toEqual([0, 1]);
    expect(beforeFix.rowMeta[0].isDuplicateOption).toBe(true);
    expect(beforeFix.rowMeta[1].isDuplicateOption).toBe(true);

    // Fix the colliding cell using optionOverrides
    const afterFix = buildShopifyCatalog(dupSheet, mapping, {
      1: { option2Value: "XL" },
    });

    expect(afterFix.duplicateIssues).toHaveLength(0);
    expect(afterFix.duplicateRowIndices).toHaveLength(0);
    expect(afterFix.rowMeta[0].isDuplicateOption).toBe(false);
    expect(afterFix.rowMeta[1].isDuplicateOption).toBe(false);
    expect(afterFix.rowMeta[1].option2Value).toBe("XL");

    const opt2ValIdx = findExactHeaderIndex(afterFix.headers, "Option2 Value");
    expect(afterFix.rows[1][opt2ValIdx]).toBe("XL");
  });

  it("HARD INVARIANT (1,000-Variant Auto-Splitter): splits 250 products x 5 variants (1,250 rows) with ZERO Handles split across chunks", () => {
    const productCounts = new Array<number>(250).fill(5);
    const largeSheet = buildSyntheticSupplierSheet(productCounts);
    const mapping = autoDetectBuilderMapping(largeSheet);

    const result = buildShopifyCatalog(largeSheet, mapping);

    expect(result.productCount).toBe(250);
    expect(result.variantRowCount).toBe(1250);
    expect(result.duplicateIssues).toHaveLength(0);
    expect(result.exceedsDailyLimit).toBe(true);
    expect(result.chunks.length).toBeGreaterThanOrEqual(2);
    expect(result.chunks).toHaveLength(2);

    // Total rows across all chunks === total catalog rows
    const totalChunkRows = result.chunks.reduce((sum, chunk) => sum + chunk.rowCount, 0);
    expect(totalChunkRows).toBe(1250);
    expect(result.chunks[0].rowCount).toBe(1000);
    expect(result.chunks[1].rowCount).toBe(250);

    // ZERO Handles ever appear in more than one chunk + each chunk CSV parses cleanly
    const handleToChunkDay = new Map<string, number>();
    const handleIdx = findExactHeaderIndex(result.headers, "Handle");

    for (const chunk of result.chunks) {
      expect(chunk.rowCount).toBeLessThanOrEqual(SHOPIFY_DAILY_VARIANT_LIMIT);
      expect(chunk.rows).toHaveLength(chunk.rowCount);

      const parsedChunk = parseCsvString(chunk.csv, chunk.fileName);
      expect(parsedChunk.headers).toEqual(result.headers);
      expect(parsedChunk.rows).toHaveLength(chunk.rowCount);

      const handlesInChunk = new Set<string>();
      for (const row of parsedChunk.rows) {
        const handle = row[handleIdx];
        expect(handle).not.toBe("");
        handlesInChunk.add(handle);
      }

      expect(handlesInChunk.size).toBe(chunk.productCount);
      for (const handle of handlesInChunk) {
        expect(handleToChunkDay.has(handle)).toBe(false);
        handleToChunkDay.set(handle, chunk.dayNumber);
      }
    }

    expect(handleToChunkDay.size).toBe(250);
  });

  it("HARD INVARIANT (1,000-Variant Boundary Crossing): keeps an 8-variant product crossing row 1,000 (995 + 8 = 1,003) completely intact in Day 2", () => {
    // 199 products x 5 = 995 rows, product #200 has 8 rows (would reach 1,003), + 20 products x 5 = 100 rows => 1,103 rows total
    const productCounts = [
      ...new Array<number>(199).fill(5),
      8,
      ...new Array<number>(20).fill(5),
    ];
    const boundarySheet = buildSyntheticSupplierSheet(productCounts);
    const mapping: CatalogBuilderMapping = {
      ...autoDetectBuilderMapping(boundarySheet),
      defaults: { ...DEFAULT_BUILDER_DEFAULTS, option1Name: "Color", option2Name: "Size" },
    };

    const result = buildShopifyCatalog(boundarySheet, mapping);

    expect(result.productCount).toBe(220);
    expect(result.variantRowCount).toBe(1103);
    expect(result.exceedsDailyLimit).toBe(true);
    expect(result.chunks.length).toBeGreaterThanOrEqual(2);
    expect(result.chunks).toHaveLength(2);

    // Day 1 must flush at 995 rows (199 products) so product #200 is NEVER split
    expect(result.chunks[0].rowCount).toBe(995);
    expect(result.chunks[0].productCount).toBe(199);

    // Day 2 starts with all 8 rows of product #200 + remaining 100 rows = 108 rows (21 products)
    expect(result.chunks[1].rowCount).toBe(108);
    expect(result.chunks[1].productCount).toBe(21);

    const totalChunkRows = result.chunks.reduce((sum, chunk) => sum + chunk.rowCount, 0);
    expect(totalChunkRows).toBe(1103);

    const boundaryHandle = "alpine-expedition-jacket-0200";
    const handleIdx = findExactHeaderIndex(result.headers, "Handle");
    const titleIdx = findExactHeaderIndex(result.headers, "Title");

    const day1Parsed = parseCsvString(result.chunks[0].csv, result.chunks[0].fileName);
    const day2Parsed = parseCsvString(result.chunks[1].csv, result.chunks[1].fileName);

    // Product #200 appears 0 times in Day 1 and all 8 times contiguously at start of Day 2
    expect(day1Parsed.rows.filter((r) => r[handleIdx] === boundaryHandle)).toHaveLength(0);
    const day2BoundaryRows = day2Parsed.rows.filter((r) => r[handleIdx] === boundaryHandle);
    expect(day2BoundaryRows).toHaveLength(8);
    expect(day2Parsed.rows[0][handleIdx]).toBe(boundaryHandle);
    expect(day2Parsed.rows[0][titleIdx]).toBe("Alpine Expedition Jacket 0200");
    for (let i = 1; i < 8; i++) {
      expect(day2Parsed.rows[i][handleIdx]).toBe(boundaryHandle);
      expect(day2Parsed.rows[i][titleIdx]).toBe("");
    }

    // Prove ZERO Handle overlap across all chunks
    const day1Handles = new Set(day1Parsed.rows.map((r) => r[handleIdx]));
    const day2Handles = new Set(day2Parsed.rows.map((r) => r[handleIdx]));
    for (const handle of day1Handles) {
      expect(day2Handles.has(handle)).toBe(false);
    }
    expect(day1Handles.size + day2Handles.size).toBe(220);

    // Also verify splitCatalogIntoChunks directly with a tighter limit spanning 3+ chunks
    const smallChunks = splitCatalogIntoChunks(result.headers, result.rows.slice(0, 35), 12, "batch");
    expect(smallChunks.length).toBeGreaterThanOrEqual(3);
    expect(smallChunks.reduce((sum, c) => sum + c.rowCount, 0)).toBe(35);
    const seenAcrossSmallChunks = new Set<string>();
    for (const chunk of smallChunks) {
      const parsed = parseCsvString(chunk.csv, chunk.fileName);
      const uniqueInChunk = new Set(parsed.rows.map((r) => r[handleIdx]));
      for (const h of uniqueInChunk) {
        expect(seenAcrossSmallChunks.has(h)).toBe(false);
        seenAcrossSmallChunks.add(h);
      }
    }
  });

  it("auto-detects WooCommerce-style headers and assigns Title / Default Title to optionless single-variant products", () => {
    const wooCsv = [
      "Parent,Name,Brand,Regular price,SKU,Stock,Attribute 1 name,Attribute 1 value(s),Attribute 2 name,Attribute 2 value(s),Images",
      "WC-100,Summit Bottle,Northwind,34.50,WB-100,25,,,,,https://cdn.example.com/bottle.jpg",
      "WC-200,Trail Sock,Northwind,18.00,WS-200-S,40,Color,Olive,Size,S,https://cdn.example.com/sock.jpg",
      "WC-200,Trail Sock,Northwind,18.00,WS-200-M,35,Color,Olive,Size,M,https://cdn.example.com/sock.jpg",
    ].join("\r\n");

    const wooSheet = parseCsvString(wooCsv, "woocommerce-export.csv");
    const mapping = autoDetectBuilderMapping(wooSheet);
    const result = buildShopifyCatalog(wooSheet, mapping);

    expect(result.productCount).toBe(2);
    expect(result.variantRowCount).toBe(3);
    expect(result.duplicateIssues).toHaveLength(0);

    const opt1NameIdx = findExactHeaderIndex(result.headers, "Option1 Name");
    const opt1ValIdx = findExactHeaderIndex(result.headers, "Option1 Value");
    const opt2NameIdx = findExactHeaderIndex(result.headers, "Option2 Name");
    const opt2ValIdx = findExactHeaderIndex(result.headers, "Option2 Value");
    const titleIdx = findExactHeaderIndex(result.headers, "Title");

    // Single-variant product without options uses Shopify's Title / Default Title convention
    expect(result.rows[0][opt1NameIdx]).toBe("Title");
    expect(result.rows[0][opt1ValIdx]).toBe("Default Title");

    // Multi-variant WooCommerce product puts Option1/2 Name only on parent row
    expect(result.rows[1][titleIdx]).toBe("Trail Sock");
    expect(result.rows[1][opt1NameIdx]).toBe("Color");
    expect(result.rows[1][opt1ValIdx]).toBe("Olive");
    expect(result.rows[1][opt2NameIdx]).toBe("Size");
    expect(result.rows[1][opt2ValIdx]).toBe("S");

    expect(result.rows[2][titleIdx]).toBe("");
    expect(result.rows[2][opt1NameIdx]).toBe("");
    expect(result.rows[2][opt2NameIdx]).toBe("");
    expect(result.rows[2][opt1ValIdx]).toBe("Olive");
    expect(result.rows[2][opt2ValIdx]).toBe("M");
  });
});

describe("Mode 3: CSV Pre-Flight Validator & Auto-Fixer", () => {
  it("detects all 6 seeded errors in getSampleMode3Sheet()", () => {
    const brokenSheet = getSampleMode3Sheet();
    const report = auditShopifyCsv(brokenSheet);

    expect(report.summary.totalRows).toBe(8);
    expect(report.summary.totalCategories).toBe(18);
    expect(report.summary.readyForShopify).toBe(false);

    const detectedCodes = new Set(report.issues.map((issue) => issue.code));
    const expectedSeededCodes: ValidationIssueCode[] = [
      "NON_CONTIGUOUS_HANDLES",
      "SMART_QUOTES",
      "INVALID_INVENTORY_POLICY",
      "EUROPEAN_DECIMAL_COMMA",
      "SCIENTIFIC_NOTATION_BARCODE",
      "DUPLICATE_OPTION_COMBO",
    ];
    for (const code of expectedSeededCodes) {
      expect(detectedCodes.has(code)).toBe(true);
    }

    // Verify exact counts & autoFixable flags for the 6 seeded issue types
    const issuesOf = (code: ValidationIssueCode) => report.issues.filter((i) => i.code === code);
    expect(issuesOf("NON_CONTIGUOUS_HANDLES")).toHaveLength(1);
    expect(issuesOf("NON_CONTIGUOUS_HANDLES")[0].autoFixable).toBe(true);
    expect(issuesOf("SMART_QUOTES")).toHaveLength(2);
    expect(issuesOf("SMART_QUOTES").every((i) => i.autoFixable)).toBe(true);
    expect(issuesOf("INVALID_INVENTORY_POLICY")).toHaveLength(1);
    expect(issuesOf("INVALID_INVENTORY_POLICY")[0].autoFixable).toBe(true);
    expect(issuesOf("EUROPEAN_DECIMAL_COMMA")).toHaveLength(1);
    expect(issuesOf("EUROPEAN_DECIMAL_COMMA")[0].suggestedValue).toBe("39.95");
    expect(issuesOf("SCIENTIFIC_NOTATION_BARCODE")).toHaveLength(1);
    expect(issuesOf("SCIENTIFIC_NOTATION_BARCODE")[0].autoFixable).toBe(false);
    expect(issuesOf("DUPLICATE_OPTION_COMBO")).toHaveLength(1);
    expect(issuesOf("DUPLICATE_OPTION_COMBO")[0].autoFixable).toBe(false);

    // The other 3 checks pass on the sample sheet
    expect(issuesOf("BLANK_INVENTORY_QTY")).toHaveLength(0);
    expect(issuesOf("HEADER_ISSUE")).toHaveLength(0);
    expect(issuesOf("MALFORMED_IMAGE_URL")).toHaveLength(0);
    expect(report.summary.passedCategories).toBe(12);
  });

  it("auto-fixes the 4 fixable categories (with parent row Title first on regrouping) and reaches 9/9 readyForShopify after inline cellEdits for the 2 manual issues", () => {
    const brokenSheet = getSampleMode3Sheet();
    const originalSnapshot = cloneSheet(brokenSheet);

    // Step 1: Run automatic fixes without manual cellEdits
    const autoFixResult = applyValidatorFixes(brokenSheet);

    // Original input sheet must not be mutated
    expect(brokenSheet).toEqual(originalSnapshot);

    const { fixedSheet, afterReport } = autoFixResult;
    const handleIdx = findExactHeaderIndex(fixedSheet.headers, "Handle");
    const titleIdx = findExactHeaderIndex(fixedSheet.headers, "Title");
    const bodyIdx = findExactHeaderIndex(fixedSheet.headers, "Body (HTML)");
    const policyIdx = findExactHeaderIndex(fixedSheet.headers, "Variant Inventory Policy");
    const priceIdx = findExactHeaderIndex(fixedSheet.headers, "Variant Price");

    // 1. Non-contiguous handles became contiguous with parent row (Title populated) FIRST
    const handlesOrder = fixedSheet.rows.map((r) => r[handleIdx]);
    expect(handlesOrder).toEqual([
      "glacier-ridge-3l-shell",
      "glacier-ridge-3l-shell",
      "glacier-ridge-3l-shell",
      "summit-down-hoodie",
      "summit-down-hoodie",
      "alpine-thermal-base-layer",
      "alpine-thermal-base-layer",
      "alpine-thermal-base-layer",
    ]);
    expect(fixedSheet.rows[0][titleIdx]).toBe('Glacier Ridge 3L Shell - "All-Weather" Edition');
    expect(fixedSheet.rows[1][titleIdx]).toBe("");
    expect(fixedSheet.rows[2][titleIdx]).toBe("");

    // 2. Curly quotes converted to straight quotes
    expect(fixedSheet.rows[0][bodyIdx]).toContain("Men's waterproof 3-layer alpine hardshell");

    // 3. Invalid inventory policy "backorder" fixed to "deny"
    expect(fixedSheet.rows[3][policyIdx]).toBe("deny");

    // 4. European decimal comma "39,95" fixed to "39.95"
    expect(fixedSheet.rows[5][priceIdx]).toBe("39.95");

    // 5. Exactly the 2 manual issues remain (scientific notation barcode + duplicate option combo)
    expect(afterReport.summary.readyForShopify).toBe(false);
    expect(afterReport.summary.manualCount).toBe(2);
    expect(afterReport.summary.autoFixableCount).toBe(0);
    expect(afterReport.issues.map((i) => i.code).sort()).toEqual([
      "DUPLICATE_OPTION_COMBO",
      "SCIENTIFIC_NOTATION_BARCODE",
    ]);

    // Step 2a: Apply inline cellEdits on fixedSheet using afterReport issue coordinates
    const barcodeIssue = afterReport.issues.find((i) => i.code === "SCIENTIFIC_NOTATION_BARCODE")!;
    const dupIssue = afterReport.issues.find((i) => i.code === "DUPLICATE_OPTION_COMBO")!;
    expect(barcodeIssue.rowIndex).toBeDefined();
    expect(barcodeIssue.colIndex).toBeDefined();
    expect(dupIssue.rowIndex).toBeDefined();
    expect(dupIssue.colIndex).toBeDefined();

    const step2Edits: ValidatorCellEdit[] = [
      {
        rowIndex: barcodeIssue.rowIndex!,
        colIndex: barcodeIssue.colIndex!,
        value: "8012345678905",
      },
      {
        rowIndex: dupIssue.rowIndex!,
        colIndex: dupIssue.colIndex!,
        value: "L",
      },
    ];
    const finalResult = applyValidatorFixes(fixedSheet, { cellEdits: step2Edits });

    expect(finalResult.afterReport.summary.readyForShopify).toBe(true);
    expect(finalResult.afterReport.summary.passedCategories).toBe(18);
    expect(finalResult.afterReport.summary.totalIssues).toBe(0);
    expect(finalResult.afterReport.summary.errorCount).toBe(0);
    expect(finalResult.remainingManualCount).toBe(0);

    // Round-trip parsed CSV also passes 9/9 checks
    const reparsedClean = parseCsvString(finalResult.fixedCsv, "clean-shopify.csv");
    const roundTripAudit = auditShopifyCsv(reparsedClean);
    expect(roundTripAudit.summary.readyForShopify).toBe(true);
    expect(roundTripAudit.summary.passedCategories).toBe(18);

    // Step 2b: Also verify single-pass applyValidatorFixes(brokenSheet, { cellEdits }) works before regrouping
    const beforeBarcode = autoFixResult.beforeReport.issues.find(
      (i) => i.code === "SCIENTIFIC_NOTATION_BARCODE"
    )!;
    const beforeDup = autoFixResult.beforeReport.issues.find(
      (i) => i.code === "DUPLICATE_OPTION_COMBO"
    )!;
    const oneShotResult = applyValidatorFixes(brokenSheet, {
      cellEdits: [
        {
          rowIndex: beforeBarcode.rowIndex!,
          colIndex: beforeBarcode.colIndex!,
          value: "8012345678905",
        },
        {
          rowIndex: beforeDup.rowIndex!,
          colIndex: beforeDup.colIndex!,
          value: "L",
        },
      ],
    });
    expect(oneShotResult.afterReport.summary.readyForShopify).toBe(true);
    expect(oneShotResult.afterReport.summary.passedCategories).toBe(18);
  });

  it("places parent row with Title first even when a child variant row appeared earlier in a non-contiguous Handle", () => {
    const csv = [
      "Handle,Title,Option1 Name,Option1 Value,Variant SKU,Variant Inventory Tracker,Variant Inventory Qty,Variant Inventory Policy,Variant Price",
      "split-jacket,,,L,SJ-L,shopify,5,deny,120.00",
      "other-item,Other Item,Size,M,OI-M,shopify,3,deny,40.00",
      "split-jacket,Split Jacket,Size,M,SJ-M,shopify,8,deny,120.00",
    ].join("\r\n");

    const sheet = parseCsvString(csv, "child-first.csv");
    const result = applyValidatorFixes(sheet);

    expect(result.afterReport.summary.readyForShopify).toBe(true);
    expect(result.afterReport.summary.passedCategories).toBe(18);
    // Parent row with non-empty Title must come before child row SJ-L
    expect(result.fixedSheet.rows[0][0]).toBe("split-jacket");
    expect(result.fixedSheet.rows[0][1]).toBe("Split Jacket");
    expect(result.fixedSheet.rows[0][4]).toBe("SJ-M");
    expect(result.fixedSheet.rows[1][0]).toBe("split-jacket");
    expect(result.fixedSheet.rows[1][1]).toBe("");
    expect(result.fixedSheet.rows[1][4]).toBe("SJ-L");
  });

  it("checks and auto-fixes BLANK_INVENTORY_QTY on shopify-tracked rows without touching untracked rows", () => {
    const csv = [
      "Handle,Title,Option1 Name,Option1 Value,Variant SKU,Variant Inventory Tracker,Variant Inventory Qty,Variant Inventory Policy,Variant Price",
      "trail-cap,Trail Cap,Size,S,TC-S,shopify,,deny,29.00",
      "trail-cap,,,M,TC-M,, ,deny,29.00",
      "trail-cap,,,L,TC-L,shopify,12,deny,29.00",
    ].join("\r\n");

    const sheet = parseCsvString(csv, "blank-qty.csv");
    const before = auditShopifyCsv(sheet);
    const blankIssues = before.issues.filter((i) => i.code === "BLANK_INVENTORY_QTY");

    expect(blankIssues).toHaveLength(1);
    expect(blankIssues[0].autoFixable).toBe(true);
    expect(blankIssues[0].rowIndex).toBe(0);
    expect(blankIssues[0].suggestedValue).toBe("0");

    const fixed = applyValidatorFixes(sheet);
    const qtyIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Variant Inventory Qty");

    expect(fixed.fixedSheet.rows[0][qtyIdx]).toBe("0");
    expect(fixed.fixedSheet.rows[1][qtyIdx]).toBe(" ");
    expect(fixed.fixedSheet.rows[2][qtyIdx]).toBe("12");
    expect(fixed.afterReport.summary.readyForShopify).toBe(true);
    expect(fixed.afterReport.summary.passedCategories).toBe(18);
  });

  it("checks HEADER_ISSUE for trailing whitespace, legacy Compare-at header, unknown header, and missing required Handle/Title", () => {
    // Part A: Trailing/leading whitespace + legacy Compare-at header + unknown custom header
    const csvWithBadHeaders = [
      "Handle ,Title,Variant Price ,Variant Compare-at Price,Vender,Mystery Col,Variant Inventory Tracker,Variant Inventory Qty,Variant Inventory Policy",
      "camp-mug,Camp Mug,24.00,29.00,Northwind,custom,shopify,10,deny",
    ].join("\r\n");

    const sheetA = parseCsvString(csvWithBadHeaders, "header-issues.csv");
    const reportA = auditShopifyCsv(sheetA);
    const headerIssuesA = reportA.issues.filter((i) => i.code === "HEADER_ISSUE");

    // Expect: "Handle " whitespace, "Variant Price " whitespace, "Variant Compare-at Price" legacy rename, "Vender" unknown w/ suggestion, "Mystery Col" unknown
    expect(headerIssuesA.some((i) => i.currentValue === "Handle " && i.autoFixable)).toBe(true);
    expect(headerIssuesA.some((i) => i.currentValue === "Variant Price " && i.autoFixable)).toBe(
      true
    );
    expect(
      headerIssuesA.some(
        (i) =>
          i.currentValue === "Variant Compare-at Price" &&
          i.autoFixable &&
          i.suggestedValue === "Variant Compare At Price"
      )
    ).toBe(true);
    expect(
      headerIssuesA.some(
        (i) =>
          i.currentValue === "Vender" && !i.autoFixable && i.suggestedValue === "Vendor"
      )
    ).toBe(true);
    expect(
      headerIssuesA.some(
        (i) => i.currentValue === "Mystery Col" && !i.autoFixable && i.suggestedValue === undefined
      )
    ).toBe(true);

    const fixedA = applyValidatorFixes(sheetA);
    expect(fixedA.fixedSheet.headers[0]).toBe("Handle");
    expect(fixedA.fixedSheet.headers[2]).toBe("Variant Price");
    expect(fixedA.fixedSheet.headers[3]).toBe("Variant Compare At Price");
    // Only the 2 unrecognized non-auto-fixable headers remain as warnings
    const remainingHeaderIssues = fixedA.afterReport.issues.filter(
      (i) => i.code === "HEADER_ISSUE"
    );
    expect(remainingHeaderIssues).toHaveLength(2);
    expect(remainingHeaderIssues.every((i) => i.severity === "warning" && !i.autoFixable)).toBe(
      true
    );

    // Part B: Missing required Handle and Title headers
    const missingReqCsv = ["Variant SKU,Variant Price", "SKU-1,19.99"].join("\r\n");
    const reportB = auditShopifyCsv(parseCsvString(missingReqCsv, "missing-required.csv"));
    const headerIssuesB = reportB.issues.filter((i) => i.code === "HEADER_ISSUE");

    expect(
      headerIssuesB.some(
        (i) => i.columnName === "Handle" && i.severity === "error" && !i.autoFixable
      )
    ).toBe(true);
    expect(
      headerIssuesB.some(
        (i) => i.columnName === "Title" && i.severity === "error" && !i.autoFixable
      )
    ).toBe(true);
    expect(reportB.summary.readyForShopify).toBe(false);
  });

  it("checks and auto-fixes MALFORMED_IMAGE_URL for bare-domain/protocol-relative URLs while flagging unfixable URLs as manual errors", () => {
    const csv = [
      "Handle,Title,Option1 Name,Option1 Value,Variant SKU,Variant Inventory Tracker,Variant Inventory Qty,Variant Inventory Policy,Variant Price,Image Src,Variant Image",
      "daypack,Daypack,Color,Blue,DP-BLU,shopify,10,deny,89.00,cdn.example.com/a.jpg,//cdn.example.com/variant-blue.jpg",
      "daypack,,,Red,DP-RED,shopify,8,deny,89.00,not a url,https://cdn.example.com/valid-red.jpg",
    ].join("\r\n");

    const sheet = parseCsvString(csv, "malformed-images.csv");
    const before = auditShopifyCsv(sheet);
    const imgIssues = before.issues.filter((i) => i.code === "MALFORMED_IMAGE_URL");

    expect(imgIssues).toHaveLength(3);

    const bareDomainIssue = imgIssues.find((i) => i.currentValue === "cdn.example.com/a.jpg");
    expect(bareDomainIssue).toBeDefined();
    expect(bareDomainIssue?.autoFixable).toBe(true);
    expect(bareDomainIssue?.suggestedValue).toBe("https://cdn.example.com/a.jpg");

    const protoRelIssue = imgIssues.find(
      (i) => i.currentValue === "//cdn.example.com/variant-blue.jpg"
    );
    expect(protoRelIssue).toBeDefined();
    expect(protoRelIssue?.autoFixable).toBe(true);
    expect(protoRelIssue?.suggestedValue).toBe("https://cdn.example.com/variant-blue.jpg");

    const unfixableIssue = imgIssues.find((i) => i.currentValue === "not a url");
    expect(unfixableIssue).toBeDefined();
    expect(unfixableIssue?.autoFixable).toBe(false);
    expect(unfixableIssue?.severity).toBe("error");
    expect(unfixableIssue?.suggestedValue).toBeUndefined();

    // Auto-fix converts the two fixable URLs while keeping "not a url" as a manual error
    const fixed = applyValidatorFixes(sheet);
    const imgSrcIdx = findHeaderIndex(fixed.fixedSheet.headers, "Image Src");
    const varImgIdx = findHeaderIndex(fixed.fixedSheet.headers, "Variant Image");

    expect(fixed.fixedSheet.rows[0][imgSrcIdx]).toBe("https://cdn.example.com/a.jpg");
    expect(fixed.fixedSheet.rows[0][varImgIdx]).toBe("https://cdn.example.com/variant-blue.jpg");
    expect(fixed.fixedSheet.rows[1][imgSrcIdx]).toBe("not a url");
    expect(fixed.afterReport.summary.readyForShopify).toBe(false);

    const remainingImgIssues = fixed.afterReport.issues.filter(
      (i) => i.code === "MALFORMED_IMAGE_URL"
    );
    expect(remainingImgIssues).toHaveLength(1);
    expect(remainingImgIssues[0].currentValue).toBe("not a url");

    // Inline manual edit fixes the unfixable URL -> 9/9 readyForShopify
    const fullyClean = applyValidatorFixes(fixed.fixedSheet, {
      cellEdits: [
        {
          rowIndex: remainingImgIssues[0].rowIndex!,
          colIndex: remainingImgIssues[0].colIndex!,
          value: "https://cdn.example.com/fixed-red.jpg",
        },
      ],
    });
    expect(fullyClean.afterReport.summary.readyForShopify).toBe(true);
    expect(fullyClean.afterReport.summary.passedCategories).toBe(18);
  });

  it("supports selective auto-fix categories and custom defaultInventoryPolicy ('continue')", () => {
    const brokenSheet = getSampleMode3Sheet();

    const policyOnly = applyValidatorFixes(brokenSheet, {
      categories: ["INVALID_INVENTORY_POLICY"],
      defaultInventoryPolicy: "continue",
    });

    const policyIdx = findExactHeaderIndex(
      policyOnly.fixedSheet.headers,
      "Variant Inventory Policy"
    );
    const priceIdx = findExactHeaderIndex(policyOnly.fixedSheet.headers, "Variant Price");

    // Policy fixed to "continue" instead of "deny"
    expect(policyOnly.fixedSheet.rows[2][policyIdx]).toBe("continue");
    expect(
      policyOnly.afterReport.issues.filter((i) => i.code === "INVALID_INVENTORY_POLICY")
    ).toHaveLength(0);

    // Unselected categories remain untouched (e.g., EU decimal comma "39,95" and non-contiguous handles)
    expect(policyOnly.fixedSheet.rows[5][priceIdx]).toBe("39,95");
    expect(
      policyOnly.afterReport.issues.filter((i) => i.code === "EUROPEAN_DECIMAL_COMMA")
    ).toHaveLength(1);
    expect(
      policyOnly.afterReport.issues.filter((i) => i.code === "NON_CONTIGUOUS_HANDLES")
    ).toHaveLength(1);
  });
});

describe("Messy Real-World CSV QA Regression Suite (Modes 1, 2 & 3)", () => {
  const MESSY_STORE_CSV = [
    "Handle,Title,Body (HTML),Vendor,Product Category,Type,Tags,Published,Option1 Name,Option1 Value,Option2 Name,Option2 Value,Option3 Name,Option3 Value,Variant SKU,Variant Grams,Variant Inventory Tracker,Variant Inventory Qty,Variant Inventory Policy,Variant Fulfillment Service,Variant Price,Variant Compare At Price,Variant Requires Shipping,Variant Taxable,Variant Barcode,Image Src,Image Position,Image Alt Text,Variant Image,Cost per item,Status",
    'alpine-parka,Alpine Parka,"<p>Waterproof ""Pro"" shell.\nBuilt for winter storms.</p>",Northwind,Apparel > Outerwear,Jackets,"winter, parka",TRUE,Color,Black,Size,M,,,SKU-001,500,shopify,12,DENY,manual,$199.00,$249.00,TRUE,TRUE,8012345678901,https://cdn.example.com/parka-blk.jpg,1,Black Parka,https://cdn.example.com/parka-blk-m.jpg,85.00,Active',
    "alpine-parka,,,,,,,,,Black,,L,,,SKU-002,520,shopify,-3,deny,manual,199.00,249.00,TRUE,TRUE,8.01235E+12,,,,https://cdn.example.com/parka-blk-l.jpg,85.00,",
    'merino-beanie,Merino Knit Beanie,"<p>100% Merino wool.</p>",Northwind,Apparel > Hats,Accessories,"wool, hat",TRUE,Color,Navy,Size,OS,,,SKU-003,120,shopify,Out of Stock,backorder,manual,"29,95",39.95,TRUE,TRUE,8012345678903,https://cdn.example.com/beanie.jpg,1,Navy Beanie,,12.00,published',
    "alpine-parka,,,,,,,,,,,,,,,,,,,,,,,,,https://cdn.example.com/parka-detail.jpg,2,Hood detail,,,",
    "alpine-parka,,,,,,,,,Olive,,M,,,SKU-004,500,shopify,,deny,manual,199.00 USD,249.00,TRUE,TRUE,8012345678904,,,,,85.00,",
    'trail-gloves,Trail Thermal Gloves,"<p>Windproof fleece.</p>",Northwind,Apparel > Gloves,Accessories,"gloves",TRUE,Color,Charcoal,Size,S,,,SKU-005,150,shopify,8,deny,manual,45.00,55.00,TRUE,TRUE,8012345678905,https://cdn.example.com/gloves.jpg,1,Gloves,,19.00,bogus_status',
    "trail-gloves,,,,,,,,,Charcoal,,M,,,SKU-006,160,shopify,20,deny,manual,45.00,55.00,TRUE,TRUE,8012345678906,,,,,19.00,",
  ].join("\r\n");

  const MESSY_SUPPLIER_CSV = [
    "SKU,Product Name,New Price,Compare At Price,Cost,Stock Qty",
    "SKU-001,Alpine Parka Black M,$219.00,$269.00,92.00,15",
    "SKU-001,Alpine Parka Black M (Duplicate),$229.00,$269.00,95.00,18",
    'SKU-002,Alpine Parka Black L,"215,50",269.00,92.00,-5',
    "SKU-003,Merino Knit Beanie,,42.00,14.00,Out of Stock",
    "SKU-004,Alpine Parka Olive M,-15.00,269.00,92.00,N/A",
    "SKU-005,Trail Thermal Gloves S,52.00 USD,65.00,22.00,",
    "SKU-006,Trail Thermal Gloves M,39.95,55.00,19.00,0",
    "SKU-999,Brand New Storm Mittens,$64.00,$79.00,28.00,40",
    "SKU-999,Brand New Storm Mittens Dup,$64.00,$79.00,28.00,40",
  ].join("\r\n");

  it("Mode 1: prioritizes New Price / Price over Cost, uses Cost in markup mode, guards negative/blank/text cells, tracks duplicate SKUs, and preserves multi-line HTML", () => {
    const store = parseCsvString(MESSY_STORE_CSV, "messy-store.csv");
    const supplier = parseCsvString(MESSY_SUPPLIER_CSV, "messy-supplier.csv");

    // Confirmed Bug 1: New Price must beat Cost!
    const mapping = autoDetectPatcherMapping(store, supplier);
    expect(mapping.supplierPriceCol).toBe("New Price");
    expect(mapping.supplierCompareAtCol).toBe("Compare At Price");
    expect(mapping.supplierQtyCol).toBe("Stock Qty");
    expect(mapping.supplierCostCol).toBe("Cost");

    const diff = runPatchDiff(store, supplier, mapping, DEFAULT_PRICING_RULES);

    // Duplicate SKUs detected & newSkus deduplicated
    expect(diff.summary.duplicateSupplierSkus).toEqual(["SKU-001", "SKU-999"]);
    expect(diff.newSkus).toHaveLength(1);
    expect(diff.newSkus[0].sku).toBe("SKU-999");

    // SKU-001: $219.00 parsed cleanly, first occurrence wins (not $229.00)
    const sku1 = diff.rows.find((r) => r.sku === "SKU-001");
    expect(sku1?.newPrice).toBe("219.00");
    expect(sku1?.newQty).toBe("15");

    // SKU-002: "215,50" -> 215.50, negative stock -5 clamped to 0
    const sku2 = diff.rows.find((r) => r.sku === "SKU-002");
    expect(sku2?.newPrice).toBe("215.50");
    expect(sku2?.newQty).toBe("0");

    // SKU-003: blank supplier price MUST NOT wipe existing price; text stock "Out of Stock" MUST NOT wipe qty
    const sku3 = diff.rows.find((r) => r.sku === "SKU-003");
    expect(sku3?.newPrice).toBe("29,95");
    expect(sku3?.priceChanged).toBe(false);
    expect(sku3?.newQty).toBe("Out of Stock");
    expect(sku3?.stockChanged).toBe(false);

    // SKU-004: negative price -15.00 MUST NOT overwrite store price to 0.00!
    const sku4 = diff.rows.find((r) => r.sku === "SKU-004");
    expect(sku4?.newPrice).toBe("199.00 USD");
    expect(sku4?.priceChanged).toBe(false);
    expect(sku4?.cleanedNotes.some((n) => n.includes("negative"))).toBe(true);

    // SKU-005: trailing "52.00 USD" parsed cleanly; blank stock keeps existing "8"
    const sku5 = diff.rows.find((r) => r.sku === "SKU-005");
    expect(sku5?.newPrice).toBe("52.00");
    expect(sku5?.newQty).toBe("8");
    expect(sku5?.stockChanged).toBe(false);

    // Markup mode uses mapped Cost column (92.00 * 2.2 = 202.40) automatically without manually remapping Price
    const markupDiff = runPatchDiff(store, supplier, mapping, {
      ...DEFAULT_PRICING_RULES,
      mode: "markup",
      markupType: "multiplier",
      multiplier: 2.2,
    });
    expect(markupDiff.rows.find((r) => r.sku === "SKU-001")?.newPrice).toBe("202.40");

    // Multi-line HTML survives RFC 4180 export & round-trip byte-for-byte identical (even with stripImageColumns: true)
    const exported = exportSafePatchCsv(store, diff, { stripImageColumns: true });
    const reparsed = parseCsvString(exported, "skupatch-patched.csv");
    expect(reparsed.rows).toHaveLength(6); // 7 rows - 1 image-only row
    expect(reparsed.headers).not.toContain("Variant Image");
    expect(reparsed.headers).not.toContain("Image Src");
    const bodyIdx = findExactHeaderIndex(reparsed.headers, "Body (HTML)");
    expect(reparsed.rows[0][bodyIdx]).toBe('<p>Waterproof "Pro" shell.\nBuilt for winter storms.</p>');
  });

  it("Mode 2: auto-maps Compare At & Stock Qty from Mode 1 new-SKUs handoff and sanitizes messy negative/text cells", () => {
    const { storeSheet, supplierSheet } = getSampleMode1Sheets();
    const m1Mapping = autoDetectPatcherMapping(storeSheet, supplierSheet);
    const m1Diff = runPatchDiff(storeSheet, supplierSheet, m1Mapping, DEFAULT_PRICING_RULES);
    const newSkusCsv = exportNewSupplierSkusCsv(supplierSheet, m1Diff);
    const newSkusSheet = parseCsvString(newSkusCsv, "skupatch-new-skus.csv");

    const m2Mapping = autoDetectBuilderMapping(newSkusSheet);
    expect(m2Mapping.columns["Variant Compare At Price"]).toBe("Compare At");
    expect(m2Mapping.columns["Variant Inventory Qty"]).toBe("Stock Qty");
    const built = buildShopifyCatalog(newSkusSheet, m2Mapping);
    expect(built.rowMeta.map((r) => r.qty)).toEqual(["20", "35"]);

    // Messy supplier sheet sanitization
    const messySupplier = parseCsvString(MESSY_SUPPLIER_CSV, "messy-supplier.csv");
    const messyMap = autoDetectBuilderMapping(messySupplier);
    expect(messyMap.columns["Variant Price"]).toBe("New Price");
    expect(messyMap.columns["Variant Inventory Qty"]).toBe("Stock Qty");
    const messyBuilt = buildShopifyCatalog(messySupplier, messyMap);
    // Negative price (-15.00 on SKU-004) sanitized to "", text stock ("Out of Stock" / "N/A") sanitized to "0", "52.00 USD" -> "52.00"
    expect(messyBuilt.rowMeta.find((r) => r.sku === "SKU-004")?.price).toBe("");
    expect(messyBuilt.rowMeta.find((r) => r.sku === "SKU-003")?.qty).toBe("0");
    expect(messyBuilt.rowMeta.find((r) => r.sku === "SKU-005")?.price).toBe("52.00");
  });

  it("Mode 3: catches currency symbols, uppercase policy, negative/text qty, and invalid Status values and exports clean 13-col Inventory CSV", () => {
    const messyStore = parseCsvString(MESSY_STORE_CSV, "messy-store.csv");
    const report = auditShopifyCsv(messyStore);

    const codes = new Set(report.issues.map((i) => i.code));
    expect(codes.has("NON_CONTIGUOUS_HANDLES")).toBe(true);
    expect(codes.has("SCIENTIFIC_NOTATION_BARCODE")).toBe(true);
    expect(codes.has("EUROPEAN_DECIMAL_COMMA")).toBe(true); // $199.00, $249.00, 29,95, 199.00 USD
    expect(codes.has("INVALID_INVENTORY_POLICY")).toBe(true); // DENY + backorder
    expect(codes.has("BLANK_INVENTORY_QTY")).toBe(true); // -3, Out of Stock, blank
    expect(codes.has("INVALID_STATUS")).toBe(true); // Active, published, bogus_status

    // Auto-fix all fixable issues
    const fixed = applyValidatorFixes(messyStore);
    const priceIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Variant Price");
    const policyIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Variant Inventory Policy");
    const statusIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Status");
    const qtyIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Variant Inventory Qty");
    const skuIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Variant SKU");

    const findRow = (sku: string) => fixed.fixedSheet.rows.find((r) => r[skuIdx] === sku)!;
    expect(findRow("SKU-001")[priceIdx]).toBe("199.00");
    expect(findRow("SKU-001")[policyIdx]).toBe("deny");
    expect(findRow("SKU-001")[statusIdx]).toBe("active");
    expect(findRow("SKU-002")[qtyIdx]).toBe("0"); // -3 clamped to 0
    expect(findRow("SKU-003")[priceIdx]).toBe("29.95");
    expect(findRow("SKU-003")[policyIdx]).toBe("deny");
    expect(findRow("SKU-003")[statusIdx]).toBe("active"); // published -> active
    expect(findRow("SKU-004")[priceIdx]).toBe("199.00"); // 199.00 USD -> 199.00
    expect(findRow("SKU-004")[qtyIdx]).toBe("0"); // blank -> 0

    // Remaining manual errors: scientific barcode (SKU-002), text qty "Out of Stock" (SKU-003), bogus_status (SKU-005)
    expect(fixed.afterReport.summary.manualCount).toBe(3);

    // Export Inventory CSV from validated sheet (only valid integer qty rows included, raw SKUs preserved)
    const inv = exportInventoryCsvFromValidatedSheet(fixed.fixedSheet, "East 3PL");
    expect(inv.rowCount).toBe(5); // 6 variants minus SKU-003 whose qty is still "Out of Stock"
    const invParsed = parseCsvString(inv.csv);
    expect(invParsed.headers).toEqual([...SHOPIFY_INVENTORY_CSV_HEADERS]);
    expect(invParsed.headers).toHaveLength(19);
    expect(invParsed.rows.every((r) => r[11] === "East 3PL")).toBe(true);
    expect(invParsed.rows.every((r) => r.slice(12, 18).every((c) => c === ""))).toBe(true);
    expect(invParsed.rows.find((r) => r[8] === "SKU-005")?.[18]).toBe("8");
    expect(invParsed.rows.find((r) => r[8] === "SKU-006")?.[18]).toBe("20");
  });
});

// ============================================================================
// 6 Edge-Case Bugfixes (Mode 1, Mode 2, Mode 3)
// ============================================================================

describe("6 Targeted Edge-Case Bugfixes", () => {
  it("Mode 1: flags non-blocking inverted Compare-at < Price warning without blocking safe export", () => {
    const storeCsv = [
      "Handle,Title,Option1 Name,Option1 Value,Variant SKU,Variant Price,Variant Compare At Price,Variant Inventory Qty",
      "alpha-jacket,Alpha Jacket,Size,M,ALP-M,100.00,120.00,10",
      "alpha-jacket,,,L,ALP-L,100.00,140.00,8",
      "beta-hat,Beta Hat,Title,Default Title,BET-1,30.00,40.00,5",
    ].join("\n");

    const supplierCsv = [
      "SKU,New Price,Compare At,Qty",
      "ALP-M,135.00,,12", // Price rises above existing Compare-at 120.00 -> inverted!
      "ALP-L,110.00,99.00,9", // Supplier Compare-at 99.00 < Price 110.00 -> inverted!
      "BET-1,35.00,45.00,6", // Normal sale price (45 > 35) -> OK
    ].join("\n");

    const store = parseCsvString(storeCsv, "store.csv");
    const supplier = parseCsvString(supplierCsv, "supplier.csv");
    const mapping = autoDetectPatcherMapping(store, supplier);
    const diff = runPatchDiff(store, supplier, mapping, DEFAULT_PRICING_RULES);

    expect(diff.summary.invertedCompareAtCount).toBe(2);
    expect(diff.rows.find((r) => r.sku === "ALP-M")?.hasInvertedCompareAt).toBe(true);
    expect(diff.rows.find((r) => r.sku === "ALP-L")?.hasInvertedCompareAt).toBe(true);
    expect(diff.rows.find((r) => r.sku === "BET-1")?.hasInvertedCompareAt).toBe(false);

    // Export remains non-blocking and structurally safe
    const patched = buildSafePatchedSheet(store, diff, { stripImageColumns: true });
    const safety = verifySafetyInvariants(store, patched, { stripImageColumns: true });
    expect(safety.safe).toBe(true);
  });

  it("Mode 1: appends Cost per item column to exported CSV when File A lacks a cost column and supplier cost is mapped", () => {
    const storeWithoutCostCsv = [
      "Handle,Title,Option1 Name,Option1 Value,Variant SKU,Variant Price,Variant Inventory Qty,Image Src",
      "alpha-jacket,Alpha Jacket,Size,M,ALP-M,100.00,10,https://cdn.example.com/a.jpg",
      "alpha-jacket,,,L,ALP-L,100.00,8,",
      "alpha-jacket,,,,,,,https://cdn.example.com/a-extra.jpg",
    ].join("\n");

    const supplierCsv = [
      "SKU,New Price,Wholesale Cost,Stock Qty",
      "ALP-M,115.00,52.50,15",
      "ALP-L,115.00,52.50,11",
    ].join("\n");

    const store = parseCsvString(storeWithoutCostCsv, "store-no-cost.csv");
    const supplier = parseCsvString(supplierCsv, "supplier.csv");
    const mapping = autoDetectPatcherMapping(store, supplier);

    expect(mapping.supplierCostCol).toBe("Wholesale Cost");
    const diff = runPatchDiff(store, supplier, mapping, DEFAULT_PRICING_RULES);
    expect(diff.targetColumns.costCol).toBe("");
    expect(diff.targetColumns.willAppendCostCol).toBe(true);

    // Full export (with image rows preserved): appends Cost per item column cleanly
    const patchedFull = buildSafePatchedSheet(store, diff, { stripImageColumns: false });
    const fullCostIdx = findExactHeaderIndex(patchedFull.headers, "Cost per item");
    expect(fullCostIdx).toBe(store.headers.length);
    expect(patchedFull.rows[0][fullCostIdx]).toBe("52.50");
    expect(patchedFull.rows[1][fullCostIdx]).toBe("52.50");
    expect(patchedFull.rows[2][fullCostIdx]).toBe(""); // image-only row remains blank
    expect(verifySafetyInvariants(store, patchedFull, { stripImageColumns: false }).safe).toBe(true);

    // Stripped image export: strips Image Src + drops image-only row, keeps appended Cost per item
    const patchedStripped = buildSafePatchedSheet(store, diff, { stripImageColumns: true });
    const strippedCostIdx = findExactHeaderIndex(patchedStripped.headers, "Cost per item");
    expect(strippedCostIdx).toBeGreaterThan(-1);
    expect(patchedStripped.headers).not.toContain("Image Src");
    expect(patchedStripped.rows).toHaveLength(2);
    expect(patchedStripped.rows[0][strippedCostIdx]).toBe("52.50");
    expect(patchedStripped.rows[1][strippedCostIdx]).toBe("52.50");
    expect(verifySafetyInvariants(store, patchedStripped, { stripImageColumns: true }).safe).toBe(true);

    // When Cost is NOT mapped, do NOT append Cost per item column
    const unmappedDiff = runPatchDiff(
      store,
      supplier,
      { ...mapping, supplierCostCol: "" },
      DEFAULT_PRICING_RULES
    );
    expect(unmappedDiff.targetColumns.willAppendCostCol).toBe(false);
    const unmappedPatched = buildSafePatchedSheet(store, unmappedDiff, { stripImageColumns: true });
    expect(unmappedPatched.headers).not.toContain("Cost per item");
  });

  it("Mode 2: compacts blank Option slots left-to-right per product before duplicate detection and CSV export", () => {
    const gappedOptionsCsv = [
      "Style Code,Title,Color,Size,Material,SKU,Price,Stock",
      "ST-100,Merino Beanie,,S,Merino,MB-S,35.00,10",
      "ST-100,Merino Beanie,,M,Merino,MB-M,35.00,12",
      "ST-100,Merino Beanie,,M,Merino,MB-M-DUP,35.00,4", // Duplicate after compaction!
      "ST-200,Canvas Tote,,,Heavy Canvas,CT-1,45.00,8",
      "ST-200,Canvas Tote,,,Waxed Canvas,CT-2,55.00,6",
    ].join("\n");

    const sheet = parseCsvString(gappedOptionsCsv, "gapped-options.csv");
    const mapping = autoDetectBuilderMapping(sheet);
    const result = buildShopifyCatalog(sheet, mapping);

    const opt1NameIdx = findExactHeaderIndex(result.headers, "Option1 Name");
    const opt1ValIdx = findExactHeaderIndex(result.headers, "Option1 Value");
    const opt2NameIdx = findExactHeaderIndex(result.headers, "Option2 Name");
    const opt2ValIdx = findExactHeaderIndex(result.headers, "Option2 Value");
    const opt3NameIdx = findExactHeaderIndex(result.headers, "Option3 Name");
    const opt3ValIdx = findExactHeaderIndex(result.headers, "Option3 Value");

    // Product 1 (Color blank, Size + Material populated): Size -> Option1, Material -> Option2, Option3 blank
    expect(result.rows[0][opt1NameIdx]).toBe("Size");
    expect(result.rows[0][opt1ValIdx]).toBe("S");
    expect(result.rows[0][opt2NameIdx]).toBe("Material");
    expect(result.rows[0][opt2ValIdx]).toBe("Merino");
    expect(result.rows[0][opt3NameIdx]).toBe("");
    expect(result.rows[0][opt3ValIdx]).toBe("");

    // Duplicate detected cleanly on compacted (M / Merino)
    expect(result.duplicateIssues).toHaveLength(1);
    expect(result.duplicateIssues[0].optionCombo).toBe("M / Merino");

    // Product 2 (Color + Size blank, Material populated): Material -> Option1, Option2 & Option3 blank
    expect(result.rows[3][opt1NameIdx]).toBe("Material");
    expect(result.rows[3][opt1ValIdx]).toBe("Heavy Canvas");
    expect(result.rows[3][opt2NameIdx]).toBe("");
    expect(result.rows[3][opt2ValIdx]).toBe("");
    expect(result.rows[4][opt1ValIdx]).toBe("Waxed Canvas");

    // Resolving the duplicate via override produces a 12/12 Shopify-clean CSV
    const resolved = buildShopifyCatalog(sheet, mapping, {
      2: { option1Value: "L" },
    });
    expect(resolved.duplicateIssues).toHaveLength(0);
    const parsedCsv = parseCsvString(resolved.csv, "resolved.csv");
    expect(auditShopifyCsv(parsedCsv).summary.readyForShopify).toBe(true);
  });

  it("Mode 3: flags and 1-click auto-fixes dirty Handles (preserving grouping), invalid Fulfillment Service & Booleans, and whitespace-padded Image URLs", () => {
    const edgeCaseCsv = [
      "Handle,Title,Published,Option1 Name,Option1 Value,Variant SKU,Variant Inventory Tracker,Variant Inventory Qty,Variant Inventory Policy,Variant Fulfillment Service,Variant Price,Variant Requires Shipping,Variant Taxable,Image Src,Status",
      '"Café Shirt™ — 2026!",Café Shirt,yes,Size,S,CAFE-S,shopify,10,deny,Manual,49.00,1,yes,"  https://cdn.example.com/cafe-s.jpg  ",active',
      '"Café Shirt™ — 2026!",,no,,M,CAFE-M,shopify,8,deny,in-house,49.00,0,no,https://cdn.example.com/cafe-m.jpg,active',
      "Clean Product,Clean Product,TRUE,Title,Default Title,CLN-1,shopify,5,deny,gift_card,25.00,TRUE,FALSE,https://cdn.example.com/clean.jpg,active",
      "Cafe Shirt!,Cafe Shirt Alt,maybe,Title,Default Title,CAFE-ALT,shopify,3,deny,ShipBob 3PL,55.00,TRUE,TRUE,https://cdn.example.com/alt.jpg,active",
    ].join("\n");

    const sheet = parseCsvString(edgeCaseCsv, "edge-cases.csv");
    const report = auditShopifyCsv(sheet);

    // 1. Dirty Handles flagged as auto-fixable
    const dirtyHandleIssues = report.issues.filter((i) => i.code === "DIRTY_HANDLE");
    expect(dirtyHandleIssues).toHaveLength(3);
    expect(dirtyHandleIssues.every((i) => i.autoFixable)).toBe(true);
    const cafeIssue = dirtyHandleIssues.find((i) => i.currentValue === "Café Shirt™ — 2026!");
    expect(cafeIssue?.suggestedValue).toBe("cafe-shirt-2026");
    expect(cafeIssue?.rowNumbers).toEqual([2, 3]); // Both rows grouped under the same dirty handle

    // 2. Fulfillment Service & Booleans flagged properly
    const fulfillmentBoolIssues = report.issues.filter(
      (i) => i.code === "INVALID_FULFILLMENT_OR_BOOLEAN"
    );
    // Row 2: Manual, yes (Published), 1 (Shipping), yes (Taxable) = 4
    // Row 3: in-house (arbitrary slug flagged!), no (Published), 0 (Shipping), no (Taxable) = 4
    // Row 4: gift_card (allowed built-in!) + TRUE/TRUE/FALSE = 0 issues!
    // Row 5: ShipBob 3PL (auto-fixable) + maybe (manual Published) = 2
    expect(fulfillmentBoolIssues).toHaveLength(10);
    expect(
      fulfillmentBoolIssues.filter((i) => i.autoFixable).length
    ).toBe(9);
    expect(
      fulfillmentBoolIssues.filter((i) => !i.autoFixable).map((i) => i.currentValue)
    ).toEqual(["maybe"]);
    const inHouseIssue = fulfillmentBoolIssues.find((i) => i.currentValue === "in-house");
    expect(inHouseIssue?.autoFixable).toBe(true);
    expect(inHouseIssue?.suggestedValue).toBe("manual");
    expect(inHouseIssue?.description).toContain("Fulfillment service is not defined for your shop");

    // 3. Whitespace-only Malformed Image URL is 1-click Auto-Fixable (NOT Manual)
    const imageIssues = report.issues.filter((i) => i.code === "MALFORMED_IMAGE_URL");
    expect(imageIssues).toHaveLength(1);
    expect(imageIssues[0].autoFixable).toBe(true);
    expect(imageIssues[0].suggestedValue).toBe("https://cdn.example.com/cafe-s.jpg");

    // Run 1-click Auto-Fix All
    const fixed = applyValidatorFixes(sheet);
    const handleIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Handle");
    const pubIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Published");
    const fulfillIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Variant Fulfillment Service");
    const shipIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Variant Requires Shipping");
    const taxIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Variant Taxable");
    const imgIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Image Src");

    // Both Café Shirt rows share the exact same clean slug
    expect(fixed.fixedSheet.rows[0][handleIdx]).toBe("cafe-shirt-2026");
    expect(fixed.fixedSheet.rows[1][handleIdx]).toBe("cafe-shirt-2026");
    expect(fixed.fixedSheet.rows[2][handleIdx]).toBe("clean-product");
    expect(fixed.fixedSheet.rows[3][handleIdx]).toBe("cafe-shirt");

    // Booleans & Fulfillment Services normalized, while built-in "gift_card" is preserved
    expect(fixed.fixedSheet.rows[0][pubIdx]).toBe("TRUE");
    expect(fixed.fixedSheet.rows[0][shipIdx]).toBe("TRUE");
    expect(fixed.fixedSheet.rows[0][taxIdx]).toBe("TRUE");
    expect(fixed.fixedSheet.rows[0][fulfillIdx]).toBe("manual");
    expect(fixed.fixedSheet.rows[0][imgIdx]).toBe("https://cdn.example.com/cafe-s.jpg");

    expect(fixed.fixedSheet.rows[1][pubIdx]).toBe("FALSE");
    expect(fixed.fixedSheet.rows[1][shipIdx]).toBe("FALSE");
    expect(fixed.fixedSheet.rows[1][taxIdx]).toBe("FALSE");
    expect(fixed.fixedSheet.rows[1][fulfillIdx]).toBe("manual"); // in-house -> manual

    expect(fixed.fixedSheet.rows[2][fulfillIdx]).toBe("gift_card");
    expect(fixed.fixedSheet.rows[3][fulfillIdx]).toBe("manual");

    // Only the unrecognized "maybe" Published value remains as manual
    expect(fixed.afterReport.summary.manualCount).toBe(1);

    // Inline manual edit (including blank clear) brings sheet to 12/12 readyForShopify
    const manualCleared = applyValidatorFixes(fixed.fixedSheet, {
      categories: [],
      cellEdits: [{ rowIndex: 3, colIndex: pubIdx, value: "" }],
    });
    expect(manualCleared.afterReport.summary.readyForShopify).toBe(true);
    expect(manualCleared.afterReport.summary.passedCategories).toBe(18);
    expect(manualCleared.fixedSheet.rows[3][pubIdx]).toBe("");
  });
});

// ============================================================================
// Shopify Dev Store Import Fixes (5 Mode 3 Checks + 3 Mode 2 Fixes)
// ============================================================================

describe("Shopify Dev Store Import Fixes", () => {
  it("Mode 3: catches Missing Option Values, Blank Handles, Negative Prices/Weights, Orphan & Duplicate Image Positions, and Non-Direct Image URLs", () => {
    const devStoreCsv = [
      "Handle,Title,Option1 Name,Option1 Value,Option2 Name,Option2 Value,Variant SKU,Variant Grams,Variant Inventory Tracker,Variant Inventory Qty,Variant Inventory Policy,Variant Fulfillment Service,Variant Price,Variant Compare At Price,Cost per item,Image Src,Image Position,Status",
      "alpine-vest,Alpine Vest,Color,Navy,Size,S,AV-NVY-S,320,shopify,10,deny,manual,120.00,150.00,55.00,https://cdn.example.com/av-1.jpg,1,active",
      "alpine-vest,,,Navy,,,AV-NVY-MISSING-SIZE,-150,shopify,6,deny,manual,-29.99,-39.99,-12.50,https://cdn.example.com/av-2.jpg,1,active", // Missing Option2 Value, negative Grams/Price/CompareAt/Cost, dup Image Pos 1
      "alpine-vest,,,,,,,,,,,,,,,https://cdn.example.com/av-3.jpg,2,active", // Pure image-only row: MUST NOT trigger Missing Option Value!
      "alpine-vest,,,,,,,,,,,,,,,,3,active", // Orphan Image Position 3 without Image Src
      ",Trail Cap — 2026!,Title,Default Title,,,TC-1,90,shopify,12,deny,manual,28.00,,,https://drive.google.com/file/d/1AbCdEfGh/view?usp=sharing,1,active", // Blank Handle (with Title -> auto-fix), Google Drive viewer link
      ",,,Default Title,,,NO-HANDLE-2,90,shopify,4,deny,manual,28.00,,,https://www.dropbox.com/s/abc123/cap.jpg?dl=0,1,active", // Blank Handle without Title -> manual, Dropbox viewer link
    ].join("\n");

    const sheet = parseCsvString(devStoreCsv, "dev-store-issues.csv");
    const report = auditShopifyCsv(sheet);

    expect(report.summary.totalCategories).toBe(18);

    // 1. Missing Option Value: flagged ONLY on row 3 (AV-NVY-MISSING-SIZE), NOT on pure image-only row 4
    const missingOpt = report.issues.filter((i) => i.code === "MISSING_OPTION_VALUE");
    expect(missingOpt).toHaveLength(1);
    expect(missingOpt[0].autoFixable).toBe(false);
    expect(missingOpt[0].columnName).toBe("Option2 Value");
    expect(missingOpt[0].rowNumbers).toEqual([3]);

    // 2. Blank Handles: row 6 (has Title -> autoFixable to "trail-cap-2026"), row 7 (no Title -> manual)
    const blankHandles = report.issues.filter((i) => i.code === "BLANK_HANDLE");
    expect(blankHandles).toHaveLength(2);
    expect(blankHandles[0].autoFixable).toBe(true);
    expect(blankHandles[0].suggestedValue).toBe("trail-cap-2026");
    expect(blankHandles[1].autoFixable).toBe(false);

    // 3. Negative numeric values: Grams (-150 auto-fixable -> 0), Price (-29.99 manual), CompareAt (-39.99 manual), Cost (-12.50 manual)
    const negNums = report.issues.filter((i) => i.code === "NEGATIVE_NUMERIC_VALUE");
    expect(negNums).toHaveLength(4);
    expect(negNums.filter((i) => i.autoFixable).map((i) => i.columnName)).toEqual([
      "Variant Grams",
    ]);
    expect(
      negNums.filter((i) => !i.autoFixable).map((i) => i.columnName).sort()
    ).toEqual(["Cost per item", "Variant Compare At Price", "Variant Price"]);

    // 4. Orphan & Duplicate Image Positions
    const imgPosIssues = report.issues.filter((i) => i.code === "IMAGE_POSITION_ISSUE");
    expect(imgPosIssues).toHaveLength(2);
    expect(imgPosIssues.every((i) => i.autoFixable)).toBe(true);
    expect(imgPosIssues.some((i) => i.title.includes("Orphan Image Position") && i.suggestedValue === "")).toBe(true);
    expect(imgPosIssues.some((i) => i.title.includes("Duplicate Image Position") && i.handle === "alpine-vest")).toBe(true);

    // 5. Non-direct Image URLs: Google Drive + Dropbox warned (severity: "warning")
    const nonDirect = report.issues.filter((i) => i.code === "NON_DIRECT_IMAGE_URL");
    expect(nonDirect).toHaveLength(2);
    expect(nonDirect.every((i) => i.severity === "warning" && !i.autoFixable)).toBe(true);

    // Auto-fix all fixable issues
    const fixed = applyValidatorFixes(sheet);
    const handleIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Handle");
    const gramsIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Variant Grams");
    const imgPosIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Image Position");

    // Blank handle with Title auto-slugified
    expect(fixed.fixedSheet.rows[4][handleIdx]).toBe("trail-cap-2026");
    // Negative grams clamped to 0
    expect(fixed.fixedSheet.rows[1][gramsIdx]).toBe("0");
    // Duplicate image positions on alpine-vest renumbered 1, 2, 3 and orphan pos cleared to ""
    expect(fixed.fixedSheet.rows[0][imgPosIdx]).toBe("1");
    expect(fixed.fixedSheet.rows[1][imgPosIdx]).toBe("2");
    expect(fixed.fixedSheet.rows[2][imgPosIdx]).toBe("3");
    expect(fixed.fixedSheet.rows[3][imgPosIdx]).toBe("");
    // Zero remaining IMAGE_POSITION_ISSUE
    expect(
      fixed.afterReport.issues.filter((i) => i.code === "IMAGE_POSITION_ISSUE")
    ).toHaveLength(0);
  });

  it("Mode 2: strips full <script>/<style> blocks from Body (HTML), auto-maps Category -> Type, and keeps Vendor blank unless configured", () => {
    const supplierCsv = [
      "Style Code,Title,Description,Category,Color,Size,SKU,Price,Stock",
      'ST-9,Backcountry Shell,"<style>.hero { color: red; }</style><p>Waterproof 3L shell.</p><script type=""text/javascript"">alert(""xss"");\nconsole.log(123);</script>",Outerwear,Olive,M,BCS-OLV-M,210.00,15',
      'ST-9,Backcountry Shell,"<script>window.evil=true</script>",Outerwear,Olive,L,BCS-OLV-L,210.00,10',
    ].join("\n");

    const sheet = parseCsvString(supplierCsv, "supplier-no-vendor.csv");
    const mapping = autoDetectBuilderMapping(sheet);

    // 1. Generic "Category" auto-maps to Shopify "Type" instead of "Product Category"
    expect(mapping.columns.Type).toBe("Category");
    expect(mapping.columns["Product Category"]).toBeUndefined();

    // 2. Vendor default is blank (never hardcoded to "SkuPatch")
    expect(mapping.defaults.vendor).toBe("");

    const built = buildShopifyCatalog(sheet, mapping);
    const bodyIdx = findExactHeaderIndex(built.headers, "Body (HTML)");
    const vendorIdx = findExactHeaderIndex(built.headers, "Vendor");
    const typeIdx = findExactHeaderIndex(built.headers, "Type");
    const prodCatIdx = findExactHeaderIndex(built.headers, "Product Category");

    // Full <script>...</script> and <style>...</style> blocks + inner code stripped cleanly
    expect(built.rows[0][bodyIdx]).toBe("<p>Waterproof 3L shell.</p>");
    expect(built.rows[0][bodyIdx]).not.toContain("alert");
    expect(built.rows[0][bodyIdx]).not.toContain(".hero");

    // Category landed in Type, Product Category stays blank, Vendor stays blank (not "SkuPatch")
    expect(built.rows[0][typeIdx]).toBe("Outerwear");
    expect(built.rows[0][prodCatIdx]).toBe("");
    expect(built.rows[0][vendorIdx]).toBe("");

    // Optional user-entered Default Vendor applies cleanly when specified
    const builtWithDefaultVendor = buildShopifyCatalog(sheet, {
      ...mapping,
      defaults: { ...mapping.defaults, vendor: "Acme Outdoor" },
    });
    expect(builtWithDefaultVendor.rows[0][vendorIdx]).toBe("Acme Outdoor");
    // Child variant row still keeps parent-only Vendor blank
    expect(builtWithDefaultVendor.rows[1][vendorIdx]).toBe("");

    // Built catalog passes all 17 Mode 3 pre-flight checks
    const parsedOut = parseCsvString(built.csv, "built.csv");
    const audit = auditShopifyCsv(parsedOut);
    expect(audit.summary.readyForShopify).toBe(true);
    expect(audit.summary.passedCategories).toBe(18);
  });

  it("Mode 3: catches orphan Image Alt Text (alone or with Image Position) when Image Src is blank and clears both in 1 click", () => {
    const orphanAltCsv = [
      "Handle,Title,Option1 Name,Option1 Value,Variant SKU,Variant Price,Image Src,Image Position,Image Alt Text,Status",
      "merino-hat,Merino Hat,Size,S,MH-S,35.00,https://cdn.example.com/hat.jpg,1,Merino Hat Main,active",
      "merino-hat,,,M,MH-M,35.00,,,Stray Alt Text Only,active",
      "merino-hat,,,L,MH-L,35.00,,2,Stray Pos And Alt,active",
    ].join("\n");

    const sheet = parseCsvString(orphanAltCsv, "orphan-alt.csv");
    const report = auditShopifyCsv(sheet);

    const issues = report.issues.filter((i) => i.code === "IMAGE_POSITION_ISSUE");
    expect(issues).toHaveLength(2);
    expect(issues.every((i) => i.severity === "error" && i.autoFixable)).toBe(true);
    expect(issues.every((i) => i.description.includes("Missing image source data"))).toBe(true);
    expect(issues[0].rowNumbers).toEqual([3]);
    expect(issues[1].rowNumbers).toEqual([4]);

    const fixed = applyValidatorFixes(sheet);
    const posIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Image Position");
    const altIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Image Alt Text");

    // Row 1 (has Image Src) untouched
    expect(fixed.fixedSheet.rows[0][posIdx]).toBe("1");
    expect(fixed.fixedSheet.rows[0][altIdx]).toBe("Merino Hat Main");

    // Row 2 (orphan alt only) and Row 3 (orphan pos + alt) both cleared
    expect(fixed.fixedSheet.rows[1][posIdx]).toBe("");
    expect(fixed.fixedSheet.rows[1][altIdx]).toBe("");
    expect(fixed.fixedSheet.rows[2][posIdx]).toBe("");
    expect(fixed.fixedSheet.rows[2][altIdx]).toBe("");

    expect(fixed.afterReport.summary.readyForShopify).toBe(true);
    expect(fixed.afterReport.summary.passedCategories).toBe(18);
  });

  it("Mode 3: flags and 1-click auto-strips <script> and <style> blocks (including inner text) from Body (HTML)", () => {
    const htmlCsv = [
      "Handle,Title,Body (HTML),Option1 Name,Option1 Value,Variant SKU,Variant Price,Status",
      'camp-mug,Camp Mug,"<style>.promo { display: none; }</style><p>Enamel camp mug.</p><script type=""text/javascript"">alert(""xss"");\nwindow.bad = 1;</script>",Title,Default Title,CM-1,24.00,active',
      'clean-mug,Clean Mug,"<p>Safe <strong>description</strong>.</p>",Title,Default Title,CM-2,24.00,active',
    ].join("\n");

    const sheet = parseCsvString(htmlCsv, "unsafe-html.csv");
    const report = auditShopifyCsv(sheet);

    const htmlIssues = report.issues.filter((i) => i.code === "UNSAFE_HTML_TAGS");
    expect(htmlIssues).toHaveLength(1);
    expect(htmlIssues[0].autoFixable).toBe(true);
    expect(htmlIssues[0].rowNumbers).toEqual([2]);
    expect(htmlIssues[0].suggestedValue).toBe("<p>Enamel camp mug.</p>");

    const fixed = applyValidatorFixes(sheet);
    const bodyIdx = findExactHeaderIndex(fixed.fixedSheet.headers, "Body (HTML)");
    expect(fixed.fixedSheet.rows[0][bodyIdx]).toBe("<p>Enamel camp mug.</p>");
    expect(fixed.fixedSheet.rows[0][bodyIdx]).not.toContain("alert");
    expect(fixed.fixedSheet.rows[0][bodyIdx]).not.toContain(".promo");
    expect(fixed.fixedSheet.rows[1][bodyIdx]).toBe("<p>Safe <strong>description</strong>.</p>");
    expect(fixed.afterReport.summary.readyForShopify).toBe(true);
    expect(fixed.afterReport.summary.passedCategories).toBe(18);
  });
});
