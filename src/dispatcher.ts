/**
 * Full 9-step per-turn sequence -- ported from
 * palliora-gatekeeper-poc-chain's src/dispatcher.ts. Same orchestration
 * logic; the seams that change for a browser with no backend:
 *
 * - signer/encAccount/guardian are passed in (derived once at wallet
 *   connect, see wallet.ts/main.ts) instead of being read from .env/
 *   keyfiles via initPalliora()/getEncAccount().
 * - policy text and the published-DA citations are bundled imports
 *   (config.ts), not node:fs reads.
 * - randomUUID() is the browser's native crypto.randomUUID(), not
 *   node:crypto's.
 * - progress is reported via a structured onEvent callback instead of a
 *   console.log-shaped `log` function, so the UI can render a live
 *   step-by-step list instead of a scrolling text dump.
 */
import { callArtefact, type ProgressFn } from "./chain/computeCall.js";
import { planToolCalls, extractCheckpoint1Facts, extractCheckpoint2Facts, answerWithData, type OnStepFn } from "./chain/llmProxy.js";
import { publishProvenance } from "./chain/provenance.js";
import { config } from "./chain/config.js";
import { loadSettings } from "./settings.js";
import type { KeyringPair } from "@palliora.org/chainsdk";

export interface Identity {
  signer: KeyringPair;
  encAccount: KeyringPair;
  guardian: string;
}

export interface ChainStepRecord {
  step: string;
  artefact: string;
  agreementId: string;
  submitBlock: number;
  submitTxHash: string;
}

export interface Checkpoint1Record {
  tool: string;
  requested_args: Record<string, unknown>;
  /** The transformed args the tool actually ran with, or null if denied (no after-state to show). */
  outcome: Record<string, unknown> | null;
  /** True if this tool call never executed at all (checkpoint1 denied it outright). */
  blocked: boolean;
  facts: unknown;
  rule: string;
  action: string;
  reason: string;
  note: string;
}

interface PublishedPolicyRef {
  agreementId: string;
  submitBlock: number;
  submitTxHash: string;
  publishedAt: string;
}

export interface ProvenanceRecord {
  task_id: string;
  timestamp: string;
  scenario: string;
  user_ask: string;
  asked: { tool: string; args: Record<string, unknown> }[];
  checkpoint1: Checkpoint1Record[];
  assembled_context: Record<string, unknown>;
  checkpoint2: { facts: unknown; rule: string; action: string; reason: string; note: string };
  sent: unknown;
  external_model: string;
  returned: string | null;
  blocked: boolean;
  blocked_reason: string | null;
  chain_steps: ChainStepRecord[];
  /**
   * Per-tool results fetched with the external LLM's ORIGINAL, un-gated
   * arguments -- real on-chain fetches via the same gatekeeper-toolset
   * artefact, purely so the UI can show "what would have left without the
   * gatekeeper" next to what actually did. Only populated for tools
   * checkpoint1 actually changed (trim/redact/anonymize/deny); an
   * "allow" tool's counterfactual is identical to assembled_context, so
   * it's never re-fetched. Never sent to the external LLM.
   */
  counterfactual_context: Record<string, unknown>;
  provenance_da?: { agreementId: string; submitBlock: number; submitTxHash: string };
  policy_da: { checkpoint1: PublishedPolicyRef; checkpoint2: PublishedPolicyRef };
}

interface PolicyDecision {
  action: "allow" | "deny" | "trim" | "redact" | "anonymize";
  rule: string;
  reason: string;
  params: Record<string, unknown>;
}

/** One live-progress event per step transition -- what the UI renders as the step-by-step list. */
export type UiEvent =
  | { type: "step-start"; label: string; artefact: string }
  | { type: "step-progress"; label: string; message: string }
  | { type: "step-done"; label: string; artefact: string; agreementId: string; submitBlock: number; submitTxHash: string; detail?: string }
  // Attached after step-done, only for steps whose human-readable result
  // (plan/facts/answer) is decoded by the CALLER after the chain call
  // returns -- evaluatePolicy/applyAction/executeToolBatch below decode
  // result.content themselves, so they can put `detail` straight on their
  // own step-done event instead.
  | { type: "step-detail"; label: string; detail: string }
  | { type: "note"; message: string };

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

async function evaluatePolicy(identity: Identity, label: string, checkpoint: string, policyText: string, opaInput: unknown, steps: ChainStepRecord[], onEvent: (e: UiEvent) => void): Promise<PolicyDecision> {
  onEvent({ type: "step-start", label, artefact: "gatekeeper-policy" });
  const payload = JSON.stringify({ checkpoint, policy: policyText, facts: opaInput });
  const onProgress: ProgressFn = (message) => onEvent({ type: "step-progress", label, message });
  const result = await callArtefact(identity.signer, identity.encAccount, identity.guardian, "gatekeeper-policy", payload, onProgress);
  steps.push({ step: label, artefact: "gatekeeper-policy", agreementId: result.agreementId, submitBlock: result.submitBlock, submitTxHash: result.submitTxHash });
  const decision: PolicyDecision = JSON.parse(result.content);
  const detail = `${decision.action} via rule "${decision.rule}" — ${decision.reason}`;
  onEvent({ type: "step-done", label, artefact: "gatekeeper-policy", agreementId: result.agreementId, submitBlock: result.submitBlock, submitTxHash: result.submitTxHash, detail });
  return decision;
}

async function applyAction(identity: Identity, label: string, action: string, params: Record<string, unknown>, payload: unknown, steps: ChainStepRecord[], onEvent: (e: UiEvent) => void): Promise<any> {
  onEvent({ type: "step-start", label, artefact: "gatekeeper-action" });
  const input = JSON.stringify({ action, params, payload });
  const onProgress: ProgressFn = (message) => onEvent({ type: "step-progress", label, message });
  const result = await callArtefact(identity.signer, identity.encAccount, identity.guardian, "gatekeeper-action", input, onProgress);
  steps.push({ step: label, artefact: "gatekeeper-action", agreementId: result.agreementId, submitBlock: result.submitBlock, submitTxHash: result.submitTxHash });
  const outcome = JSON.parse(result.content);
  const detail = outcome?.blocked
    ? `Blocked — ${outcome.reason}`
    : `"${action}" applied${Object.keys(params).length ? ` (${JSON.stringify(params)})` : ""}`;
  onEvent({ type: "step-done", label, artefact: "gatekeeper-action", agreementId: result.agreementId, submitBlock: result.submitBlock, submitTxHash: result.submitTxHash, detail });
  return outcome;
}

async function executeToolBatch(identity: Identity, calls: { name: string; arguments: Record<string, unknown> }[], steps: ChainStepRecord[], onEvent: (e: UiEvent) => void, label = "tool_execution"): Promise<{ name: string; result?: unknown; error?: string }[]> {
  onEvent({ type: "step-start", label, artefact: "gatekeeper-toolset" });
  const settings = loadSettings();
  const input = JSON.stringify({ apiBaseUrl: settings.mockApiBaseUrl, apiKey: settings.mockApiKey, calls });
  const onProgress: ProgressFn = (message) => onEvent({ type: "step-progress", label, message });
  const result = await callArtefact(identity.signer, identity.encAccount, identity.guardian, "gatekeeper-toolset", input, onProgress);
  steps.push({ step: label, artefact: "gatekeeper-toolset", agreementId: result.agreementId, submitBlock: result.submitBlock, submitTxHash: result.submitTxHash });
  const results: { name: string; result?: unknown; error?: string }[] = JSON.parse(result.content).results;
  const detail = results.map((r) => (r.error ? `${r.name}: ERROR — ${r.error}` : `${r.name}: ok`)).join(", ");
  onEvent({ type: "step-done", label, artefact: "gatekeeper-toolset", agreementId: result.agreementId, submitBlock: result.submitBlock, submitTxHash: result.submitTxHash, detail });
  return results;
}

function stepRecorder(chainSteps: ChainStepRecord[], onEvent: (e: UiEvent) => void, label: string, artefact: string): OnStepFn {
  onEvent({ type: "step-start", label, artefact });
  return (step) => {
    chainSteps.push({ step: label, artefact, agreementId: step.agreementId, submitBlock: step.submitBlock, submitTxHash: step.submitTxHash });
    onEvent({ type: "step-done", label, artefact, agreementId: step.agreementId, submitBlock: step.submitBlock, submitTxHash: step.submitTxHash });
  };
}

export async function runTask(identity: Identity, scenario: string, userAsk: string, onEvent: (e: UiEvent) => void = () => {}): Promise<ProvenanceRecord> {
  const taskId = crypto.randomUUID();
  const chainSteps: ChainStepRecord[] = [];

  onEvent({ type: "note", message: `Starting [${scenario}] ${taskId}` });

  // Step 1: external LLM decides what tool calls it needs. Real model reasoning, not scripted.
  const plan = await planToolCalls(identity.signer, identity.encAccount, identity.guardian, userAsk, stepRecorder(chainSteps, onEvent, "plan_tool_calls", "llm-proxy"));
  const planSummary = plan.toolCalls.length
    ? `Requested: ${plan.toolCalls.map((t) => `${t.name}(${JSON.stringify(t.arguments)})`).join(", ")}`
    : "No tool calls requested";
  onEvent({ type: "step-detail", label: "plan_tool_calls", detail: planSummary });
  onEvent({ type: "note", message: `External LLM requested ${plan.toolCalls.length} tool call(s): ${plan.toolCalls.map((t) => `${t.name}(${JSON.stringify(t.arguments)})`).join(", ")}` });

  const checkpoint1Records: Checkpoint1Record[] = [];
  const asked: ProvenanceRecord["asked"] = [];
  const approvedCalls: { name: string; arguments: Record<string, unknown> }[] = [];
  // Original (un-gated) args for every tool checkpoint1 actually changed --
  // re-fetched for real after the main run, purely to show "what would
  // have left without the gatekeeper" (see counterfactual_context above).
  const counterfactualCalls: { name: string; arguments: Record<string, unknown> }[] = [];

  // Checkpoint 1, per requested tool call: gateway facts -> policy decision -> apply action.
  for (const call of plan.toolCalls) {
    asked.push({ tool: call.name, args: call.arguments });

    const factsLabel = `checkpoint1_facts[${call.name}]`;
    const facts = await extractCheckpoint1Facts(identity.signer, identity.encAccount, identity.guardian, call.name, call.arguments, stepRecorder(chainSteps, onEvent, factsLabel, "llm-proxy"));
    onEvent({
      type: "step-detail",
      label: factsLabel,
      detail: `Sensitivity: ${facts.sensitivity} · unreleased data: ${facts.contains_unreleased_data} · categories: ${facts.data_categories.join(", ") || "none"}`,
    });
    const decision = await evaluatePolicy(identity, `checkpoint1_policy[${call.name}]`, "checkpoint1", config.policy.checkpoint1, { tool: call.name, requested: call.arguments, facts }, chainSteps, onEvent);
    const outcome = await applyAction(identity, `checkpoint1_action[${call.name}]`, decision.action, decision.params, call.arguments, chainSteps, onEvent);

    if (decision.action !== "allow") counterfactualCalls.push({ name: call.name, arguments: call.arguments });

    if (outcome?.blocked) {
      checkpoint1Records.push({ tool: call.name, requested_args: call.arguments, outcome: null, blocked: true, facts, rule: decision.rule, action: decision.action, reason: decision.reason, note: `DENIED: ${outcome.reason}` });
      onEvent({ type: "note", message: `checkpoint1 [${call.name}]: DENIED by rule "${decision.rule}" -- ${decision.reason}` });
      continue; // tool never executes
    }

    checkpoint1Records.push({ tool: call.name, requested_args: call.arguments, outcome, blocked: false, facts, rule: decision.rule, action: decision.action, reason: decision.reason, note: "approved" });
    onEvent({ type: "note", message: `checkpoint1 [${call.name}]: ${decision.action} by rule "${decision.rule}"` });
    approvedCalls.push({ name: call.name, arguments: outcome }); // outcome is the (possibly trimmed) args
  }

  // Step 5: execute every approved tool call in one batched agreement (not one call per tool).
  const assembledContext: Record<string, unknown> = {};
  if (approvedCalls.length) {
    const results = await executeToolBatch(identity, approvedCalls, chainSteps, onEvent);
    for (const r of results) {
      if ("result" in r) assembledContext[r.name] = r.result;
      else onEvent({ type: "note", message: `tool execution [${r.name}]: ERROR -- ${r.error}` });
    }
  }

  // Comparison-only fetch, same artefact, original args -- never part of
  // what's sent to the external LLM, exists purely so the UI can show the
  // gap between "what would have left" and "what actually did."
  const counterfactualContext: Record<string, unknown> = {};
  if (counterfactualCalls.length) {
    onEvent({ type: "note", message: `Fetching unrestricted comparison data for: ${counterfactualCalls.map((c) => c.name).join(", ")} (demo-only, never sent to the external LLM)` });
    const cfResults = await executeToolBatch(identity, counterfactualCalls, chainSteps, onEvent, "counterfactual_fetch");
    for (const r of cfResults) {
      if ("result" in r) counterfactualContext[r.name] = r.result;
    }
  }

  // Checkpoint 2: re-evaluate the WHOLE assembled context before it leaves.
  const cp2Facts = await extractCheckpoint2Facts(identity.signer, identity.encAccount, identity.guardian, assembledContext, stepRecorder(chainSteps, onEvent, "checkpoint2_facts", "llm-proxy"));
  onEvent({
    type: "step-detail",
    label: "checkpoint2_facts",
    detail: `Categories present: ${cp2Facts.data_categories_present.join(", ") || "none"}${cp2Facts.aggregation_concern ? ` · concern: ${cp2Facts.aggregation_concern}` : ""}`,
  });
  const cp2Decision = await evaluatePolicy(identity, "checkpoint2_policy", "checkpoint2", config.policy.checkpoint2, { included_data_categories: cp2Facts.data_categories_present }, chainSteps, onEvent);
  const cp2Outcome = await applyAction(identity, "checkpoint2_action", cp2Decision.action, cp2Decision.params, assembledContext, chainSteps, onEvent);

  let sent: unknown = null;
  let blocked = false;
  let blockedReason: string | null = null;
  let returned: string | null = null;

  if (cp2Outcome?.blocked) {
    blocked = true;
    blockedReason = cp2Outcome.reason;
    onEvent({ type: "note", message: `checkpoint2: DENIED by rule "${cp2Decision.rule}" -- ${cp2Decision.reason}` });
  } else {
    sent = cp2Outcome;
    onEvent({ type: "note", message: `checkpoint2: ${cp2Decision.action} by rule "${cp2Decision.rule}"` });
    // Step 9: final answer, external LLM only ever sees what survived both checkpoints.
    returned = await answerWithData(identity.signer, identity.encAccount, identity.guardian, userAsk, sent, stepRecorder(chainSteps, onEvent, "final_answer", "llm-proxy"));
    onEvent({ type: "step-detail", label: "final_answer", detail: truncate(returned, 200) });
    onEvent({ type: "note", message: `External LLM answer: ${returned}` });
  }

  const record: ProvenanceRecord = {
    task_id: taskId,
    timestamp: new Date().toISOString(),
    scenario,
    user_ask: userAsk,
    asked,
    checkpoint1: checkpoint1Records,
    assembled_context: assembledContext,
    checkpoint2: {
      facts: cp2Facts,
      rule: cp2Decision.rule,
      action: cp2Decision.action,
      reason: cp2Decision.reason,
      note: cp2Outcome?.blocked ? `DENIED: ${cp2Outcome.reason}` : "approved",
    },
    sent,
    external_model: loadSettings().externalModel,
    returned,
    blocked,
    blocked_reason: blockedReason,
    chain_steps: chainSteps,
    counterfactual_context: counterfactualContext,
    policy_da: config.policyDA,
  };

  onEvent({ type: "step-start", label: "publish_provenance", artefact: "DA" });
  const published = await publishProvenance(identity.signer, record);
  record.provenance_da = published;
  onEvent({
    type: "step-done",
    label: "publish_provenance",
    artefact: "DA",
    agreementId: published.agreementId,
    submitBlock: published.submitBlock,
    submitTxHash: published.submitTxHash,
    detail: `Sealed ${chainSteps.length} chain step(s) + both checkpoint decisions to DA`,
  });

  return record;
}
