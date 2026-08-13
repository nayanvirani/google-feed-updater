// Core sync executor shared by the manual "Run Sync" action (app.sync.tsx) and the
// product webhook handlers. For each product (and, where mapped, each of its variants —
// GMC treats every variant as its own item), reads mapped source values and writes them
// either into mm-google-shopping.* metafields (app/lib/metafield-sync.server.ts) or, for
// the two image targets, into the product's actual media order/variant image assignment
// (app/lib/media-sync.server.ts).
//
// Runs in-process within the request lifecycle — fine at dev-store scale. A large
// catalog or constrained hosting would eventually want a real background job queue
// (e.g. BullMQ/Trigger.dev) instead; that's an intentionally deferred Phase 2 concern,
// not something this file tries to solve.

import type { SyncStatus } from "@prisma/client";
import db from "../db.server";
import { buildSyncPlan } from "./sync-plan.server";
import { respectThrottle } from "./graphql-throttle.server";
import {
  buildProductLevelInputs,
  buildVariantLevelInputs,
  writeMetafieldBatch,
  type AdminGraphqlClient,
} from "./metafield-sync.server";
import { applyImageMappings } from "./media-sync.server";
import {
  buildProductsForSyncQuery,
  buildSingleProductQuery,
  type ProductSourceNode,
} from "./queries/products.server";
import { chunkMetafieldInputs } from "./mutations/metafields-set.server";

const PAGE_SIZE = 50;

async function incrementRunCounts(
  syncRunId: string,
  delta: { processed?: number; succeeded?: number; failed?: number },
) {
  await db.syncRun.update({
    where: { id: syncRunId },
    data: {
      processed: { increment: delta.processed ?? 0 },
      succeeded: { increment: delta.succeeded ?? 0 },
      failed: { increment: delta.failed ?? 0 },
    },
  });
}

async function finishRun(syncRunId: string, status: SyncStatus) {
  await db.syncRun.update({
    where: { id: syncRunId },
    data: { status, finishedAt: new Date() },
  });
}

/** Applies every mapping (metafield + image) to a single already-fetched product. */
async function syncOneProduct(
  admin: AdminGraphqlClient,
  syncRunId: string,
  product: ProductSourceNode,
  plan: ReturnType<typeof buildSyncPlan>,
): Promise<{ succeeded: number; failed: number }> {
  let succeeded = 0;
  let failed = 0;

  const metafieldInputs = [
    ...buildProductLevelInputs(product, plan.metafieldMappings, plan.aliasByMappingId),
    ...buildVariantLevelInputs(
      product.variants?.nodes ?? [],
      plan.metafieldMappings,
      plan.aliasByMappingId,
    ),
  ];

  for (const batch of chunkMetafieldInputs(metafieldInputs)) {
    const result = await writeMetafieldBatch(admin, syncRunId, batch);
    succeeded += result.succeeded;
    failed += result.failed;
  }

  if (plan.mainImageMapping || plan.additionalImagesMapping) {
    const result = await applyImageMappings({
      admin,
      syncRunId,
      product,
      mainImageMapping: plan.mainImageMapping,
      additionalImagesMapping: plan.additionalImagesMapping,
      aliasByMappingId: plan.aliasByMappingId,
    });
    succeeded += result.succeeded;
    failed += result.failed;
  }

  return { succeeded, failed };
}

/** Full-catalog sync, invoked from the manual "Run Sync" action. */
export async function runFullSync(admin: AdminGraphqlClient, shop: string, syncRunId: string) {
  const mappings = await db.fieldMapping.findMany({ where: { shop } });

  if (mappings.length === 0) {
    await finishRun(syncRunId, "COMPLETED");
    return;
  }

  const plan = buildSyncPlan(mappings);
  const query = buildProductsForSyncQuery(plan.queryPlan);

  let after: string | null = null;
  let hasNextPage = true;
  let anyFailure = false;
  let anySuccess = false;

  await db.syncRun.update({ where: { id: syncRunId }, data: { status: "RUNNING" } });

  try {
    while (hasNextPage) {
      const response = await admin.graphql(query, { variables: { first: PAGE_SIZE, after } });
      await respectThrottle(response);
      const json = (await response.json()) as {
        data?: { products: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ProductSourceNode[] } };
      };
      const productsPage = json.data?.products;
      if (!productsPage) break;

      for (const product of productsPage.nodes) {
        const { succeeded, failed } = await syncOneProduct(admin, syncRunId, product, plan);
        if (failed > 0) anyFailure = true;
        if (succeeded > 0) anySuccess = true;
        await incrementRunCounts(syncRunId, { processed: 1 });
      }

      hasNextPage = productsPage.pageInfo.hasNextPage;
      after = productsPage.pageInfo.endCursor;
    }

    await finishRun(syncRunId, anyFailure ? (anySuccess ? "PARTIAL" : "FAILED") : "COMPLETED");
  } catch (error) {
    await db.syncLog.create({
      data: {
        syncRunId,
        productId: "n/a",
        level: "error",
        message: error instanceof Error ? error.message : "Unknown error during sync",
      },
    });
    await finishRun(syncRunId, "FAILED");
  }
}

/** Single-product sync, invoked from products/create and products/update webhooks. */
export async function runProductSync(admin: AdminGraphqlClient, shop: string, productId: string) {
  const mappings = await db.fieldMapping.findMany({ where: { shop } });
  if (mappings.length === 0) return;

  const syncRun = await db.syncRun.create({
    data: { shop, status: "RUNNING", totalProducts: 1, triggeredBy: "webhook" },
  });

  try {
    const plan = buildSyncPlan(mappings);
    const query = buildSingleProductQuery(plan.queryPlan);
    const response = await admin.graphql(query, { variables: { id: productId } });
    await respectThrottle(response);

    const json = (await response.json()) as { data?: { product: ProductSourceNode | null } };
    const product = json.data?.product;

    if (!product) {
      await finishRun(syncRun.id, "FAILED");
      return;
    }

    const { succeeded, failed } = await syncOneProduct(admin, syncRun.id, product, plan);
    await incrementRunCounts(syncRun.id, { processed: 1 });
    await finishRun(syncRun.id, failed > 0 ? (succeeded > 0 ? "PARTIAL" : "FAILED") : "COMPLETED");
  } catch (error) {
    await db.syncLog.create({
      data: {
        syncRunId: syncRun.id,
        productId,
        level: "error",
        message: error instanceof Error ? error.message : "Unknown error during webhook sync",
      },
    });
    await finishRun(syncRun.id, "FAILED");
  }
}
