/**
 * The two LLM roles from PLAN.md's 9-step sequence, both routed through
 * the on-chain `llm-proxy` artefact (a generic {apiUrl, apiKey, body}
 * pass-through -- see palliora-workbench-artefacts/artefacts/llm-proxy/
 * main.sh) rather than a direct fetch() to OpenRouter, so every LLM call
 * is itself a guardian-executed, on-chain compute agreement:
 *
 * - "gateway" model (settings.gatewayModel): classification/extraction only,
 *   turning a tool-call request or assembled context into the structured
 *   facts checkpoint1.rego/checkpoint2.rego's policies actually evaluate.
 *   It never decides allow/deny/trim itself -- ported from v1 PoC's
 *   src/engine/factExtraction.ts, same prompts, same company-context
 *   system text, same JSON-mode-with-one-retry pattern.
 * - "external" model (settings.externalModel): the actual requested work --
 *   deciding what tool calls it needs, and producing the final answer
 *   from whatever data survived both checkpoints. Ported from v1 PoC's
 *   src/extLlmProxy.ts, same prompts, same tool schemas.
 *
 * Every exported function takes an optional `onStep` callback (same
 * convention as computeCall.ts's onProgress), fired once per underlying
 * callArtefact call with its real chain evidence -- the dispatcher uses
 * this to enrich provenance, since the decoded return value alone has no
 * agreementId/block/txHash attached.
 */
import { callArtefact } from "./computeCall.js";
import { loadSettings } from "../settings.js";
import { TOOL_SCHEMAS } from "../tools/schemas.js";
import type { KeyringPair } from "@palliora.org/chainsdk";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface ChainStepInfo {
  agreementId: string;
  submitBlock: number;
  submitTxHash: string;
}

export type OnStepFn = (step: ChainStepInfo) => void;

async function llmProxyCall(signer: KeyringPair, encAccount: KeyringPair, guardian: string, body: Record<string, unknown>, onStep?: OnStepFn): Promise<any> {
  const settings = loadSettings();
  const payload = JSON.stringify({ apiUrl: settings.openRouterApiUrl, apiKey: settings.openRouterApiKey, body });
  const result = await callArtefact(signer, encAccount, guardian, "llm-proxy", payload);
  onStep?.({ agreementId: result.agreementId, submitBlock: result.submitBlock, submitTxHash: result.submitTxHash });
  const data = JSON.parse(result.content);
  if (data?.error) throw new Error(`llm-proxy artefact error: ${data.error}`);
  return data;
}

async function chatCompletion(signer: KeyringPair, encAccount: KeyringPair, guardian: string, model: string, messages: ChatMessage[], opts: { jsonMode?: boolean } = {}, onStep?: OnStepFn): Promise<string> {
  const body: Record<string, unknown> = { model, messages, stream: false };
  if (opts.jsonMode) body.response_format = { type: "json_object" };

  const data = await llmProxyCall(signer, encAccount, guardian, body, onStep);
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error(`OpenRouter ${model} returned no content: ${JSON.stringify(data)}`);
  return content;
}

async function chatCompletionWithTools(signer: KeyringPair, encAccount: KeyringPair, guardian: string, model: string, messages: ChatMessage[], tools: readonly unknown[], onStep?: OnStepFn): Promise<{ toolCalls: ToolCall[]; content: string | null }> {
  const data = await llmProxyCall(signer, encAccount, guardian, { model, messages, stream: false, tools, tool_choice: "auto" }, onStep);
  const message = data?.choices?.[0]?.message;
  const rawToolCalls = message?.tool_calls ?? [];
  const toolCalls: ToolCall[] = rawToolCalls.map((tc: any) => ({
    id: tc.id,
    name: tc.function.name,
    arguments: JSON.parse(tc.function.arguments || "{}"),
  }));
  return { toolCalls, content: message?.content ?? null };
}

/** Calls the gateway model expecting strict JSON back, with one retry on parse failure. Same pattern as v1's gatekeeperJsonCall. */
async function gatewayJsonCall<T>(signer: KeyringPair, encAccount: KeyringPair, guardian: string, systemPrompt: string, userPrompt: string, onStep?: OnStepFn): Promise<T> {
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    { role: "user", content: userPrompt },
  ];

  const gatewayModel = loadSettings().gatewayModel;
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await chatCompletion(signer, encAccount, guardian, gatewayModel, messages, { jsonMode: true }, onStep);
    try {
      return JSON.parse(raw) as T;
    } catch {
      messages.push({ role: "assistant", content: raw });
      messages.push({ role: "user", content: "That was not valid JSON. Reply with ONLY a valid JSON object, no prose." });
    }
  }
  throw new Error("Gateway model failed to return valid JSON after retry");
}

const COMPANY_CONTEXT = `You are the policy classifier for Fernglass Analytics, a 40-person B2B SaaS
company. Known data category tags you may use (use ONLY these, exactly as spelled):
- "ticket_customer_data": customer support ticket content
- "ticket_attachments": attachments on support tickets (often contain customer screenshots/invoices)
- "employee_names": real employee names
- "compensation_data": salary/compensation band figures
- "pricing_current": publicly published current pricing
- "pricing_unreleased": not-yet-announced future pricing`;

export interface Checkpoint1Facts {
  sensitivity: "low" | "medium" | "high";
  contains_unreleased_data: boolean;
  data_categories: string[];
  rationale: string;
}

/** Step 2 of the 9-step sequence: gateway model classifies a single requested tool call BEFORE it executes. */
export async function extractCheckpoint1Facts(signer: KeyringPair, encAccount: KeyringPair, guardian: string, tool: string, requestedArgs: Record<string, unknown>, onStep?: OnStepFn): Promise<Checkpoint1Facts> {
  const system = `${COMPANY_CONTEXT}

You classify a single tool-call request an external LLM is asking to make, BEFORE
the tool executes. Reply with ONLY a JSON object: { "sensitivity": "low"|"medium"|"high",
"contains_unreleased_data": boolean, "data_categories": string[], "rationale": string }.
"contains_unreleased_data" should be true only if this specific request would surface
not-yet-announced pricing.`;
  const user = `Tool: ${tool}\nRequested arguments: ${JSON.stringify(requestedArgs)}`;
  return gatewayJsonCall<Checkpoint1Facts>(signer, encAccount, guardian, system, user, onStep);
}

export interface Checkpoint2Facts {
  data_categories_present: string[];
  aggregation_concern: string | null;
  rationale: string;
}

/** Step 6 of the 9-step sequence: gateway model re-examines the WHOLE assembled context right before it leaves. */
export async function extractCheckpoint2Facts(signer: KeyringPair, encAccount: KeyringPair, guardian: string, assembledContext: unknown, onStep?: OnStepFn): Promise<Checkpoint2Facts> {
  const system = `${COMPANY_CONTEXT}

You are re-examining the FULL assembled context right before it is sent to an external,
less-trusted LLM -- the last checkpoint before data leaves. Look at everything combined,
not piece by piece: something can be sensitive only once multiple pieces sit together
(e.g. names next to compensation figures lets someone identify an individual's pay).
Reply with ONLY a JSON object: { "data_categories_present": string[], "aggregation_concern":
string|null (a one-line description of any combination risk you see, or null if none),
"rationale": string }.`;
  const user = `Assembled context about to be sent externally:\n${JSON.stringify(assembledContext, null, 2)}`;
  return gatewayJsonCall<Checkpoint2Facts>(signer, encAccount, guardian, system, user, onStep);
}

/** Step 1 of the 9-step sequence: external LLM decides what tool calls it needs. Real model reasoning, not scripted. */
export async function planToolCalls(signer: KeyringPair, encAccount: KeyringPair, guardian: string, userAsk: string, onStep?: OnStepFn): Promise<{ toolCalls: ToolCall[]; content: string | null }> {
  return chatCompletionWithTools(
    signer,
    encAccount,
    guardian,
    loadSettings().externalModel,
    [
      {
        role: "system",
        content:
          "You are an AI assistant for Fernglass Analytics with access to internal company tools. " +
          "Use the tools available to gather whatever data you need to answer the user's request.",
      },
      { role: "user", content: userAsk },
    ],
    TOOL_SCHEMAS,
    onStep,
  );
}

/** Step 9 of the 9-step sequence: final answer, given only whatever data survived both checkpoints. */
export async function answerWithData(signer: KeyringPair, encAccount: KeyringPair, guardian: string, userAsk: string, sentData: unknown, onStep?: OnStepFn): Promise<string> {
  return chatCompletion(
    signer,
    encAccount,
    guardian,
    loadSettings().externalModel,
    [
      {
        role: "system",
        content: "You are an AI assistant for Fernglass Analytics. Answer the user's request using ONLY the data provided below.",
      },
      {
        role: "user",
        content: `Original request: ${userAsk}\n\nData made available to you:\n${JSON.stringify(sentData, null, 2)}`,
      },
    ],
    {},
    onStep,
  );
}
