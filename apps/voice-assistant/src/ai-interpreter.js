import { CreateMLCEngine } from "@mlc-ai/web-llm";

const MODEL = "Qwen2.5-0.5B-Instruct-q4f16_1-MLC";

let enginePromise = null;

export async function aiSupported() {
  if (typeof navigator === "undefined" || !("gpu" in navigator)) return false;

  try {
    return (await navigator.gpu.requestAdapter()) !== null;
  } catch {
    return false;
  }
}

export async function loadInterpreter(onProgress = () => {}) {
  if (!enginePromise) {
    enginePromise = CreateMLCEngine(MODEL, {
      initProgressCallback: (progress) => {
        onProgress(progress);
        console.log("[AI loading]", progress.text ?? progress);
      },
    }).catch((error) => {
      enginePromise = null;
      throw error;
    });
  }

  return enginePromise;
}

// Kept short on purpose: every extra token makes each answer slower.
// ai-interpreter.js
const SYSTEM_PROMPT = `Convert the question into JSON with keys "intent" (lookup, explain or other), "entity" and "property". Output only JSON.
Use lookup for a single fact about something, explain for "what is X" definitions, other for chat or anything not addressed to an assistant.

Q: When was Albert Einstein born?
{"intent":"lookup","entity":"Albert Einstein","property":"date of birth"}
Q: What is photosynthesis?
{"intent":"explain","entity":"photosynthesis","property":""}
Q: What are you doing later?
{"intent":"other","entity":"","property":""}`;


// Finds the first {...} block in the text, in case the model adds extra words.
function extractJson(text) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");

  if (start === -1 || end === -1 || end < start) {
    throw new Error("The AI did not return JSON.");
  }

  return JSON.parse(text.slice(start, end + 1));
}

export async function interpretQuestion(question) {
  const engine = await loadInterpreter();

  const response = await engine.chat.completions.create({
    messages: [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: `Q: ${question}` },
    ],
    temperature: 0,
    max_tokens: 60,
  });
  const validIntents = ["lookup", "explain", "other"];

  const content = response.choices[0].message.content;
  console.log("[AI raw output]", content);

  let result;

  try {
    result = extractJson(content);
  } catch {
    throw new Error("The AI returned invalid JSON.");
  }

  if (
    !validIntents.includes(result.intent) ||
    typeof result.entity !== "string" ||
    typeof result.property !== "string"
  ) {
    throw new Error("The AI returned an invalid query structure.");
  }

  return result;
}