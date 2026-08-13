// Lists the shop's existing PRODUCT and PRODUCTVARIANT metafield definitions in one round
// trip — these are the candidate "source" metafields a merchant can pick from on the
// mapping screen (variant-scoped ones matter because GMC treats each variant as its own
// item), plus (filtered by namespace) the live source of truth for what mm-google-shopping
// actually looks like on this shop. See app/lib/google-shopping-fields.ts for why that
// matters. NEEDS LIVE VERIFICATION: confirm PRODUCTVARIANT is accepted here and that
// Shopify's Google & YouTube channel actually reads variant-scoped mm-google-shopping
// metafields — reconcile against this query's live result rather than assuming.

export const METAFIELD_DEFINITIONS_QUERY = `#graphql
  query MetafieldDefinitionsForMapping($first: Int!) {
    productDefs: metafieldDefinitions(ownerType: PRODUCT, first: $first) {
      nodes {
        namespace
        key
        name
        type {
          name
        }
      }
    }
    variantDefs: metafieldDefinitions(ownerType: PRODUCTVARIANT, first: $first) {
      nodes {
        namespace
        key
        name
        type {
          name
        }
      }
    }
  }
`;

export interface MetafieldDefinitionNode {
  namespace: string;
  key: string;
  name: string;
  type: { name: string };
}

export interface MetafieldDefinitionsResponse {
  data?: {
    productDefs: { nodes: MetafieldDefinitionNode[] };
    variantDefs: { nodes: MetafieldDefinitionNode[] };
  };
}
