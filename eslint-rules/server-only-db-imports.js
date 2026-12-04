import path from "node:path";

const LIVE_DB_ALIAS_PATTERN =
  /^~\/lib\/db(?:\/(?:index|client))?(?:\.[cm]?[jt]s)?$/u;
const LIVE_DB_PATH_SUFFIXES = [
  "/app/lib/db",
  "/app/lib/db/index",
  "/app/lib/db/client",
];

function normalize(filename) {
  const normalized = filename.split(path.sep).join("/");
  return normalized.replace(/\.[cm]?[jt]sx?$/u, "");
}

function isLiveDbImport(source, filename) {
  if (source.startsWith("~/")) {
    const normalizedAlias = path.posix.normalize(source).replace(/\/+$/u, "");
    return LIVE_DB_ALIAS_PATTERN.test(normalizedAlias);
  }
  if (!source.startsWith(".")) return false;

  const resolved = normalize(path.resolve(path.dirname(filename), source));
  return LIVE_DB_PATH_SUFFIXES.some((suffix) => resolved.endsWith(suffix));
}

function isServerFile(filename) {
  const normalized = filename.split(path.sep).join("/");
  return normalized.includes(".server.") && !normalized.includes(".client.");
}

function isDbOwnerEntryPoint(filename) {
  const normalized = filename.split(path.sep).join("/");
  return [
    "/app/lib/db/client.ts",
    "/app/lib/db/index.ts",
    "/app/lib/db/seed.ts",
  ].some((suffix) => normalized.endsWith(suffix));
}

function isDirectRouteModule(filename) {
  const normalized = filename.split(path.sep).join("/");
  if (normalized.includes(".client.")) return false;
  if (normalized.includes("/components/")) return false;
  return path.posix.dirname(normalized).endsWith("/app/routes");
}

export default {
  meta: {
    type: "problem",
    docs: {
      description: "Keep the live database client in server-owned modules",
      recommended: true,
    },
    schema: [],
    messages: {
      clientDbImport:
        "Import the live database client only from route handlers, .server files, or explicit database entrypoints.",
    },
  },
  create(context) {
    const dbImports = [];
    let exportsServerHandler = false;

    function recordLiveDbReference(node, source, kind = "value") {
      if (kind === "type") return;
      if (!isLiveDbImport(source, context.filename)) return;
      dbImports.push(node);
    }

    function referenceKind(node, declarationKind) {
      if (declarationKind === "type") return "type";
      if (
        node.specifiers?.length > 0 &&
        node.specifiers.every(
          (specifier) =>
            specifier.importKind === "type" || specifier.exportKind === "type",
        )
      ) {
        return "type";
      }
      return "value";
    }

    function importExpressionSource(node) {
      if (typeof node.source.value === "string") return node.source.value;
      if (node.source.type !== "TemplateLiteral") return null;

      let source = node.source.quasis[0]?.value.cooked ?? "";
      for (const [index, expression] of node.source.expressions.entries()) {
        if (typeof expression.value !== "string") return null;
        source += expression.value;
        source += node.source.quasis[index + 1]?.value.cooked ?? "";
      }
      return source;
    }

    return {
      ImportDeclaration(node) {
        recordLiveDbReference(
          node,
          node.source.value,
          referenceKind(node, node.importKind),
        );
      },
      ImportExpression(node) {
        const source = importExpressionSource(node);
        if (source === null) return;
        recordLiveDbReference(node, source);
      },
      ExportNamedDeclaration(node) {
        if (typeof node.source?.value === "string") {
          recordLiveDbReference(
            node,
            node.source.value,
            referenceKind(node, node.exportKind),
          );
        }
        const functionName =
          node.declaration?.type === "FunctionDeclaration"
            ? node.declaration.id?.name
            : null;
        if (functionName === "loader" || functionName === "action") {
          exportsServerHandler = true;
        }
        if (
          node.declaration?.type === "VariableDeclaration" &&
          node.declaration.declarations.some(
            (declaration) =>
              declaration.id.type === "Identifier" &&
              (declaration.id.name === "loader" ||
                declaration.id.name === "action"),
          )
        ) {
          exportsServerHandler = true;
        }
        for (const specifier of node.specifiers) {
          if (node.exportKind === "type" || specifier.exportKind === "type") {
            continue;
          }
          const exportedName = specifier.exported.name;
          if (exportedName === "loader" || exportedName === "action") {
            exportsServerHandler = true;
          }
        }
      },
      ExportAllDeclaration(node) {
        recordLiveDbReference(node, node.source.value, node.exportKind);
      },
      "Program:exit"() {
        const isOwner =
          isServerFile(context.filename) ||
          isDbOwnerEntryPoint(context.filename) ||
          (isDirectRouteModule(context.filename) && exportsServerHandler);
        if (isOwner) return;

        for (const node of dbImports) {
          context.report({ node, messageId: "clientDbImport" });
        }
      },
    };
  },
};
