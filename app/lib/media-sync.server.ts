// Writes the two image mapping targets (main_image, additional_images). Unlike
// metafield-sync.server.ts, this mutates the product's/variant's actual, storefront-
// visible media — see the guardrail note in app/lib/google-shopping-fields.ts.
//
// GUARDRAIL: only media already attached to the product is ever reordered/assigned.
// Nothing is uploaded or created. A mapped file-reference metafield pointing at an image
// that isn't already part of the product's own media is skipped and logged as an error.

import type { FieldMapping } from "@prisma/client";
import db from "../db.server";
import { respectThrottle } from "./graphql-throttle.server";
import type { ProductSourceNode } from "./queries/products.server";
import type { AdminGraphqlClient } from "./metafield-sync.server";
import {
  ASSIGN_VARIANT_MEDIA_MUTATION,
  PRODUCT_REORDER_MEDIA_MUTATION,
  type AssignVariantMediaResponse,
  type MediaMove,
  type ReorderMediaResponse,
} from "./mutations/media.server";

function resolveSingleMediaId(
  alias: string | undefined,
  node: Record<string, unknown>,
): string | null {
  if (!alias) return null;
  const metafield = node[alias] as { reference?: { id: string } | null } | null | undefined;
  return metafield?.reference?.id ?? null;
}

function resolveMediaIdList(alias: string | undefined, product: ProductSourceNode): string[] {
  if (!alias) return [];
  const metafield = product[alias] as { references?: { nodes: Array<{ id: string }> } } | null | undefined;
  return metafield?.references?.nodes.map((n) => n.id) ?? [];
}

async function logSkip(syncRunId: string, ownerId: string, message: string) {
  await db.syncLog.create({ data: { syncRunId, productId: ownerId, level: "error", message } });
}

export interface ApplyImageMappingsParams {
  admin: AdminGraphqlClient;
  syncRunId: string;
  product: ProductSourceNode;
  mainImageMapping: FieldMapping | null;
  additionalImagesMapping: FieldMapping | null;
  aliasByMappingId: Map<string, string>;
}

export async function applyImageMappings({
  admin,
  syncRunId,
  product,
  mainImageMapping,
  additionalImagesMapping,
  aliasByMappingId,
}: ApplyImageMappingsParams): Promise<{ succeeded: number; failed: number }> {
  const attachedIds = new Set((product.media?.nodes ?? []).map((m) => m.id));
  let succeeded = 0;
  let failed = 0;

  // --- Product-level reorder (main image position 0, then additional images) ---
  const moves: MediaMove[] = [];

  if (mainImageMapping?.sourceType === "PRODUCT_METAFIELD") {
    const mediaId = resolveSingleMediaId(aliasByMappingId.get(mainImageMapping.id), product);
    if (mediaId) {
      if (attachedIds.has(mediaId)) {
        moves.push({ id: mediaId, newPosition: "0" });
      } else {
        await logSkip(
          syncRunId,
          product.id,
          "main_image: referenced image is not attached to this product — attach it to the product's media first.",
        );
        failed += 1;
      }
    }
  }

  if (additionalImagesMapping) {
    const mediaIds = resolveMediaIdList(aliasByMappingId.get(additionalImagesMapping.id), product);
    let position = moves.length; // right after main image if it was included this pass
    for (const mediaId of mediaIds) {
      if (!attachedIds.has(mediaId)) {
        await logSkip(
          syncRunId,
          product.id,
          "additional_images: referenced image is not attached to this product — attach it to the product's media first.",
        );
        failed += 1;
        continue;
      }
      moves.push({ id: mediaId, newPosition: String(position) });
      position += 1;
    }
  }

  if (moves.length > 0) {
    const response = await admin.graphql(PRODUCT_REORDER_MEDIA_MUTATION, {
      variables: { id: product.id, moves },
    });
    await respectThrottle(response);
    const json = (await response.json()) as ReorderMediaResponse;
    const errors = json.data?.productReorderMedia.mediaUserErrors ?? [];
    if (errors.length > 0) {
      failed += errors.length;
      for (const error of errors) {
        await logSkip(syncRunId, product.id, `Image reorder failed: ${error.message}`);
      }
    } else {
      succeeded += moves.length;
    }
  }

  // --- Variant-level main image assignment ---
  if (mainImageMapping?.sourceType === "VARIANT_METAFIELD") {
    const alias = aliasByMappingId.get(mainImageMapping.id);
    const assignments: Array<{ id: string; mediaId: string }> = [];

    for (const variant of product.variants?.nodes ?? []) {
      const mediaId = resolveSingleMediaId(alias, variant);
      if (!mediaId) continue;
      if (!attachedIds.has(mediaId)) {
        await logSkip(
          syncRunId,
          variant.id,
          "main_image: referenced image is not attached to this product — attach it to the product's media first.",
        );
        failed += 1;
        continue;
      }
      assignments.push({ id: variant.id, mediaId });
    }

    if (assignments.length > 0) {
      const response = await admin.graphql(ASSIGN_VARIANT_MEDIA_MUTATION, {
        variables: { productId: product.id, variants: assignments },
      });
      await respectThrottle(response);
      const json = (await response.json()) as AssignVariantMediaResponse;
      const errors = json.data?.productVariantsBulkUpdate.userErrors ?? [];
      if (errors.length > 0) {
        failed += errors.length;
        for (const error of errors) {
          await logSkip(syncRunId, product.id, `Variant image assignment failed: ${error.message}`);
        }
      } else {
        succeeded += assignments.length;
      }
    }
  }

  return { succeeded, failed };
}
