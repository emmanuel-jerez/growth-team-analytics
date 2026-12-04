import { createHash } from "node:crypto";

const prohibitedPathPrefixes = [".claude", "agent-definitions"];

function isProhibitedPath(filename) {
  return prohibitedPathPrefixes.some(
    (prefix) => filename === prefix || filename.startsWith(`${prefix}/`),
  );
}

function assertPathAllowed(filename, caseId) {
  if (isProhibitedPath(filename)) {
    throw new Error(`${caseId} targets prohibited ecosystem path ${filename}`);
  }
}

export function assertPatchTargetsAllowed(patchContents, caseId) {
  let diffHeaders = 0;
  let oldFileMarkers = 0;
  let newFileMarkers = 0;

  for (const line of patchContents.split(/\r?\n/u)) {
    if (line.startsWith("diff --git ")) {
      const match = /^diff --git a\/(\S+) b\/(\S+)$/u.exec(line);
      if (match === null) {
        throw new Error(`${caseId} has an unsupported patch target header`);
      }
      diffHeaders += 1;
      for (const filename of match.slice(1)) {
        assertPathAllowed(filename, caseId);
      }
    }

    const markerMatch = /^(--- a\/|\+\+\+ b\/)(\S+)$/u.exec(line);
    if (markerMatch !== null) {
      if (markerMatch[1] === "--- a/") oldFileMarkers += 1;
      else newFileMarkers += 1;
      assertPathAllowed(markerMatch[2], caseId);
    } else if (line === "--- /dev/null") {
      oldFileMarkers += 1;
    } else if (line === "+++ /dev/null") {
      newFileMarkers += 1;
    } else if (line.startsWith("--- ") || line.startsWith("+++ ")) {
      throw new Error(`${caseId} has an unsupported patch file marker`);
    }
  }

  if (diffHeaders === 0) {
    throw new Error(`${caseId} must use supported diff --git headers`);
  }
  if (oldFileMarkers !== diffHeaders || newFileMarkers !== diffHeaders) {
    throw new Error(
      `${caseId} must have one old and new file marker per diff header`,
    );
  }
}

export function contentSha256(content) {
  return createHash("sha256").update(content).digest("hex");
}

export function selectEvaluationRepositoryTree({
  baselineAvailable,
  isShallow,
  mode,
  repositoryBaseline,
}) {
  if (baselineAvailable) {
    return { fallback: false, tree: repositoryBaseline };
  }
  if (!isShallow) {
    throw new Error(
      `repository baseline ${repositoryBaseline} is unavailable in a full Git checkout`,
    );
  }
  if (mode !== "check") {
    throw new Error(
      `live evaluation requires repository baseline ${repositoryBaseline}; fetch full Git history before running it`,
    );
  }
  return { fallback: true, tree: "HEAD" };
}
