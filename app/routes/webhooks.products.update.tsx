import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { runProductSync } from "../lib/sync-runner.server";

// Keeps mm-google-shopping metafields fresh as products are edited, without requiring a
// full manual sync. Registered in shopify.app.toml under webhooks.subscriptions.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session, payload, shop, topic } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

  // Webhooks can fire after an app is uninstalled — nothing to do without a session/admin.
  if (!session || !admin) {
    return new Response();
  }

  const productId = payload.admin_graphql_api_id as string | undefined;
  if (!productId) {
    return new Response();
  }

  await runProductSync(admin, shop, productId);

  return new Response();
};
