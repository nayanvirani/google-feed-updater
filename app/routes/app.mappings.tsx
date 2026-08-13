import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData, useNavigation } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import {
  GOOGLE_MEDIA_FIELDS,
  GOOGLE_SHOPPING_FIELDS,
  GOOGLE_SHOPPING_NAMESPACE,
  MEDIA_NAMESPACE,
  PRODUCT_FIELDS,
} from "../lib/google-shopping-fields";
import {
  METAFIELD_DEFINITIONS_QUERY,
  type MetafieldDefinitionNode,
  type MetafieldDefinitionsResponse,
} from "../lib/queries/metafield-definitions.server";

const NONE = "NONE";

type SourcePrefix = "PRODUCT_FIELD" | "PRODUCT_METAFIELD" | "VARIANT_METAFIELD";

function encodeSource(sourceType: SourcePrefix, key: string, namespace?: string | null) {
  return sourceType === "PRODUCT_FIELD" ? `PRODUCT_FIELD:${key}` : `${sourceType}:${namespace}.${key}`;
}

function decodeSource(value: string) {
  if (!value || value === NONE) return null;
  if (value.startsWith("PRODUCT_FIELD:")) {
    return { sourceType: "PRODUCT_FIELD" as const, sourceKey: value.slice("PRODUCT_FIELD:".length), sourceNamespace: null };
  }
  for (const prefix of ["PRODUCT_METAFIELD:", "VARIANT_METAFIELD:"] as const) {
    if (value.startsWith(prefix)) {
      const rest = value.slice(prefix.length);
      const dot = rest.indexOf(".");
      if (dot === -1) return null;
      return {
        sourceType: prefix.slice(0, -1) as "PRODUCT_METAFIELD" | "VARIANT_METAFIELD",
        sourceNamespace: rest.slice(0, dot),
        sourceKey: rest.slice(dot + 1),
      };
    }
  }
  return null;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const [definitionsResponse, mappings] = await Promise.all([
    admin.graphql(METAFIELD_DEFINITIONS_QUERY, { variables: { first: 100 } }),
    db.fieldMapping.findMany({ where: { shop } }),
  ]);

  const definitionsJson = (await definitionsResponse.json()) as MetafieldDefinitionsResponse;
  const productDefs = definitionsJson.data?.productDefs.nodes ?? [];
  const variantDefs = definitionsJson.data?.variantDefs.nodes ?? [];

  const notReserved = (d: MetafieldDefinitionNode) => d.namespace !== GOOGLE_SHOPPING_NAMESPACE;
  const productMetafields = productDefs.filter(notReserved);
  const variantMetafields = variantDefs.filter(notReserved);
  const productFileRefs = productMetafields.filter((d) => d.type.name === "file_reference");
  const variantFileRefs = variantMetafields.filter((d) => d.type.name === "file_reference");
  const productFileListRefs = productMetafields.filter((d) => d.type.name === "list.file_reference");

  // Reconcile our hardcoded field list against what Shopify actually created on this shop,
  // per the "needs live verification" note in google-shopping-fields.ts. Variant-scoped
  // reserved definitions count too, since GMC treats each variant as its own item.
  const liveGoogleDefs = [...productDefs, ...variantDefs].filter((d) => d.namespace === GOOGLE_SHOPPING_NAMESPACE);
  const knownKeys = new Set(GOOGLE_SHOPPING_FIELDS.map((f) => f.key));
  const unknownLiveFields: MetafieldDefinitionNode[] = liveGoogleDefs.filter((d) => !knownKeys.has(d.key));
  const typeMismatches = liveGoogleDefs
    .filter((d) => knownKeys.has(d.key))
    .filter((d) => {
      const expected = GOOGLE_SHOPPING_FIELDS.find((f) => f.key === d.key);
      return expected && expected.metafieldType !== d.type.name;
    });

  const mappingByKey = new Map(mappings.map((m) => [`${m.googleFieldNamespace}:${m.googleFieldKey}`, m]));

  const currentValueFor = (namespace: string, key: string) => {
    const existing = mappingByKey.get(`${namespace}:${key}`);
    if (!existing) return NONE;
    return encodeSource(existing.sourceType as SourcePrefix, existing.sourceKey, existing.sourceNamespace);
  };

  return {
    productMetafields,
    variantMetafields,
    productFileRefs,
    variantFileRefs,
    productFileListRefs,
    mappings: GOOGLE_SHOPPING_FIELDS.map((field) => ({
      field,
      currentValue: currentValueFor(GOOGLE_SHOPPING_NAMESPACE, field.key),
    })),
    mediaMappings: GOOGLE_MEDIA_FIELDS.map((field) => ({
      field,
      currentValue: currentValueFor(MEDIA_NAMESPACE, field.key),
    })),
    hasGoogleChannelDefinitions: liveGoogleDefs.length > 0,
    unknownLiveFields,
    typeMismatches: typeMismatches.map((d) => ({ key: d.key, liveType: d.type.name })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const formData = await request.formData();

  const results: { key: string; ok: boolean }[] = [];
  const allFields = [
    ...GOOGLE_SHOPPING_FIELDS.map((f) => ({ key: f.key, namespace: GOOGLE_SHOPPING_NAMESPACE })),
    ...GOOGLE_MEDIA_FIELDS.map((f) => ({ key: f.key, namespace: MEDIA_NAMESPACE })),
  ];

  for (const field of allFields) {
    const raw = formData.get(`mapping_${field.key}`);
    if (typeof raw !== "string") continue;

    const decoded = decodeSource(raw);
    try {
      if (!decoded) {
        await db.fieldMapping.deleteMany({
          where: { shop, googleFieldKey: field.key, googleFieldNamespace: field.namespace },
        });
      } else {
        await db.fieldMapping.upsert({
          where: {
            shop_googleFieldKey_googleFieldNamespace: {
              shop,
              googleFieldKey: field.key,
              googleFieldNamespace: field.namespace,
            },
          },
          create: {
            shop,
            googleFieldKey: field.key,
            googleFieldNamespace: field.namespace,
            sourceType: decoded.sourceType,
            sourceKey: decoded.sourceKey,
            sourceNamespace: decoded.sourceNamespace,
          },
          update: {
            sourceType: decoded.sourceType,
            sourceKey: decoded.sourceKey,
            sourceNamespace: decoded.sourceNamespace,
          },
        });
      }
      results.push({ key: field.key, ok: true });
    } catch {
      results.push({ key: field.key, ok: false });
    }
  }

  const failed = results.filter((r) => !r.ok);
  return { saved: failed.length === 0, failedCount: failed.length };
};

export default function Mappings() {
  const {
    productMetafields,
    variantMetafields,
    productFileRefs,
    variantFileRefs,
    productFileListRefs,
    mappings,
    mediaMappings,
    hasGoogleChannelDefinitions,
    unknownLiveFields,
    typeMismatches,
  } = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const navigation = useNavigation();
  const isSaving = navigation.state === "submitting";

  return (
    <s-page heading="Field mappings">
      <s-section heading="Map Google Shopping fields to your product data">
        <s-paragraph>
          For each Google Shopping attribute, choose a source: a standard product field,
          one of your store&apos;s product metafields, or a variant metafield — since
          Google Merchant Center treats each variant as its own item, variant-sourced
          mappings write to that variant&apos;s own metafield instead of the product&apos;s.
          Saved mappings are written into the{" "}
          <s-text type="strong">mm-google-shopping</s-text> metafield namespace, which
          the Google &amp; YouTube sales channel reads automatically — nothing else to
          configure on the Google side.
        </s-paragraph>

        {!hasGoogleChannelDefinitions && (
          <s-banner tone="warning" heading="Google & YouTube channel not detected">
            <s-paragraph>
              No existing `mm-google-shopping` metafield definitions were found on this
              store. Install and set up the Google &amp; YouTube sales channel app first
              so it creates these definitions — mappings will still save, but values won&apos;t
              reach Merchant Center until that channel is connected.
            </s-paragraph>
          </s-banner>
        )}

        {unknownLiveFields.length > 0 && (
          <s-banner tone="info" heading="Additional Google fields detected">
            <s-paragraph>
              Your store has {unknownLiveFields.length} mm-google-shopping field(s) not yet
              listed here: {unknownLiveFields.map((f) => f.key).join(", ")}. These aren&apos;t
              mappable in this screen yet.
            </s-paragraph>
          </s-banner>
        )}

        {typeMismatches.length > 0 && (
          <s-banner tone="warning" heading="Field type mismatch detected">
            <s-paragraph>
              These fields have a different type on your store than expected:{" "}
              {typeMismatches.map((m) => `${m.key} (live type: ${m.liveType})`).join(", ")}.
              Mapped values may fail to save until this is reconciled.
            </s-paragraph>
          </s-banner>
        )}

        {actionData?.saved && <s-banner tone="success" heading="Mappings saved" />}
        {actionData && !actionData.saved && (
          <s-banner tone="critical" heading={`${actionData.failedCount} mapping(s) failed to save`} />
        )}

        <Form method="post">
          <s-table>
            <s-table-header-row>
              <s-table-header>Google field</s-table-header>
              <s-table-header>Source</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {mappings.map(({ field, currentValue }) => (
                <s-table-row key={field.key}>
                  <s-table-cell>
                    <s-stack direction="block" gap="small">
                      <s-text type="strong">{field.label}</s-text>
                      <s-text color="subdued">{field.description}</s-text>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <s-select
                      name={`mapping_${field.key}`}
                      label={`Source for ${field.label}`}
                      labelAccessibilityVisibility="exclusive"
                      value={currentValue}
                    >
                      <s-option value={NONE}>— No mapping —</s-option>
                      <s-option-group label="Product fields">
                        {PRODUCT_FIELDS.map((pf) => (
                          <s-option key={pf.key} value={encodeSource("PRODUCT_FIELD", pf.key)}>
                            {pf.label}
                          </s-option>
                        ))}
                      </s-option-group>
                      {productMetafields.length > 0 && (
                        <s-option-group label="Product metafields">
                          {productMetafields.map((mf) => (
                            <s-option
                              key={`p.${mf.namespace}.${mf.key}`}
                              value={encodeSource("PRODUCT_METAFIELD", mf.key, mf.namespace)}
                            >
                              {mf.name} ({mf.namespace}.{mf.key})
                            </s-option>
                          ))}
                        </s-option-group>
                      )}
                      {variantMetafields.length > 0 && (
                        <s-option-group label="Variant metafields">
                          {variantMetafields.map((mf) => (
                            <s-option
                              key={`v.${mf.namespace}.${mf.key}`}
                              value={encodeSource("VARIANT_METAFIELD", mf.key, mf.namespace)}
                            >
                              {mf.name} ({mf.namespace}.{mf.key})
                            </s-option>
                          ))}
                        </s-option-group>
                      )}
                    </s-select>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>

          <s-box paddingBlockStart="large" paddingBlockEnd="base">
            <s-heading>Images</s-heading>
            <s-paragraph>
              image_link and additional_image_link aren&apos;t metafields — Shopify&apos;s
              channel reads them from the product&apos;s actual image order. Mapping these
              reorders the product&apos;s real images (or, for a variant metafield, assigns
              that variant&apos;s own image) — the referenced image must already be one of
              this product&apos;s own images; nothing is ever uploaded or created.
            </s-paragraph>
          </s-box>

          <s-table>
            <s-table-header-row>
              <s-table-header>Google field</s-table-header>
              <s-table-header>Source</s-table-header>
            </s-table-header-row>
            <s-table-body>
              {mediaMappings.map(({ field, currentValue }) => (
                <s-table-row key={field.key}>
                  <s-table-cell>
                    <s-stack direction="block" gap="small">
                      <s-text type="strong">{field.label}</s-text>
                      <s-text color="subdued">{field.description}</s-text>
                    </s-stack>
                  </s-table-cell>
                  <s-table-cell>
                    <s-select
                      name={`mapping_${field.key}`}
                      label={`Source for ${field.label}`}
                      labelAccessibilityVisibility="exclusive"
                      value={currentValue}
                    >
                      <s-option value={NONE}>— No mapping —</s-option>
                      {field.key === "main_image" ? (
                        <>
                          {productFileRefs.length === 0 && variantFileRefs.length === 0 ? (
                            <s-option value={NONE} disabled>
                              No file-reference metafields found — create one on Products or
                              Variants first
                            </s-option>
                          ) : (
                            <>
                              {productFileRefs.length > 0 && (
                                <s-option-group label="Product metafields (image)">
                                  {productFileRefs.map((mf) => (
                                    <s-option
                                      key={`p.${mf.namespace}.${mf.key}`}
                                      value={encodeSource("PRODUCT_METAFIELD", mf.key, mf.namespace)}
                                    >
                                      {mf.name} ({mf.namespace}.{mf.key})
                                    </s-option>
                                  ))}
                                </s-option-group>
                              )}
                              {variantFileRefs.length > 0 && (
                                <s-option-group label="Variant metafields (image)">
                                  {variantFileRefs.map((mf) => (
                                    <s-option
                                      key={`v.${mf.namespace}.${mf.key}`}
                                      value={encodeSource("VARIANT_METAFIELD", mf.key, mf.namespace)}
                                    >
                                      {mf.name} ({mf.namespace}.{mf.key})
                                    </s-option>
                                  ))}
                                </s-option-group>
                              )}
                            </>
                          )}
                        </>
                      ) : productFileListRefs.length === 0 ? (
                        <s-option value={NONE} disabled>
                          No image-list metafields found — create a list of files
                          metafield on Products first
                        </s-option>
                      ) : (
                        <s-option-group label="Product metafields (image list)">
                          {productFileListRefs.map((mf) => (
                            <s-option
                              key={`p.${mf.namespace}.${mf.key}`}
                              value={encodeSource("PRODUCT_METAFIELD", mf.key, mf.namespace)}
                            >
                              {mf.name} ({mf.namespace}.{mf.key})
                            </s-option>
                          ))}
                        </s-option-group>
                      )}
                    </s-select>
                  </s-table-cell>
                </s-table-row>
              ))}
            </s-table-body>
          </s-table>

          <s-box paddingBlockStart="base">
            <s-button type="submit" variant="primary" {...(isSaving ? { loading: true } : {})}>
              Save mappings
            </s-button>
          </s-box>
        </Form>
      </s-section>

      <s-section slot="aside" heading="How this works">
        <s-paragraph>
          Saving a mapping doesn&apos;t touch your products immediately — go to{" "}
          <s-link href="/app/sync">Sync</s-link> to apply mappings across your catalog, or
          wait for the next product create/update webhook to pick it up automatically.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}
