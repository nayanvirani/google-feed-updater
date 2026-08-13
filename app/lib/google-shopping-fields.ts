// Reference data for the mapping screen: the Google Shopping attributes we can
// write into, and the standard Shopify product fields a merchant can map from.
//
// The `mm-google-shopping` namespace is a Shopify-reserved metafield namespace that
// the built-in "Google & YouTube" sales channel app reads automatically when it syncs
// products to Merchant Center — writing a value here is enough, no separate feed needed.
//
// NEEDS LIVE VERIFICATION: the key list, `metafieldType`, and `enumValues` below are a
// best-effort baseline assembled from Shopify's public documentation and third-party
// integration docs, not fetched live. Shopify auto-creates the authoritative metafield
// definitions for this namespace once the Google & YouTube channel app is installed on
// a shop. The mapping screen's loader reconciles this list against that shop's live
// `metafieldDefinitions(namespace: "mm-google-shopping", ownerType: PRODUCT)` query
// (see app/lib/queries/metafield-definitions.server.ts) and should be treated as the
// source of truth over this file when the two disagree.

export const GOOGLE_SHOPPING_NAMESPACE = "mm-google-shopping";

export interface GoogleFieldSpec {
  key: string;
  label: string;
  /** Shopify metafield "type" string used when writing via metafieldsSet. */
  metafieldType: string;
  isList: boolean;
  /** Known allowed values, where Google's spec restricts the field to an enum. */
  enumValues?: string[];
  description: string;
}

export const GOOGLE_SHOPPING_FIELDS: GoogleFieldSpec[] = [
  {
    key: "age_group",
    label: "Age Group",
    metafieldType: "single_line_text_field",
    isList: false,
    enumValues: ["newborn", "infant", "toddler", "kids", "adult"],
    description: "Target age group for apparel and related categories.",
  },
  {
    key: "color",
    label: "Color",
    metafieldType: "single_line_text_field",
    isList: false,
    description: "Product color, as shown to shoppers.",
  },
  {
    key: "condition",
    label: "Condition",
    metafieldType: "single_line_text_field",
    isList: false,
    enumValues: ["new", "refurbished", "used"],
    description: "Item condition.",
  },
  {
    key: "custom_product",
    label: "Custom Product",
    metafieldType: "boolean",
    isList: false,
    description: "Marks a product as custom-made or personalized.",
  },
  {
    key: "gender",
    label: "Gender",
    metafieldType: "single_line_text_field",
    isList: false,
    enumValues: ["male", "female", "unisex"],
    description: "Target gender for apparel and related categories.",
  },
  {
    key: "google_product_category",
    label: "Google Product Category",
    metafieldType: "single_line_text_field",
    isList: false,
    description:
      "Google product taxonomy category (ID or full path). Verify exact expected format live.",
  },
  {
    key: "material",
    label: "Material",
    metafieldType: "single_line_text_field",
    isList: false,
    description: "Primary material the product is made of.",
  },
  {
    key: "mpn",
    label: "MPN",
    metafieldType: "single_line_text_field",
    isList: false,
    description: "Manufacturer part number.",
  },
  {
    key: "size",
    label: "Size",
    metafieldType: "single_line_text_field",
    isList: false,
    description: "Product size, as shown to shoppers.",
  },
  {
    key: "size_system",
    label: "Size System",
    metafieldType: "single_line_text_field",
    isList: false,
    enumValues: [
      "US",
      "UK",
      "EU",
      "AU",
      "BR",
      "CN",
      "DE",
      "FR",
      "IT",
      "JP",
      "MEX",
    ],
    description: "Country/region sizing system used by `size`.",
  },
  {
    key: "size_type",
    label: "Size Type",
    metafieldType: "single_line_text_field",
    isList: false,
    enumValues: ["regular", "petite", "plus", "big and tall", "maternity"],
    description: "Cut/fit variant of the size.",
  },
  {
    key: "unit_pricing_measure",
    label: "Unit Pricing Measure",
    metafieldType: "single_line_text_field",
    isList: false,
    description: "Measure and dimension of the product for unit pricing, e.g. \"1.5kg\".",
  },
  {
    key: "unit_pricing_measure_unit",
    label: "Unit Pricing Base Measure",
    metafieldType: "single_line_text_field",
    isList: false,
    description: "Base measure the unit price is expressed in, e.g. \"100g\".",
  },
  ...Array.from({ length: 5 }, (_, i) => ({
    key: `custom_label_${i}`,
    label: `Custom Label ${i}`,
    metafieldType: "single_line_text_field",
    isList: false,
    description: "Free-form label for custom Merchant Center grouping/reporting.",
  })),
];

// Product highlights are excluded from this list: early research suggests they may be
// backed by a metaobject/list reference rather than a plain scalar metafield, which isn't
// a 1:1 "pick a source field" mapping. Revisit after inspecting the shop's live
// metafieldDefinitions for this namespace.

export interface ProductFieldSpec {
  key: string;
  label: string;
  /** True when the underlying value is a list (e.g. tags) and needs join/first-value handling. */
  isList?: boolean;
}

export const PRODUCT_FIELDS: ProductFieldSpec[] = [
  { key: "title", label: "Title" },
  { key: "vendor", label: "Vendor" },
  { key: "productType", label: "Product Type" },
  { key: "tags", label: "Tags", isList: true },
  { key: "handle", label: "Handle" },
  { key: "bodyHtml", label: "Description (HTML)" },
  { key: "status", label: "Status" },
];

export function findGoogleField(key: string): GoogleFieldSpec | undefined {
  return GOOGLE_SHOPPING_FIELDS.find((f) => f.key === key);
}

export function findProductField(key: string): ProductFieldSpec | undefined {
  return PRODUCT_FIELDS.find((f) => f.key === key);
}

// --- Images ------------------------------------------------------------
//
// image_link/additional_image_link are NOT mm-google-shopping metafields — Shopify's
// Google & YouTube channel reads these straight from the product's/variant's actual
// media. So "mapping" them means reordering/assigning real Shopify media via the Admin
// API (app/lib/media-sync.server.ts), not writing an isolated metafield. This sentinel
// namespace flags a FieldMapping row as belonging to that different write path.
//
// Guardrail (see media-sync.server.ts): only existing product media is ever
// reordered/assigned — nothing is uploaded or created. A mapped file-reference metafield
// that points at an image not already attached to the product is skipped and logged as
// an error rather than guessed at.
export const MEDIA_NAMESPACE = "__shopify_media__";

export interface GoogleMediaFieldSpec {
  key: "main_image" | "additional_images";
  label: string;
  description: string;
  allowedSourceLevels: Array<"PRODUCT" | "VARIANT">;
  /** Shopify metafield "type" a source must have to be eligible for this target. */
  metafieldTypeFilter: "file_reference" | "list.file_reference";
}

export const GOOGLE_MEDIA_FIELDS: GoogleMediaFieldSpec[] = [
  {
    key: "main_image",
    label: "Main Image",
    description:
      "Becomes the first product image (or, if sourced from a variant metafield, that variant's own assigned image) — this is what Google uses as image_link.",
    allowedSourceLevels: ["PRODUCT", "VARIANT"],
    metafieldTypeFilter: "file_reference",
  },
  {
    key: "additional_images",
    label: "Additional Images",
    description:
      "Orders the rest of the product's images right after the main image — this is what Google uses as additional_image_link.",
    allowedSourceLevels: ["PRODUCT"],
    metafieldTypeFilter: "list.file_reference",
  },
];

export function findGoogleMediaField(key: string): GoogleMediaFieldSpec | undefined {
  return GOOGLE_MEDIA_FIELDS.find((f) => f.key === key);
}
