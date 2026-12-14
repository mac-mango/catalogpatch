import { ParsedSheet, parseCsvString } from "./shopifySchema";

/**
 * Mode 1 Store Catalog Sample: "Northwind Outdoor Gear"
 * 18 data rows = 15 variant rows across 5 multi-variant products + 3 dedicated image-only rows.
 */
export const SAMPLE_MODE1_STORE_CSV = [
  "Handle,Title,Body (HTML),Vendor,Product Category,Type,Tags,Published,Option1 Name,Option1 Value,Option2 Name,Option2 Value,Option3 Name,Option3 Value,Variant SKU,Variant Grams,Variant Inventory Tracker,Variant Inventory Qty,Variant Inventory Policy,Variant Fulfillment Service,Variant Price,Variant Compare At Price,Variant Requires Shipping,Variant Taxable,Variant Barcode,Image Src,Image Position,Image Alt Text,Cost per item,Status",
  'glacier-ridge-3l-shell,Glacier Ridge 3L Shell,"<p>Waterproof 3-layer alpine hardshell with seam-sealed storm hood and pit zips.</p>",Northwind Outdoor,Apparel & Accessories > Clothing > Outerwear > Coats & Jackets,Jackets,"shell, waterproof, alpine",TRUE,Color,Navy,Size,M,,,NW-GRS-NVY-M,460,shopify,18,deny,manual,249.00,289.00,TRUE,TRUE,8012345678901,https://cdn.northwindgear.example/images/glacier-ridge-navy.jpg,1,Glacier Ridge 3L Shell in Navy,112.00,active',
  "glacier-ridge-3l-shell,,,,,,,,,Navy,,L,,,NW-GRS-NVY-L,485,shopify,14,deny,manual,249.00,289.00,TRUE,TRUE,8012345678902,,,,112.00,",
  "glacier-ridge-3l-shell,,,,,,,,,Slate,,M,,,NW-GRS-SLT-M,460,shopify,9,deny,manual,249.00,289.00,TRUE,TRUE,8012345678903,,,,112.00,",
  "glacier-ridge-3l-shell,,,,,,,,,,,,,,,,,,,,,,,,,https://cdn.northwindgear.example/images/glacier-ridge-hood-detail.jpg,2,Glacier Ridge 3L Shell seam-sealed hood detail,,",
  'summit-down-hoodie,Summit 800-Fill Down Hoodie,"<p>Ultralight 800-fill RDS down jacket engineered for backcountry cold.</p>",Northwind Outdoor,Apparel & Accessories > Clothing > Outerwear > Coats & Jackets,Insulated Jackets,"down, insulated, winter",TRUE,Color,Forest,Size,S,,,NW-SDH-FOR-S,340,shopify,22,deny,manual,189.00,219.00,TRUE,TRUE,8012345678904,https://cdn.northwindgear.example/images/summit-down-forest.jpg,1,Summit 800-Fill Down Hoodie in Forest,84.00,active',
  "summit-down-hoodie,,,,,,,,,Forest,,M,,,NW-SDH-FOR-M,365,shopify,15,deny,manual,189.00,219.00,TRUE,TRUE,8012345678905,,,,84.00,",
  "summit-down-hoodie,,,,,,,,,Obsidian,,L,,,NW-SDH-OBS-L,390,shopify,6,deny,manual,189.00,219.00,TRUE,TRUE,8012345678906,,,,84.00,",
  "summit-down-hoodie,,,,,,,,,,,,,,,,,,,,,,,,,https://cdn.northwindgear.example/images/summit-down-packed.jpg,2,Summit 800-Fill Down Hoodie packed into chest pocket,,",
  'alpine-thermal-base-layer,Alpine Thermal Base Layer,"<p>Breathable merino-blend baselayer built for sub-zero ridgelines.</p>",Northwind Outdoor,Apparel & Accessories > Clothing > Activewear,Base Layers,"merino, thermal, baselayer",TRUE,Color,Charcoal,Size,M,,,NW-ATB-CHR-M,210,shopify,34,deny,manual,39.00,,TRUE,TRUE,8012345678907,https://cdn.northwindgear.example/images/alpine-thermal-charcoal.jpg,1,Alpine Thermal Base Layer in Charcoal,17.50,active',
  "alpine-thermal-base-layer,,,,,,,,,Charcoal,,L,,,NW-ATB-CHR-L,225,shopify,27,deny,manual,39.00,,TRUE,TRUE,8012345678908,,,,17.50,",
  "alpine-thermal-base-layer,,,,,,,,,Pine,,M,,,NW-ATB-PIN-M,210,shopify,11,deny,manual,39.00,,TRUE,TRUE,8012345678909,,,,17.50,",
  'cascade-trail-pants,Cascade Stretch Trail Pants,"<p>Four-way stretch DWR trekking pants with articulated knees.</p>",Northwind Outdoor,Apparel & Accessories > Clothing > Pants,Pants,"hiking, stretch, trail",TRUE,Color,Khaki,Size,32,,,NW-CTP-KHK-32,390,shopify,19,deny,manual,115.00,135.00,TRUE,TRUE,8012345678910,https://cdn.northwindgear.example/images/cascade-pants-khaki.jpg,1,Cascade Stretch Trail Pants in Khaki,51.00,active',
  "cascade-trail-pants,,,,,,,,,Khaki,,34,,,NW-CTP-KHK-34,415,shopify,8,deny,manual,115.00,135.00,TRUE,TRUE,8012345678911,,,,51.00,",
  "cascade-trail-pants,,,,,,,,,Graphite,,32,,,NW-CTP-GRP-32,390,shopify,16,deny,manual,115.00,135.00,TRUE,TRUE,8012345678912,,,,51.00,",
  "cascade-trail-pants,,,,,,,,,,,,,,,,,,,,,,,,,https://cdn.northwindgear.example/images/cascade-pants-pocket.jpg,2,Cascade Stretch Trail Pants zippered thigh pocket detail,,",
  'ridgeway-40l-daypack,Ridgeway 40L Alpine Pack,"<p>Lightweight 40-liter ripstop pack with floating lid and ice-axe loops.</p>",Northwind Outdoor,Luggage & Bags > Backpacks,Packs,"backpack, alpine, 40L",TRUE,Color,Cobalt,Size,S/M,,,NW-RWP-COB-SM,1120,shopify,12,deny,manual,159.00,179.00,TRUE,TRUE,8012345678913,https://cdn.northwindgear.example/images/ridgeway-40l-cobalt.jpg,1,Ridgeway 40L Alpine Pack in Cobalt,72.00,active',
  "ridgeway-40l-daypack,,,,,,,,,Cobalt,,M/L,,,NW-RWP-COB-ML,1180,shopify,10,deny,manual,159.00,179.00,TRUE,TRUE,8012345678914,,,,72.00,",
  "ridgeway-40l-daypack,,,,,,,,,Rust,,M/L,,,NW-RWP-RST-ML,1180,shopify,5,deny,manual,159.00,179.00,TRUE,TRUE,8012345678915,,,,72.00,",
].join("\r\n");

/**
 * Mode 1 Supplier Update Sample: Q1 Price & Inventory Sheet
 * - 6 price hikes (including EU decimal comma "45,50" & smart-quoted “129.00” + Men’s curly apostrophe)
 * - 2 price drops
 * - 2 SKUs dropping from >0 stock to 0 stock
 * - 1 stock-only increase + 1 completely unchanged SKU
 * - 3 store SKUs omitted (unmatched store SKUs)
 * - 2 brand-new supplier SKUs not present in store catalog
 */
export const SAMPLE_MODE1_SUPPLIER_CSV = [
  "Supplier SKU,Item Name,Unit Price,Compare At,Stock Qty,Wholesale Cost",
  "NW-GRS-NVY-M,Glacier Ridge 3L Shell - Navy M,269.00,299.00,24,121.00",
  "NW-GRS-NVY-L,Glacier Ridge 3L Shell - Navy L,269.00,299.00,14,121.00",
  "NW-GRS-SLT-M,Glacier Ridge 3L Shell - Slate M,249.00,289.00,0,112.00",
  "NW-SDH-FOR-S,Summit 800-Fill Down Hoodie - Forest S,205.00,235.00,22,92.00",
  "NW-SDH-FOR-M,Summit 800-Fill Down Hoodie - Forest M,189.00,219.00,28,84.00",
  "NW-SDH-OBS-L,Summit 800-Fill Down Hoodie - Obsidian L,189.00,219.00,0,84.00",
  'NW-ATB-CHR-M,Men\u2019s Thermal Base Layer - Charcoal M,"45,50",,34,"20,25"',
  "NW-ATB-CHR-L,Men\u2019s Thermal Base Layer - Charcoal L,45.50,,27,20.25",
  "NW-CTP-KHK-32,Cascade Stretch Trail Pants - Khaki 32,\u201C129.00\u201D,149.00,19,58.00",
  "NW-CTP-GRP-32,Cascade Stretch Trail Pants - Graphite 32,115.00,135.00,16,51.00",
  "NW-RWP-COB-SM,Ridgeway 40L Alpine Pack - Cobalt S/M,139.00,179.00,12,64.00",
  "NW-RWP-COB-ML,Ridgeway 40L Alpine Pack - Cobalt M/L,139.00,179.00,15,64.00",
  "NW-GRS-EMB-L,Glacier Ridge 3L Shell - Ember L,269.00,299.00,20,121.00",
  "NW-TLP-SLV-OS,Timberline Carbon Trekking Poles,94.00,110.00,35,41.50",
].join("\r\n");

/**
 * Mode 2 New Catalog Builder Sample: Flat 12-Row Wholesale Apparel Sheet
 * 4 styles x 3 variants each with clean HTTPS image URLs.
 */
export const SAMPLE_MODE2_SUPPLIER_CSV = [
  "Style Code,Title,Vendor,Type,Color,Size,Wholesale Cost,MSRP,SKU,Stock,Weight (g),Image URL",
  "SPR-101,Coastal Linen Camp Shirt,Harbor & Loom,Shirts,Sand,M,26.00,68.00,HL-101-SND-M,45,210,https://cdn.harborandloom.example/spring/coastal-linen-sand.jpg",
  "SPR-101,Coastal Linen Camp Shirt,Harbor & Loom,Shirts,Sand,L,26.00,68.00,HL-101-SND-L,32,225,https://cdn.harborandloom.example/spring/coastal-linen-sand.jpg",
  "SPR-101,Coastal Linen Camp Shirt,Harbor & Loom,Shirts,Ocean,M,26.00,68.00,HL-101-OCN-M,28,210,https://cdn.harborandloom.example/spring/coastal-linen-ocean.jpg",
  "SPR-204,Mercer Heavyweight Pocket Tee,Harbor & Loom,T-Shirts,Ivory,S,14.50,38.00,HL-204-IVR-S,60,190,https://cdn.harborandloom.example/spring/mercer-tee-ivory.jpg",
  "SPR-204,Mercer Heavyweight Pocket Tee,Harbor & Loom,T-Shirts,Ivory,M,14.50,38.00,HL-204-IVR-M,54,200,https://cdn.harborandloom.example/spring/mercer-tee-ivory.jpg",
  "SPR-204,Mercer Heavyweight Pocket Tee,Harbor & Loom,T-Shirts,Sage,L,14.50,38.00,HL-204-SAG-L,40,215,https://cdn.harborandloom.example/spring/mercer-tee-sage.jpg",
  "SPR-309,Bayside Organic Cotton Chino,Harbor & Loom,Pants,Stone,30,34.00,88.00,HL-309-STN-30,25,410,https://cdn.harborandloom.example/spring/bayside-chino-stone.jpg",
  "SPR-309,Bayside Organic Cotton Chino,Harbor & Loom,Pants,Stone,32,34.00,88.00,HL-309-STN-32,38,430,https://cdn.harborandloom.example/spring/bayside-chino-stone.jpg",
  "SPR-309,Bayside Organic Cotton Chino,Harbor & Loom,Pants,Navy,32,34.00,88.00,HL-309-NVY-32,30,430,https://cdn.harborandloom.example/spring/bayside-chino-navy.jpg",
  "SPR-412,Marin Packable Windbreaker,Harbor & Loom,Outerwear,Slate,M,46.00,124.00,HL-412-SLT-M,18,340,https://cdn.harborandloom.example/spring/marin-windbreaker-slate.jpg",
  "SPR-412,Marin Packable Windbreaker,Harbor & Loom,Outerwear,Slate,L,46.00,124.00,HL-412-SLT-L,22,360,https://cdn.harborandloom.example/spring/marin-windbreaker-slate.jpg",
  "SPR-412,Marin Packable Windbreaker,Harbor & Loom,Outerwear,Terracotta,M,46.00,124.00,HL-412-TER-M,14,340,https://cdn.harborandloom.example/spring/marin-windbreaker-terracotta.jpg",
].join("\r\n");

/**
 * Mode 3 Pre-Flight Validator Sample: Broken Excel-Edited Shopify CSV
 * Clean official headers, valid HTTPS image URLs, populated inventory quantities,
 * and 6 clearly seeded errors:
 *   1. Non-contiguous Handle rows (`glacier-ridge-3l-shell` split around `summit-down-hoodie`)
 *   2. Curly/smart quotes (`“All-Weather”` in Title, `Men’s` in Body)
 *   3. Invalid `Variant Inventory Policy` (`backorder`)
 *   4. European decimal comma price (`39,95`)
 *   5. Excel scientific-notation barcode (`8.01235E+12`)
 *   6. Duplicate option combination (`Navy` / `M` repeated within `glacier-ridge-3l-shell`)
 */
export const SAMPLE_MODE3_BROKEN_CSV = [
  "Handle,Title,Body (HTML),Vendor,Product Category,Type,Tags,Published,Option1 Name,Option1 Value,Option2 Name,Option2 Value,Variant SKU,Variant Grams,Variant Inventory Tracker,Variant Inventory Qty,Variant Inventory Policy,Variant Fulfillment Service,Variant Price,Variant Compare At Price,Variant Requires Shipping,Variant Taxable,Variant Barcode,Image Src,Image Position,Image Alt Text,Cost per item,Status",
  'glacier-ridge-3l-shell,Glacier Ridge 3L Shell - \u201CAll-Weather\u201D Edition,"<p>Men\u2019s waterproof 3-layer alpine hardshell with seam-sealed storm hood.</p>",Northwind Outdoor,Apparel & Accessories > Clothing > Outerwear > Coats & Jackets,Jackets,"shell, waterproof, alpine",TRUE,Color,Navy,Size,M,NW-GRS-NVY-M,460,shopify,18,deny,manual,249.00,289.00,TRUE,TRUE,8012345678901,https://cdn.northwindgear.example/images/glacier-ridge-navy.jpg,1,Glacier Ridge 3L Shell in Navy,112.00,active',
  "glacier-ridge-3l-shell,,,,,,,,,Navy,,M,NW-GRS-NVY-M2,485,shopify,14,deny,manual,249.00,289.00,TRUE,TRUE,8012345678902,,,,112.00,",
  'summit-down-hoodie,Summit 800-Fill Down Hoodie,"<p>Ultralight 800-fill RDS down jacket engineered for backcountry cold.</p>",Northwind Outdoor,Apparel & Accessories > Clothing > Outerwear > Coats & Jackets,Insulated Jackets,"down, insulated, winter",TRUE,Color,Forest,Size,S,NW-SDH-FOR-S,340,shopify,22,backorder,manual,189.00,219.00,TRUE,TRUE,8012345678904,https://cdn.northwindgear.example/images/summit-down-forest.jpg,1,Summit 800-Fill Down Hoodie in Forest,84.00,active',
  "summit-down-hoodie,,,,,,,,,Forest,,M,NW-SDH-FOR-M,365,shopify,15,deny,manual,189.00,219.00,TRUE,TRUE,8.01235E+12,,,,84.00,",
  "glacier-ridge-3l-shell,,,,,,,,,Slate,,L,NW-GRS-SLT-L,485,shopify,9,deny,manual,249.00,289.00,TRUE,TRUE,8012345678903,,,,112.00,",
  'alpine-thermal-base-layer,Alpine Thermal Base Layer,"<p>Breathable merino-blend baselayer built for sub-zero ridgelines.</p>",Northwind Outdoor,Apparel & Accessories > Clothing > Activewear,Base Layers,"merino, thermal, baselayer",TRUE,Color,Charcoal,Size,M,NW-ATB-CHR-M,210,shopify,34,deny,manual,"39,95",,TRUE,TRUE,8012345678907,https://cdn.northwindgear.example/images/alpine-thermal-charcoal.jpg,1,Alpine Thermal Base Layer in Charcoal,17.50,active',
  "alpine-thermal-base-layer,,,,,,,,,Charcoal,,L,NW-ATB-CHR-L,225,shopify,27,deny,manual,39.95,,TRUE,TRUE,8012345678908,,,,17.50,",
  "alpine-thermal-base-layer,,,,,,,,,Pine,,M,NW-ATB-PIN-M,210,shopify,11,deny,manual,39.95,,TRUE,TRUE,8012345678909,,,,17.50,",
].join("\r\n");

export function getSampleMode1Sheets(): {
  storeSheet: ParsedSheet;
  supplierSheet: ParsedSheet;
} {
  return {
    storeSheet: parseCsvString(
      SAMPLE_MODE1_STORE_CSV,
      "northwind-outdoor-gear-shopify.csv"
    ),
    supplierSheet: parseCsvString(
      SAMPLE_MODE1_SUPPLIER_CSV,
      "northwind-supplier-q1-update.csv"
    ),
  };
}

export function getSampleMode2Sheet(): ParsedSheet {
  return parseCsvString(
    SAMPLE_MODE2_SUPPLIER_CSV,
    "wholesale-apparel-spring-sheet.csv"
  );
}

export function getSampleMode3Sheet(): ParsedSheet {
  return parseCsvString(
    SAMPLE_MODE3_BROKEN_CSV,
    "northwind-broken-excel-export.csv"
  );
}
