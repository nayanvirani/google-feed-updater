// Turns a shop's saved FieldMapping rows into (a) a ProductQueryPlan describing exactly
// what to fetch, and (b) a lookup from mapping id -> the query alias holding its source
// value, so the metafield and media write paths can resolve values without re-deriving
// this bookkeeping themselves.

import type { FieldMapping } from "@prisma/client";
import { MEDIA_NAMESPACE } from "./google-shopping-fields";
import { emptyProductQueryPlan, type ProductQueryPlan } from "./queries/products.server";

export interface SyncPlan {
  queryPlan: ProductQueryPlan;
  /** Regular mm-google-shopping.* metafield targets (everything except the two image targets). */
  metafieldMappings: FieldMapping[];
  mainImageMapping: FieldMapping | null;
  additionalImagesMapping: FieldMapping | null;
  aliasByMappingId: Map<string, string>;
}

export function buildSyncPlan(mappings: FieldMapping[]): SyncPlan {
  const queryPlan = emptyProductQueryPlan();
  const aliasByMappingId = new Map<string, string>();
  const metafieldMappings: FieldMapping[] = [];
  let mainImageMapping: FieldMapping | null = null;
  let additionalImagesMapping: FieldMapping | null = null;

  for (const mapping of mappings) {
    if (mapping.googleFieldNamespace === MEDIA_NAMESPACE) {
      queryPlan.includeMedia = true;

      if (mapping.googleFieldKey === "main_image") {
        mainImageMapping = mapping;
        if (mapping.sourceNamespace && mapping.sourceType === "PRODUCT_METAFIELD") {
          const alias = `pf_${queryPlan.productFile.length}`;
          queryPlan.productFile.push({ alias, namespace: mapping.sourceNamespace, key: mapping.sourceKey });
          aliasByMappingId.set(mapping.id, alias);
        } else if (mapping.sourceNamespace && mapping.sourceType === "VARIANT_METAFIELD") {
          const alias = `vf_${queryPlan.variantFile.length}`;
          queryPlan.variantFile.push({ alias, namespace: mapping.sourceNamespace, key: mapping.sourceKey });
          aliasByMappingId.set(mapping.id, alias);
        }
      } else if (mapping.googleFieldKey === "additional_images") {
        additionalImagesMapping = mapping;
        if (mapping.sourceNamespace && mapping.sourceType === "PRODUCT_METAFIELD") {
          const alias = `pfl_${queryPlan.productFileList.length}`;
          queryPlan.productFileList.push({ alias, namespace: mapping.sourceNamespace, key: mapping.sourceKey });
          aliasByMappingId.set(mapping.id, alias);
        }
      }
      continue;
    }

    // Regular mm-google-shopping.* metafield target.
    metafieldMappings.push(mapping);
    if (mapping.sourceNamespace && mapping.sourceType === "PRODUCT_METAFIELD") {
      const alias = `pt_${queryPlan.productText.length}`;
      queryPlan.productText.push({ alias, namespace: mapping.sourceNamespace, key: mapping.sourceKey });
      aliasByMappingId.set(mapping.id, alias);
    } else if (mapping.sourceNamespace && mapping.sourceType === "VARIANT_METAFIELD") {
      const alias = `vt_${queryPlan.variantText.length}`;
      queryPlan.variantText.push({ alias, namespace: mapping.sourceNamespace, key: mapping.sourceKey });
      aliasByMappingId.set(mapping.id, alias);
    }
  }

  return { queryPlan, metafieldMappings, mainImageMapping, additionalImagesMapping, aliasByMappingId };
}
