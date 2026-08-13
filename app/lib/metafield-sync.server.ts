// Writes mapped values into mm-google-shopping.* metafields. Factored out of the sync
// runner so both the product-level and (new) variant-level write paths share the same
// batching/error-handling logic — GMC treats each variant as its own item, so a
// VARIANT_METAFIELD-sourced mapping writes to that variant's own metafield, not the
// product's.

import type { FieldMapping } from "@prisma/client";
import db from "../db.server";
import { findGoogleField, findProductField } from "./google-shopping-fields";
import { respectThrottle } from "./graphql-throttle.server";
import type { ProductSourceNode, VariantSourceNode } from "./queries/products.server";
import {
  METAFIELDS_SET_MUTATION,
  type MetafieldsSetInput,
  type MetafieldsSetResponse,
} from "./mutations/metafields-set.server";

export type AdminGraphqlClient = {
  graphql: (query: string, options?: { variables?: Record<string, unknown> }) => Promise<Response>;
};

function textMetafieldValue(alias: string | undefined, node: ProductSourceNode | VariantSourceNode): string | null {
  if (!alias) return null;
  const metafield = node[alias] as { value: string } | null | undefined;
  const value = metafield?.value?.trim();
  return value && value.length ? value : null;
}

function productFieldValue(mapping: FieldMapping, product: ProductSourceNode): string | null {
  const field = findProductField(mapping.sourceKey);
  const raw = (product as unknown as Record<string, unknown>)[mapping.sourceKey];
  if (raw == null) return null;
  if (field?.isList && Array.isArray(raw)) {
    return raw.length ? raw.join(", ") : null;
  }
  const value = String(raw).trim();
  return value.length ? value : null;
}

/** Product-scoped mappings (PRODUCT_FIELD, PRODUCT_METAFIELD) → one input per product. */
export function buildProductLevelInputs(
  product: ProductSourceNode,
  mappings: FieldMapping[],
  aliasByMappingId: Map<string, string>,
): MetafieldsSetInput[] {
  const inputs: MetafieldsSetInput[] = [];

  for (const mapping of mappings) {
    if (mapping.sourceType === "VARIANT_METAFIELD") continue; // handled per-variant below

    const googleField = findGoogleField(mapping.googleFieldKey);
    if (!googleField) continue; // stale mapping pointing at a field we no longer recognize

    const value =
      mapping.sourceType === "PRODUCT_FIELD"
        ? productFieldValue(mapping, product)
        : textMetafieldValue(aliasByMappingId.get(mapping.id), product);

    if (value === null) continue; // nothing to write for this product/mapping combo

    inputs.push({
      ownerId: product.id,
      namespace: mapping.googleFieldNamespace,
      key: mapping.googleFieldKey,
      type: googleField.metafieldType,
      value,
    });
  }

  return inputs;
}

/** VARIANT_METAFIELD-sourced mappings → one input per variant, per mapping. */
export function buildVariantLevelInputs(
  variants: VariantSourceNode[],
  mappings: FieldMapping[],
  aliasByMappingId: Map<string, string>,
): MetafieldsSetInput[] {
  const inputs: MetafieldsSetInput[] = [];

  for (const variant of variants) {
    for (const mapping of mappings) {
      if (mapping.sourceType !== "VARIANT_METAFIELD") continue;

      const googleField = findGoogleField(mapping.googleFieldKey);
      if (!googleField) continue;

      const value = textMetafieldValue(aliasByMappingId.get(mapping.id), variant);
      if (value === null) continue;

      inputs.push({
        ownerId: variant.id,
        namespace: mapping.googleFieldNamespace,
        key: mapping.googleFieldKey,
        type: googleField.metafieldType,
        value,
      });
    }
  }

  return inputs;
}

export async function writeMetafieldBatch(
  admin: AdminGraphqlClient,
  syncRunId: string,
  batch: MetafieldsSetInput[],
): Promise<{ succeeded: number; failed: number }> {
  const response = await admin.graphql(METAFIELDS_SET_MUTATION, {
    variables: { metafields: batch },
  });
  await respectThrottle(response);

  const json = (await response.json()) as MetafieldsSetResponse;
  const result = json.data?.metafieldsSet;
  const userErrors = result?.userErrors ?? [];

  const succeededKeys = new Set(result?.metafields.map((m) => `${m.namespace}.${m.key}`) ?? []);
  let succeeded = 0;
  let failed = 0;

  for (const input of batch) {
    const key = `${input.namespace}.${input.key}`;
    if (succeededKeys.has(key)) {
      succeeded += 1;
    } else {
      failed += 1;
      const error = userErrors.find((e) => e.field?.some((f) => f.includes(input.key)));
      await db.syncLog.create({
        data: {
          syncRunId,
          productId: input.ownerId,
          level: "error",
          message: error
            ? `${input.namespace}.${input.key}: ${error.message}`
            : `${input.namespace}.${input.key}: failed to set (no userError detail returned)`,
        },
      });
    }
  }

  return { succeeded, failed };
}
