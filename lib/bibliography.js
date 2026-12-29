const fsp = require("node:fs/promises");

// Each file is a complete BibTeX document. Macros, inheritance and diagnostic
// locations must be resolved before filtering or batching citation rows.
async function indexEntries(paths, allowDuplicate, parseBibTeX, signal) {
  const items = [];
  const errors = [];
  const keys = allowDuplicate ? null : new Set();
  const itemIds = allowDuplicate ? new Map() : null;
  const fileDiagnosticReports = [];
  for (const fPath of paths) {
    signal?.throwIfAborted();
    try {
      const text = await fsp.readFile(fPath, { encoding: "utf8", signal });
      signal?.throwIfAborted();
      const document = parseBibTeX(text, { sourceName: fPath });
      const { byEntry, fileDiagnostics } = partitionDiagnostics(
        document.entries,
        document.diagnostics,
      );
      for (const entry of document.entries) {
        const diagnostics = byEntry.get(entry) ?? [];
        if (entry.entryType === "xdata" || keys?.has(entry.key)) {
          for (const diagnostic of diagnostics) fileDiagnostics.push(diagnostic);
          continue;
        }
        keys?.add(entry.key);
        const { description, searchDetails } = describeEntry(entry);
        const identity = `${entry.key}\0${fPath}`;
        const duplicateIndex = itemIds?.get(identity) ?? 0;
        itemIds?.set(identity, duplicateIndex + 1);
        const item = {
          id: `${identity}\0${duplicateIndex}`,
          key: entry.key,
          description,
          type: entry.entryType,
          // Keep the visible segments first so match indices still line up
          // with renderItem. Non-summary metadata follows as hidden search
          // text, retaining searches by DOI, ISBN, annotation, and the like.
          text: `${entry.key} ${description} @${entry.entryType}${
            searchDetails ? ` ${searchDetails}` : ""
          }`,
          fPath,
          diagnostics,
        };
        const title = mathTitle(entry);
        if (title) item.mathTitle = title;
        items.push(item);
      }
      if (fileDiagnostics.length > 0) {
        const first = fileDiagnostics.reduce((earliest, issue) =>
          issue.location.start.offset < earliest.location.start.offset ? issue : earliest,
        );
        fileDiagnosticReports.push({
          fPath,
          count: fileDiagnostics.length,
          first,
        });
      }
    } catch (err) {
      signal?.throwIfAborted();
      errors.push({ fPath, error: { code: err.code, message: err.message } });
    }
  }
  return { items, errors, fileDiagnosticReports };
}

// Decoded values already have the TeX delimiters and grouping removed. Keep
// the last literal title separately, without changing any search offsets.
function mathTitle(entry) {
  const field = entry.fields?.findLast((field) => field.normalizedName === "title");
  if (field?.expression?.type !== "literal") return;
  const title = field.expression.value;
  if (title.length > 4096 || !/[\\$]/.test(title)) return;
  let dollar = -1;
  for (let i = 0; i < title.length; i++) {
    if (title[i] === "\\") {
      const next = title[++i];
      if (next === "(" || next === "[") return title;
    } else if (title[i] === "$") {
      if (dollar >= 0 && !/\s/.test(title[i - 1]) && !/\d/.test(title[i + 1])) return title;
      dollar = i;
    }
  }
}

function describeEntry(entry) {
  const fields = Object.entries(entry.values)
    .filter(([, value]) => value != null)
    .map(([name, value]) => ({ name: name.toUpperCase(), value: normalizeText(value) }))
    .filter(({ value }) => value.length > 0);
  const fieldsByName = new Map(fields.map((field) => [field.name, field]));
  const summaryFields = [];
  const summaryNames = new Set();
  const summaryValues = new Set();
  const creator = fieldsByName.get("AUTHOR") ?? fieldsByName.get("EDITOR");
  const title = fieldsByName.get("TITLE");
  const subtitle = fieldsByName.get("SUBTITLE");
  const date = fieldsByName.get("DATE") ?? fieldsByName.get("YEAR");
  const addSummary = (value, names) => {
    for (const name of names) summaryNames.add(name);
    if (!value || summaryValues.has(value)) return;
    summaryFields.push(value);
    summaryValues.add(value);
  };

  addSummary(creator?.value, creator ? [creator.name] : []);
  addSummary(
    title && subtitle ? `${title.value}: ${subtitle.value}` : (title?.value ?? subtitle?.value),
    [title?.name, subtitle?.name].filter(Boolean),
  );
  addSummary(date?.value, date ? [date.name] : []);

  return {
    description: summaryFields.join(" • "),
    searchDetails: fields
      .filter((field) => !summaryNames.has(field.name))
      .map((field) => field.value)
      .join(" "),
  };
}

function partitionDiagnostics(entries, diagnostics) {
  const byEntry = new Map();
  const fileDiagnostics = [];
  let entryIndex = 0;

  for (const diagnostic of diagnostics) {
    const startOffset = diagnostic.location.start.offset;
    while (entryIndex < entries.length && entries[entryIndex].location.end.offset <= startOffset) {
      entryIndex += 1;
    }
    const entry = entries[entryIndex];
    if (
      entry &&
      entry.location.start.offset <= startOffset &&
      diagnostic.location.end.offset <= entry.location.end.offset
    ) {
      let entryDiagnostics = byEntry.get(entry);
      if (!entryDiagnostics) {
        entryDiagnostics = [];
        byEntry.set(entry, entryDiagnostics);
      }
      entryDiagnostics.push(diagnostic);
    } else {
      fileDiagnostics.push(diagnostic);
    }
  }

  return { byEntry, fileDiagnostics };
}

function normalizeText(text) {
  return String(text).trim().replace(/\s+/g, " ");
}

// Electron enables Node integration in Chromium workers. Keep only one batch
// in transit and let the host publish the entire snapshot in a single update.
function connect(scope) {
  scope.onmessage = async ({ data: { paths, allowDuplicate } }) => {
    try {
      const { parse } = require("@lumine-code/bibtex-parse");
      const { items, errors, fileDiagnosticReports } = await indexEntries(
        paths,
        allowDuplicate,
        parse,
      );
      const batchSize = 1024;
      for (let i = 0; i < items.length; i += batchSize) {
        await new Promise((resolve) => {
          scope.onmessage = resolve;
          scope.postMessage({ batch: items.slice(i, i + batchSize) });
        });
      }
      scope.postMessage({ errors, fileDiagnosticReports });
    } catch (error) {
      scope.postMessage({ failure: error.message });
    }
  };
}

module.exports = { indexEntries, connect };
