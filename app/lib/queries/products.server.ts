// Product source-value queries used by the sync runner and webhook handlers.
//
// We only ever need a handful of specific things per product/variant — the exact fields
// and metafields actually referenced by saved FieldMapping rows — so rather than paging
// through every metafield or every media item, each is fetched via its own aliased
// lookup (the stable, well-documented way to batch-fetch named fields on a GraphQL node
// in one round trip). There are five selection "kinds", because plain-value metafields,
// single-image metafields, and multi-image metafields all need different sub-selections,
// and any of them can live at the product level or (new) the variant level — see
// app/lib/sync-runner.server.ts for how a FieldMapping list gets turned into this plan.

export interface AliasedIdentifier {
  alias: string;
  namespace: string;
  key: string;
}

export interface ProductQueryPlan {
  /** Plain-value metafields (existing mm-google-shopping text fields), product-scoped. */
  productText: AliasedIdentifier[];
  /** Single file_reference metafield (Main Image source), product-scoped. */
  productFile: AliasedIdentifier[];
  /** list.file_reference metafield (Additional Images source), product-scoped. */
  productFileList: AliasedIdentifier[];
  /** Plain-value metafields, variant-scoped. */
  variantText: AliasedIdentifier[];
  /** Single file_reference metafield (Main Image source), variant-scoped. */
  variantFile: AliasedIdentifier[];
  /** Fetch the product's current media order — needed by any image mapping's guardrail. */
  includeMedia: boolean;
}

export function emptyProductQueryPlan(): ProductQueryPlan {
  return {
    productText: [],
    productFile: [],
    productFileList: [],
    variantText: [],
    variantFile: [],
    includeMedia: false,
  };
}

const PRODUCT_FIELDS_FRAGMENT = `
  id
  title
  vendor
  productType
  tags
  handle
  bodyHtml
  status
`;

const MEDIA_FRAGMENT = `media(first: 50) { nodes { id } }`;

function textSelection(id: AliasedIdentifier): string {
  return `${id.alias}: metafield(namespace: ${JSON.stringify(id.namespace)}, key: ${JSON.stringify(id.key)}) { value }`;
}

function fileSelection(id: AliasedIdentifier): string {
  return `${id.alias}: metafield(namespace: ${JSON.stringify(id.namespace)}, key: ${JSON.stringify(id.key)}) { reference { ... on MediaImage { id } } }`;
}

function fileListSelection(id: AliasedIdentifier): string {
  return `${id.alias}: metafield(namespace: ${JSON.stringify(id.namespace)}, key: ${JSON.stringify(id.key)}) { references(first: 10) { nodes { ... on MediaImage { id } } } }`;
}

function productNodeSelections(plan: ProductQueryPlan): string {
  const hasVariantSelections = plan.variantText.length > 0 || plan.variantFile.length > 0;

  return `
    ${PRODUCT_FIELDS_FRAGMENT}
    ${plan.includeMedia ? MEDIA_FRAGMENT : ""}
    ${plan.productText.map(textSelection).join("\n")}
    ${plan.productFile.map(fileSelection).join("\n")}
    ${plan.productFileList.map(fileListSelection).join("\n")}
    ${
      hasVariantSelections
        ? `
    variants(first: 100) {
      nodes {
        id
        ${plan.variantText.map(textSelection).join("\n")}
        ${plan.variantFile.map(fileSelection).join("\n")}
      }
    }`
        : ""
    }
  `;
}

export function buildProductsForSyncQuery(plan: ProductQueryPlan) {
  return `#graphql
    query ProductsForSync($first: Int!, $after: String) {
      products(first: $first, after: $after) {
        pageInfo {
          hasNextPage
          endCursor
        }
        nodes {
          ${productNodeSelections(plan)}
        }
      }
    }
  `;
}

export function buildSingleProductQuery(plan: ProductQueryPlan) {
  return `#graphql
    query ProductForWebhookSync($id: ID!) {
      product(id: $id) {
        ${productNodeSelections(plan)}
      }
    }
  `;
}

export interface VariantSourceNode {
  id: string;
  // Aliased metafield lookups land as sibling keys on this node.
  [aliasedField: string]: unknown;
}

export interface ProductSourceNode {
  id: string;
  title: string;
  vendor: string;
  productType: string;
  tags: string[];
  handle: string;
  bodyHtml: string;
  status: string;
  media?: { nodes: Array<{ id: string }> };
  variants?: { nodes: VariantSourceNode[] };
  // Aliased metafield lookups (pt_0, pf_0, pfl_0, ...) land as sibling keys on this node.
  [aliasedField: string]: unknown;
}
