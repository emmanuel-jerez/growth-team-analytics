import { readFileSync } from "node:fs";
import { stdout } from "node:process";

const MANIFEST_PATH = ".vercel/react-router-build-result.json";
const EXPECTED_CRON_CONFIGS = [
  { routeId: "routes/api.cron.amazon-ingest", maxDuration: 1800 },
  {
    routeId: "routes/api.cron.attribution-products-ingest",
    maxDuration: 300,
  },
  { routeId: "routes/api.cron.attribution-ingest", maxDuration: 300 },
  { routeId: "routes/api.meta-token-health", maxDuration: 60 },
  { routeId: "routes/api.cron.meta-url-spend-ingest", maxDuration: 300 },
  { routeId: "routes/api.cron.northbeam-ingest", maxDuration: 900 },
  { routeId: "routes/api.cron.intelligems-sync", maxDuration: 1800 },
];

function readManifest() {
  try {
    return JSON.parse(readFileSync(MANIFEST_PATH, "utf8"));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Unable to read ${MANIFEST_PATH}. Run \`pnpm build\` before this check. ${message}`,
      { cause: error },
    );
  }
}

function assertObject(value, label) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`${label} must be an object.`);
  }
  return value;
}

function getProperty(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key)
    ? object[key]
    : undefined;
}

function assertCronConfig(routeBundles, serverBundles, expected) {
  const bundleId = getProperty(routeBundles, expected.routeId);
  if (typeof bundleId !== "string") {
    throw new Error(`${expected.routeId} is not mapped to a server bundle.`);
  }
  const bundle = assertObject(
    getProperty(serverBundles, bundleId),
    `serverBundles.${bundleId}`,
  );
  const config = assertObject(
    getProperty(bundle, "config"),
    `serverBundles.${bundleId}.config`,
  );
  const maxDuration = getProperty(config, "maxDuration");
  if (maxDuration !== expected.maxDuration) {
    throw new Error(
      `${expected.routeId} expected maxDuration=${expected.maxDuration}, got ${String(maxDuration)}.`,
    );
  }
  return `${expected.routeId} -> ${bundleId} maxDuration=${expected.maxDuration}`;
}

function main() {
  const manifest = assertObject(readManifest(), "React Router build result");
  const buildManifest = assertObject(
    getProperty(manifest, "buildManifest"),
    "buildManifest",
  );
  const routeBundles = assertObject(
    getProperty(buildManifest, "routeIdToServerBundleId"),
    "buildManifest.routeIdToServerBundleId",
  );
  const serverBundles = assertObject(
    getProperty(buildManifest, "serverBundles"),
    "buildManifest.serverBundles",
  );

  for (const expected of EXPECTED_CRON_CONFIGS) {
    const result = assertCronConfig(routeBundles, serverBundles, expected);
    stdout.write(`${result}\n`);
  }
}

main();
