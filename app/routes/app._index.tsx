import type { HeadersFunction, LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { GOOGLE_SHOPPING_FIELDS } from "../lib/google-shopping-fields";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const [mappedCount, lastRun] = await Promise.all([
    db.fieldMapping.count({ where: { shop } }),
    db.syncRun.findFirst({ where: { shop }, orderBy: { startedAt: "desc" } }),
  ]);

  return { mappedCount, totalGoogleFields: GOOGLE_SHOPPING_FIELDS.length, lastRun };
};

export default function Index() {
  const { mappedCount, totalGoogleFields, lastRun } = useLoaderData<typeof loader>();

  return (
    <s-page heading="Google Shopping field mapper">
      <s-section heading="Overview">
        <s-paragraph>
          Map your product data and metafields to the Google Shopping attributes that the
          Google &amp; YouTube sales channel reads from the{" "}
          <s-text type="strong">mm-google-shopping</s-text> metafield namespace. Core
          required fields are already handled by that channel — this app fills in the
          rest.
        </s-paragraph>
        <s-stack direction="inline" gap="large">
          <s-badge tone={mappedCount > 0 ? "success" : "neutral"}>
            {mappedCount} / {totalGoogleFields} fields mapped
          </s-badge>
          {lastRun && (
            <s-badge tone={lastRunTone(lastRun.status)}>
              Last sync: {lastRun.status} ({new Date(lastRun.startedAt).toLocaleString()})
            </s-badge>
          )}
        </s-stack>
      </s-section>

      <s-section heading="Get started">
        <s-stack direction="inline" gap="base">
          <s-button href="/app/mappings" variant="primary">
            Edit field mappings
          </s-button>
          <s-button href="/app/sync">Go to sync</s-button>
        </s-stack>
      </s-section>

      <s-section slot="aside" heading="How it works">
        <s-unordered-list>
          <s-list-item>Map each Google field to a product field or metafield.</s-list-item>
          <s-list-item>Run a sync to apply mappings across your catalog.</s-list-item>
          <s-list-item>
            Future product edits stay in sync automatically via webhook.
          </s-list-item>
        </s-unordered-list>
      </s-section>
    </s-page>
  );
}

function lastRunTone(status: string): "success" | "critical" | "warning" | "info" | "neutral" {
  switch (status) {
    case "COMPLETED":
      return "success";
    case "FAILED":
      return "critical";
    case "PARTIAL":
      return "warning";
    case "RUNNING":
    case "PENDING":
      return "info";
    default:
      return "neutral";
  }
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
