import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { runProductSync } from "../lib/sync-runner.server";

// Applies existing mappings to newly created products. Registered in shopify.app.toml
// under webhooks.subscriptions.
export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session, payload, shop, topic } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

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
