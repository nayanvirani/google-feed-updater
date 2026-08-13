// Writes mapped values into mm-google-shopping.* metafields. metafieldsSet accepts at
// most 25 MetafieldsSetInput entries per call (Shopify hard limit) and is atomic per call
// (a userError anywhere in the batch fails only the offending entries, not the whole call
// — always check `userErrors` per response rather than assuming success).

export const METAFIELDS_SET_MUTATION = `#graphql
  mutation SetGoogleShoppingMetafields($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields {
        id
        namespace
        key
      }
      userErrors {
        field
        message
        code
      }
    }
  }
`;

export const METAFIELDS_SET_BATCH_LIMIT = 25;

export interface MetafieldsSetInput {
  ownerId: string;
  namespace: string;
  key: string;
  type: string;
  value: string;
}

export interface MetafieldsSetUserError {
  field: string[] | null;
  message: string;
  code: string;
}

export interface MetafieldsSetResponse {
  data?: {
    metafieldsSet: {
      metafields: Array<{ id: string; namespace: string; key: string }>;
      userErrors: MetafieldsSetUserError[];
    };
  };
}

export function chunkMetafieldInputs(
  inputs: MetafieldsSetInput[],
  size = METAFIELDS_SET_BATCH_LIMIT,
): MetafieldsSetInput[][] {
  const batches: MetafieldsSetInput[][] = [];
  for (let i = 0; i < inputs.length; i += size) {
    batches.push(inputs.slice(i, i + size));
  }
  return batches;
}
