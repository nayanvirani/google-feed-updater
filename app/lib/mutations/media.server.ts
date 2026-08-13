// Mutations for the image-mapping write path (app/lib/media-sync.server.ts). Unlike
// metafieldsSet, these mutate the product's/variant's actual, storefront-visible media —
// see the guardrail note in app/lib/google-shopping-fields.ts before touching this file.

// NEEDS LIVE VERIFICATION: confirm the exact MoveInput shape (`newPosition` as a
// stringified index) against the current API version — this mutation queues a Job and is
// documented as asynchronous. We only check the immediate `mediaUserErrors` here; actual
// reorder completion isn't polled/confirmed for MVP.
export const PRODUCT_REORDER_MEDIA_MUTATION = `#graphql
  mutation ReorderProductMedia($id: ID!, $moves: [MoveInput!]!) {
    productReorderMedia(id: $id, moves: $moves) {
      job {
        id
      }
      mediaUserErrors {
        field
        message
        code
      }
    }
  }
`;

export interface MediaMove {
  id: string;
  newPosition: string;
}

export interface ReorderMediaResponse {
  data?: {
    productReorderMedia: {
      job: { id: string } | null;
      mediaUserErrors: Array<{ field: string[] | null; message: string; code: string }>;
    };
  };
}

// Reuses the same mutation shape as the template's original demo action
// (productVariantsBulkUpdate), just with `mediaId` instead of `price` — a well-trodden
// path for assigning an existing product image to a specific variant.
export const ASSIGN_VARIANT_MEDIA_MUTATION = `#graphql
  mutation AssignVariantMedia($productId: ID!, $variants: [ProductVariantsBulkInput!]!) {
    productVariantsBulkUpdate(productId: $productId, variants: $variants) {
      productVariants {
        id
      }
      userErrors {
        field
        message
      }
    }
  }
`;

export interface AssignVariantMediaResponse {
  data?: {
    productVariantsBulkUpdate: {
      productVariants: Array<{ id: string }>;
      userErrors: Array<{ field: string[] | null; message: string }>;
    };
  };
}
