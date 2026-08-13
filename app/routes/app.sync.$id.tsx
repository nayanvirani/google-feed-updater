import { useEffect } from "react";
import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData, useRevalidator } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;

  const run = await db.syncRun.findUnique({
    where: { id: params.id },
    include: { logs: { orderBy: { createdAt: "desc" }, take: 200 } },
  });

  // Scope to this shop — a run ID from another shop should 404, not leak data.
  if (!run || run.shop !== shop) {
    throw new Response("Sync run not found", { status: 404 });
  }

  return { run };
};

export default function SyncRunDetail() {
  const { run } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  const isActive = run.status === "PENDING" || run.status === "RUNNING";

  useEffect(() => {
    if (!isActive) return;
    const interval = setInterval(() => revalidator.revalidate(), 2000);
    return () => clearInterval(interval);
  }, [isActive, revalidator]);

  return (
    <s-page heading={`Sync run — ${new Date(run.startedAt).toLocaleString()}`}>
      <s-section heading="Summary">
        <s-stack direction="inline" gap="large">
          <s-text>Status: {run.status}</s-text>
          <s-text>Trigger: {run.triggeredBy}</s-text>
          <s-text>Processed: {run.processed}</s-text>
          <s-text>Succeeded: {run.succeeded}</s-text>
          <s-text>Failed: {run.failed}</s-text>
        </s-stack>
      </s-section>

      <s-section heading="Log">
        {run.logs.length === 0 ? (
          <s-paragraph>
            {isActive ? "Running — no log entries yet." : "No errors were logged for this run."}
          </s-paragraph>
        ) : (
          <s-table>
            <s-table-header-row>
              <s-table-header>Time</s-table-header>
              <s-table-header>Level</s-table-header>
              <s-table-header>Product</s-table-header>
              <s-table-header>Message</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {run.logs.map((log) => (
                <s-table-row key={log.id}>
                  <s-table-cell>{new Date(log.createdAt).toLocaleTimeString()}</s-table-cell>
                  <s-table-cell>
                    <s-badge tone={log.level === "error" ? "critical" : "info"}>{log.level}</s-badge>
                  </s-table-cell>
                  <s-table-cell>{log.productId}</s-table-cell>
                  <s-table-cell>{log.message}</s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>
        )}
      </s-section>

      <s-section slot="aside" heading="Navigation">
        <s-link href="/app/sync">Back to sync history</s-link>
      </s-section>
    </s-page>
  );
}
