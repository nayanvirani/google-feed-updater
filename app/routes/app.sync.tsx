import { useEffect } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, useLoaderData, useNavigation, useRevalidator } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { runFullSync } from "../lib/sync-runner.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const [mappingCount, runs] = await Promise.all([
    db.fieldMapping.count({ where: { shop } }),
    db.syncRun.findMany({ where: { shop }, orderBy: { startedAt: "desc" }, take: 20 }),
  ]);

  return { mappingCount, runs };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const syncRun = await db.syncRun.create({
    data: { shop, status: "PENDING", triggeredBy: "manual" },
  });

  // Fire-and-forget: this relies on the Node process staying alive after the response is
  // sent (true for `shopify app dev` / `react-router-serve`, not for a serverless/edge
  // target) so the sync keeps running while the client polls for progress below. See the
  // "Phase 2" note in sync-runner.server.ts if this app ever needs to move off that model.
  void runFullSync(admin, shop, syncRun.id).catch((error) => {
    console.error("Sync run failed unexpectedly", error);
  });

  return { startedRunId: syncRun.id };
};

export default function Sync() {
  const { mappingCount, runs } = useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const revalidator = useRevalidator();
  const isStarting = navigation.state === "submitting";

  const hasActiveRun = runs.some((r) => r.status === "PENDING" || r.status === "RUNNING");

  useEffect(() => {
    if (!hasActiveRun) return;
    const interval = setInterval(() => revalidator.revalidate(), 2000);
    return () => clearInterval(interval);
  }, [hasActiveRun, revalidator]);

  return (
    <s-page heading="Sync">
      <s-section heading="Apply your field mappings">
        <s-paragraph>
          Writes your saved mappings into mm-google-shopping metafields across your
          catalog. Products also stay in sync automatically as they&apos;re created or
          updated, via webhook.
        </s-paragraph>

        {mappingCount === 0 ? (
          <s-banner tone="info" heading="No mappings saved yet">
            <s-paragraph>
              <s-link href="/app/mappings">Set up field mappings</s-link> before running a
              sync — there&apos;s nothing to apply otherwise.
            </s-paragraph>
          </s-banner>
        ) : (
          <Form method="post">
            <s-button
              type="submit"
              variant="primary"
              {...(isStarting || hasActiveRun ? { loading: true, disabled: true } : {})}
            >
              {hasActiveRun ? "Sync running…" : "Run sync now"}
            </s-button>
          </Form>
        )}
      </s-section>

      <s-section heading="History">
        {runs.length === 0 ? (
          <s-paragraph>No sync runs yet.</s-paragraph>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header>Started</s-table-header>
              <s-table-header>Trigger</s-table-header>
              <s-table-header>Status</s-table-header>
              <s-table-header>Processed</s-table-header>
              <s-table-header>Succeeded</s-table-header>
              <s-table-header>Failed</s-table-header>
              <s-table-header>Details</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {runs.map((run) => (
                <s-table-row key={run.id}>
                  <s-table-cell>{new Date(run.startedAt).toLocaleString()}</s-table-cell>
                  <s-table-cell>{run.triggeredBy}</s-table-cell>
                  <s-table-cell>
                    <s-badge tone={statusTone(run.status)}>{run.status}</s-badge>
                  </s-table-cell>
                  <s-table-cell>{run.processed}</s-table-cell>
                  <s-table-cell>{run.succeeded}</s-table-cell>
                  <s-table-cell>{run.failed}</s-table-cell>
                  <s-table-cell>
                    <s-link href={`/app/sync/${run.id}`}>View</s-link>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>
    </s-page>
  );
}

function statusTone(status: string): "success" | "critical" | "warning" | "info" | "neutral" {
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
