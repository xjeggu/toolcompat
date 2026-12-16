import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { convertSchema, TARGETS } from "../src/index.ts";
import type { JsonSchema, Target } from "../src/types.ts";

interface CorpusEntry {
  id: string;
  title: string;
  description: string;
  schema: JsonSchema;
}

type ProbeStatus = "accepted" | "rejected" | "unavailable";

interface ProbeResult {
  status: ProbeStatus;
  httpStatus: number;
  error?: string;
}

interface TargetResult {
  model: string;
  changes: number;
  before: ProbeResult;
  after: ProbeResult;
}

const CONCURRENCY = 4;
const CORPUS_DIR = "corpus";
const OUTPUT_DIR = "site";

function loadEnv(): void {
  if (existsSync(".env")) {
    process.loadEnvFile(".env");
  }
}

loadEnv();

const API_KEYS: Record<Target, string | undefined> = {
  "openai-strict": process.env.OPENAI_API_KEY,
  anthropic: process.env.ANTHROPIC_API_KEY,
  gemini: process.env.GEMINI_API_KEY,
};

const MODELS: Record<Target, string> = {
  "openai-strict": process.env.OPENAI_MODEL ?? "gpt-4.1-mini",
  anthropic: process.env.ANTHROPIC_MODEL ?? "claude-haiku-4-5-20251001",
  gemini: process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite",
};

const KEY_ENV: Record<Target, string> = {
  "openai-strict": "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
};

function readCorpus(): CorpusEntry[] {
  const files = readdirSync(CORPUS_DIR)
    .filter((name) => name.endsWith(".json"))
    .sort();
  const entries: CorpusEntry[] = [];
  for (const file of files) {
    const parsed = JSON.parse(readFileSync(`${CORPUS_DIR}/${file}`, "utf8")) as CorpusEntry;
    if (
      typeof parsed.id !== "string" ||
      typeof parsed.title !== "string" ||
      typeof parsed.description !== "string" ||
      typeof parsed.schema !== "object" ||
      parsed.schema === null ||
      Array.isArray(parsed.schema)
    ) {
      throw new Error(`Invalid corpus entry in ${CORPUS_DIR}/${file}.`);
    }
    entries.push(parsed);
  }
  if (entries.length === 0) {
    throw new Error(`No corpus entries found in ${CORPUS_DIR}/.`);
  }
  return entries;
}

function extractError(target: Target, text: string): string {
  let message = text;
  try {
    const parsed = JSON.parse(text) as {
      error?: { message?: string } | string;
    };
    if (typeof parsed.error === "string") {
      message = parsed.error;
    } else if (parsed.error && typeof parsed.error.message === "string") {
      message = parsed.error.message;
    }
  } catch {
    // Keep the raw response text.
  }
  message = message.replace(/\s+/g, " ").trim();
  const key = API_KEYS[target];
  if (key) {
    message = message.replaceAll(key, "[redacted]");
  }
  return message.length > 400 ? `${message.slice(0, 400)}…` : message;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function retryDelay(attempt: number, response: Response, message: string): number {
  const retryAfter = Number(response.headers.get("retry-after"));
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(retryAfter, 90) * 1000;
  }
  const match = /retry in ([\d.]+)s/i.exec(message);
  if (match) {
    return Math.min(Number(match[1]) * 1000 + 1000, 90_000);
  }
  return Math.min(5000 * 2 ** attempt, 90_000);
}

async function post(
  target: Target,
  url: string,
  headers: Record<string, string>,
  body: unknown,
): Promise<ProbeResult> {
  const payload = JSON.stringify(body);
  const retryable = new Set([429, 500, 502, 503, 504]);
  const noCredit = /no credits|credits remaining|insufficient_quota/i;
  const maxAttempts = 5;
  let lastError = "";

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: payload,
        signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      if (attempt === maxAttempts - 1) {
        return {
          status: "unavailable",
          httpStatus: 0,
          error: `request failed: ${lastError}`,
        };
      }
      await sleep(1000 * 2 ** attempt);
      continue;
    }

    const text = await response.text();
    if (response.ok) {
      return { status: "accepted", httpStatus: response.status };
    }
    const message = extractError(target, text);
    lastError = message;

    if (response.status === 401 || response.status === 403) {
      return {
        status: "unavailable",
        httpStatus: response.status,
        error: `authentication failed; check ${KEY_ENV[target]}: ${message}`,
      };
    }
    if (response.status === 400 || response.status === 422) {
      return { status: "rejected", httpStatus: response.status, error: message };
    }
    if (response.status === 429 && noCredit.test(message)) {
      return { status: "unavailable", httpStatus: response.status, error: message };
    }
    if (retryable.has(response.status)) {
      if (attempt < maxAttempts - 1) {
        await sleep(retryDelay(attempt, response, message));
        continue;
      }
      return {
        status: "unavailable",
        httpStatus: response.status,
        error: `provider error after retries: ${message}`,
      };
    }
    throw new Error(
      `${target}: unexpected HTTP ${response.status}: ${message}`,
    );
  }
  return {
    status: "unavailable",
    httpStatus: 0,
    error: lastError || "request failed after retries",
  };
}

function probe(target: Target, schema: JsonSchema, apiKey: string): Promise<ProbeResult> {
  const toolDescription = "Probe tool used to validate a tool schema.";
  const userPrompt = "Call the probe tool with sample values.";

  if (target === "openai-strict") {
    return post(
      target,
      "https://api.openai.com/v1/chat/completions",
      { Authorization: `Bearer ${apiKey}` },
      {
        model: MODELS[target],
        messages: [{ role: "user", content: userPrompt }],
        tools: [
          {
            type: "function",
            function: {
              name: "probe",
              description: toolDescription,
              parameters: schema,
              strict: true,
            },
          },
        ],
        tool_choice: { type: "function", function: { name: "probe" } },
        max_completion_tokens: 64,
      },
    );
  }

  if (target === "anthropic") {
    return post(
      target,
      "https://api.anthropic.com/v1/messages",
      {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      {
        model: MODELS[target],
        max_tokens: 64,
        messages: [{ role: "user", content: userPrompt }],
        tools: [
          {
            name: "probe",
            description: toolDescription,
            input_schema: schema,
            strict: true,
          },
        ],
        tool_choice: { type: "tool", name: "probe" },
      },
    );
  }

  return post(
    target,
    `https://generativelanguage.googleapis.com/v1beta/models/${MODELS[target]}:generateContent`,
    { "x-goog-api-key": apiKey },
    {
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      tools: [
        {
          functionDeclarations: [
            {
              name: "probe",
              description: toolDescription,
              parameters: schema,
            },
          ],
        },
      ],
      toolConfig: {
        functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["probe"] },
      },
      generationConfig: { maxOutputTokens: 64 },
    },
  );
}

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  async function run(): Promise<void> {
    while (next < items.length) {
      const index = next++;
      results[index] = await worker(items[index]);
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => run()),
  );
  return results;
}

async function main(): Promise<void> {
  const missing = (Object.keys(API_KEYS) as Target[]).filter((target) => !API_KEYS[target]);
  if (missing.length > 0) {
    const names = missing.map((target) => KEY_ENV[target]).join(", ");
    throw new Error(`Missing API key(s): ${names}. Set them in .env or the environment.`);
  }

  const entries = readCorpus();
  const conversions = entries.map((entry) =>
    TARGETS.map((target) => {
      const result = convertSchema(entry.schema, target);
      return { target, schema: result.schema, changes: result.changes.length };
    }),
  );

  interface Task {
    row: number;
    targetIndex: number;
    variant: "before" | "after";
    schema: JsonSchema;
  }
  const tasks: Task[] = [];
  entries.forEach((entry, row) => {
    conversions[row].forEach((conversion, targetIndex) => {
      tasks.push({ row, targetIndex, variant: "before", schema: entry.schema });
      tasks.push({ row, targetIndex, variant: "after", schema: conversion.schema });
    });
  });

  const unavailable = new Map<Target, ProbeResult>();
  const results = await mapLimit(tasks, CONCURRENCY, async (task) => {
    const target = TARGETS[task.targetIndex];
    const cached = unavailable.get(target);
    if (cached) {
      return { task, probeResult: cached };
    }
    const probeResult = await probe(target, task.schema, API_KEYS[target] as string);
    if (probeResult.status === "unavailable") {
      unavailable.set(target, probeResult);
    }
    return { task, probeResult };
  });

  const rows = entries.map((entry) => ({
    id: entry.id,
    title: entry.title,
    description: entry.description,
    results: {} as Record<Target, TargetResult>,
  }));
  for (const { task, probeResult } of results) {
    const target = TARGETS[task.targetIndex];
    const row = rows[task.row];
    const conversion = conversions[task.row][task.targetIndex];
    if (!(target in row.results)) {
      row.results[target] = {
        model: MODELS[target],
        changes: conversion.changes,
        before: probeResult,
        after: probeResult,
      };
    } else if (task.variant === "before") {
      row.results[target].before = probeResult;
    } else {
      row.results[target].after = probeResult;
    }
  }

  const matrix = {
    generatedAt: new Date().toISOString(),
    models: MODELS,
    targets: TARGETS,
    rows,
  };

  mkdirSync(OUTPUT_DIR, { recursive: true });
  writeFileSync(`${OUTPUT_DIR}/matrix.json`, `${JSON.stringify(matrix, null, 2)}\n`);

  let failures = 0;
  let verified = 0;
  for (const row of rows) {
    for (const target of TARGETS) {
      const result = row.results[target];
      if (result.after.status === "unavailable") {
        console.log(`--  ${row.id}  ${target}: not verified (${result.after.error})`);
        continue;
      }
      verified++;
      const before = result.before.status;
      const after = result.after.status === "accepted" ? "accepted" : "REJECTED";
      const mark = result.after.status === "accepted" ? "ok" : "FAIL";
      if (result.after.status !== "accepted") {
        failures++;
      }
      console.log(`${mark}  ${row.id}  ${target}: before=${before}, after=${after}`);
      if (result.after.status !== "accepted" && result.after.error) {
        console.log(`      ${result.after.error}`);
      }
    }
  }

  for (const [target, result] of unavailable) {
    console.log(`\nSkipped ${target}: ${result.error}`);
  }
  console.log(`\nWrote ${OUTPUT_DIR}/matrix.json (${rows.length} schemas, ${TARGETS.length} targets).`);
  if (failures > 0) {
    console.error(`${failures} converted schema(s) were rejected by the real API.`);
    process.exitCode = 1;
  } else if (verified === 0) {
    console.error("No provider was reachable, so nothing was verified.");
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
