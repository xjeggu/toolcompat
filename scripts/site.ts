import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { Target } from "../src/types.ts";

interface ProbeResult {
  status: "accepted" | "rejected" | "unavailable";
  httpStatus: number;
  error?: string;
}

interface TargetResult {
  model: string;
  changes: number;
  before: ProbeResult;
  after: ProbeResult;
}

interface MatrixRow {
  id: string;
  title: string;
  description: string;
  results: Record<Target, TargetResult>;
}

interface Matrix {
  generatedAt: string;
  models: Record<Target, string>;
  targets: Target[];
  rows: MatrixRow[];
}

const PROVIDER_NAMES: Record<Target, string> = {
  "openai-strict": "OpenAI strict",
  gemini: "Gemini",
  anthropic: "Anthropic strict",
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function badge(kind: "ok" | "bad" | "muted", mark: string, label: string): string {
  return `<span class="badge ${kind}">${mark} ${escapeHtml(label)}</span>`;
}

function renderProbe(label: string, result: ProbeResult, openError: boolean): string {
  const parts: string[] = [];
  if (result.status === "accepted") {
    parts.push(`<div class="line">${badge("ok", "&#10003;", `${label} accepted`)}</div>`);
  } else if (result.status === "rejected") {
    parts.push(`<div class="line">${badge("bad", "&#10007;", `${label} rejected`)}</div>`);
  } else {
    parts.push(`<div class="line">${badge("muted", "?", `${label} not verified`)}</div>`);
  }
  if (result.error && result.status !== "accepted") {
    const open = openError ? " open" : "";
    parts.push(
      `<details${open}><summary>${result.status === "unavailable" ? "provider error" : "error"}</summary><code>${escapeHtml(result.error)}</code></details>`,
    );
  }
  return parts.join("");
}

function renderCell(result: TargetResult): string {
  const parts = [
    renderProbe("original", result.before, false),
    renderProbe("converted", result.after, result.after.status === "rejected"),
    `<div class="changes">${result.changes} change${result.changes === 1 ? "" : "s"}</div>`,
  ];
  return parts.join("");
}

function renderHtml(matrix: Matrix): string {
  const headerCells = matrix.targets
    .map(
      (target) =>
        `<th>${escapeHtml(PROVIDER_NAMES[target])}<br><span class="model">${escapeHtml(matrix.models[target])}</span></th>`,
    )
    .join("\n        ");

  const bodyRows = matrix.rows
    .map((row) => {
      const cells = matrix.targets
        .map((target) => `<td>${renderCell(row.results[target])}</td>`)
        .join("\n        ");
      return `<tr>
        <td class="schema">
          <strong>${escapeHtml(row.title)}</strong>
          <div class="muted">${escapeHtml(row.description)}</div>
        </td>
        ${cells}
      </tr>`;
    })
    .join("\n      ");

  const generated = escapeHtml(matrix.generatedAt);
  let acceptedAfter = 0;
  let unavailable = 0;
  for (const row of matrix.rows) {
    for (const target of matrix.targets) {
      const status = row.results[target].after.status;
      if (status === "accepted") {
        acceptedAfter++;
      } else if (status === "unavailable") {
        unavailable++;
      }
    }
  }
  const total = matrix.rows.length * matrix.targets.length;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>toolcompat compatibility matrix</title>
  <style>
    :root { color-scheme: light dark; --fg: #1b1f24; --muted: #59636e; --bg: #ffffff; --line: #d0d7de; --ok: #1a7f37; --ok-bg: #dafbe1; --bad: #cf222e; --bad-bg: #ffebe9; --head: #f6f8fa; }
    @media (prefers-color-scheme: dark) {
      :root { --fg: #e6edf3; --muted: #8b949e; --bg: #0d1117; --line: #30363d; --ok: #3fb950; --ok-bg: #12261e; --bad: #f85149; --bad-bg: #2d1214; --head: #161b22; }
    }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 2rem 1rem; font: 15px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: var(--fg); background: var(--bg); }
    main { max-width: 1100px; margin: 0 auto; }
    h1 { margin: 0 0 0.25rem; font-size: 1.8rem; }
    p.lead { margin: 0 0 1rem; color: var(--muted); max-width: 70ch; }
    .meta { color: var(--muted); font-size: 0.85rem; margin-bottom: 1.5rem; }
    .table-wrap { overflow-x: auto; border: 1px solid var(--line); border-radius: 8px; }
    table { width: 100%; border-collapse: collapse; min-width: 720px; }
    th, td { padding: 0.7rem 0.8rem; text-align: left; vertical-align: top; border-bottom: 1px solid var(--line); }
    thead th { background: var(--head); font-size: 0.95rem; }
    tbody tr:last-child td { border-bottom: none; }
    th .model { font-weight: 400; color: var(--muted); font-size: 0.75rem; }
    td.schema { width: 26%; }
    td.schema .muted, .muted { color: var(--muted); font-size: 0.85rem; }
    .line { margin-bottom: 0.3rem; }
    .badge { display: inline-block; padding: 0.05rem 0.45rem; border-radius: 999px; font-size: 0.8rem; font-weight: 600; white-space: nowrap; }
    .badge.ok { color: var(--ok); background: var(--ok-bg); }
    .badge.bad { color: var(--bad); background: var(--bad-bg); }
    .badge.muted { color: var(--muted); background: var(--head); border: 1px solid var(--line); }
    details { margin: 0.25rem 0 0.35rem; font-size: 0.78rem; }
    summary { cursor: pointer; color: var(--muted); }
    details code { display: block; margin-top: 0.25rem; white-space: pre-wrap; word-break: break-word; font-size: 0.75rem; color: var(--muted); }
    .changes { margin-top: 0.3rem; color: var(--muted); font-size: 0.8rem; }
    footer { margin-top: 1.5rem; color: var(--muted); font-size: 0.85rem; }
    a { color: inherit; }
  </style>
</head>
<body>
  <main>
    <h1>toolcompat compatibility matrix</h1>
    <p class="lead">Each schema from the corpus is sent to the real provider APIs twice: as written in the original schema and after toolcompat converts it for the target. A check mark means the API accepted the tool definition for a forced tool call. Every result comes from a live request.</p>
    <div class="meta">${acceptedAfter} of ${total} converted schemas accepted${unavailable > 0 ? ` &middot; ${unavailable} not verified` : ""} &middot; generated ${generated}</div>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Schema</th>
        ${headerCells}
          </tr>
        </thead>
        <tbody>
      ${bodyRows}
        </tbody>
      </table>
    </div>
    <footer>Generated by <a href="https://github.com/xjeggu/toolcompat">toolcompat</a> against the live APIs.</footer>
  </main>
</body>
</html>
`;
}

function main(): void {
  const matrix = JSON.parse(readFileSync("site/matrix.json", "utf8")) as Matrix;
  mkdirSync("site", { recursive: true });
  writeFileSync("site/index.html", renderHtml(matrix));
  console.log(`Wrote site/index.html (${matrix.rows.length} schemas).`);
}

main();
