function createParserLoader(importParser = () => import("@lumine-code/bibtex-parse")) {
  let pending;
  return function loadParser() {
    pending ||= Promise.resolve()
      .then(importParser)
      .then((namespace) => (namespace.default ?? namespace).parse)
      .catch((error) => {
        pending = null;
        throw error;
      });
    return pending;
  };
}

// Avoid worker startup for small lists. Bound the number of stat calls too,
// and leave missing/unreadable file reporting to the normal read operation.
async function index(paths, allowDuplicate, signal) {
  if (!paths.length) return { items: [], errors: [], fileDiagnosticReports: [] };
  if (paths.length <= 8) {
    const { stat } = require("node:fs/promises");
    const sizes = await Promise.all(
      paths.map((file) =>
        stat(file).then(
          (info) => info.size,
          () => 0,
        ),
      ),
    );
    signal.throwIfAborted();
    if (sizes.reduce((sum, size) => sum + size, 0) < 64 * 1024) {
      const parse = await module.exports.loadParser();
      signal.throwIfAborted();
      return require("./bibliography").indexEntries(paths, allowDuplicate, parse, signal);
    }
  }
  return indexInWorker(paths, allowDuplicate, signal);
}

async function indexInWorker(paths, allowDuplicate, signal) {
  const entry = require.resolve("./bibliography");
  const source = `require(${JSON.stringify(entry)}).connect(self);`;
  const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
  let worker, cancel;
  try {
    // eslint-disable-next-line n/no-unsupported-features/node-builtins -- Chromium Worker in Electron.
    worker = new globalThis.Worker(url);
    return await new Promise((resolve, reject) => {
      const items = [];
      cancel = () => reject(signal.reason);
      signal.addEventListener("abort", cancel, { once: true });
      worker.onerror = (event) => {
        event.preventDefault();
        reject(new Error(event.message || "Bibliography worker failed"));
      };
      worker.onmessageerror = () => reject(new Error("Cannot read bibliography worker result"));
      worker.onmessage = ({ data }) => {
        if (data.batch) {
          for (const item of data.batch) items.push(item);
          worker.postMessage(null);
        } else if (data.failure != null) {
          reject(new Error(data.failure));
        } else {
          resolve({
            items,
            errors: data.errors,
            fileDiagnosticReports: data.fileDiagnosticReports,
          });
        }
      };
      worker.postMessage({ paths, allowDuplicate });
    });
  } finally {
    if (cancel) signal.removeEventListener("abort", cancel);
    worker?.terminate();
    URL.revokeObjectURL(url);
  }
}

module.exports = { createParserLoader, loadParser: createParserLoader(), index };
