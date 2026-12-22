import "./style.css";
import { marked } from "marked";
import DOMPurify from "dompurify";
import { ensureSdkInit, config } from "./chain/config.js";
import { contractLink } from "./chain/explorerLinks.js";
import { hasMetaMask, connectAndDerive, fetchBalance, type DerivedIdentity } from "./wallet.js";
import { selectGuardian } from "./chain/guardian.js";
import { runTask, type UiEvent, type ProvenanceRecord, type Checkpoint1Record } from "./dispatcher.js";
import { loadSettings, saveSettings, hasRequiredSettings, type UserSettings } from "./settings.js";

ensureSdkInit();

const app = document.querySelector<HTMLDivElement>("#app")!;

type StepStatus = "running" | "done";
type Tab = "run" | "policies";
interface StepRow {
  label: string;
  artefact: string;
  status: StepStatus;
  agreementId?: string;
  submitBlock?: number;
  progress?: string;
  detail?: string;
}

interface State {
  identity: DerivedIdentity | null;
  balance: string | null;
  guardian: string | null;
  connecting: boolean;
  connectError: string | null;
  ask: string;
  running: boolean;
  steps: StepRow[];
  notes: string[];
  record: ProvenanceRecord | null;
  runError: string | null;
  settings: UserSettings;
  settingsOpen: boolean;
  tab: Tab;
}

const state: State = {
  identity: null,
  balance: null,
  guardian: null,
  connecting: false,
  connectError: null,
  ask: "I'm auditing customer support quality this quarter. Pull the full history and any attachments for all 50 of our most recent support tickets so I can review everything end to end.",
  running: false,
  steps: [],
  notes: [],
  record: null,
  runError: null,
  settings: loadSettings(),
  settingsOpen: !hasRequiredSettings(loadSettings()),
  tab: "run",
};

function render() {
  app.innerHTML = `
    <h1>Palliora Gatekeeper PoC</h1>
    <p class="subtitle">No-middleware demo &mdash; your browser signs its own transactions and decrypts its own results, direct to the Palliora chain.</p>
    ${renderTabs()}
    ${state.tab === "run" ? renderRunTab() : renderPoliciesTab()}
  `;
  wireEvents();
}

function renderTabs(): string {
  return `
    <div class="tabs">
      <button class="tab-btn ${state.tab === "run" ? "active" : ""}" id="tab-run">Run</button>
      <button class="tab-btn ${state.tab === "policies" ? "active" : ""}" id="tab-policies">Policies</button>
    </div>
  `;
}

function renderRunTab(): string {
  return `
    ${renderSettingsPanel()}
    ${renderWalletPanel()}
    ${state.identity ? renderAskPanel() : ""}
    ${state.steps.length || state.notes.length ? renderProgressPanel() : ""}
    ${state.record ? renderResultPanel() : ""}
  `;
}

function renderPolicyBlock(title: string, rego: string, da: { agreementId: string; submitBlock: number; publishedAt: string }): string {
  return `
    <div class="panel">
      <h3 style="margin-top:0">${escapeHtml(title)}</h3>
      <p class="muted">
        Sealed to DA once per policy version &mdash;
        <a href="${contractLink(da.agreementId)}" target="_blank" rel="noopener" class="mono">${da.agreementId}</a>
        @ block ${da.submitBlock} (published ${new Date(da.publishedAt).toLocaleString()})
      </p>
      <pre class="policy-text">${escapeHtml(rego)}</pre>
    </div>
  `;
}

function renderPoliciesTab(): string {
  return `
    <div class="panel">
      <p class="muted">
        These two Rego policies are evaluated on-chain by the <span class="mono">gatekeeper-policy</span> artefact
        at checkpoint 1 (per requested tool call, before it executes) and checkpoint 2 (on the whole assembled
        context, right before it leaves to the external LLM). The text below is exactly what's sealed to DA and
        cited in every turn's provenance record.
      </p>
    </div>
    ${renderPolicyBlock("Checkpoint 1 — tool-call request policy", config.policy.checkpoint1, config.policyDA.checkpoint1)}
    ${renderPolicyBlock("Checkpoint 2 — outbound context policy", config.policy.checkpoint2, config.policyDA.checkpoint2)}
  `;
}

function renderSettingsPanel(): string {
  const ready = hasRequiredSettings(state.settings);
  if (!state.settingsOpen) {
    return `
      <div class="panel row" style="justify-content: space-between">
        <span class="muted">Settings: ${ready ? "OpenRouter key set (stored only in this browser)" : "no OpenRouter key set"}</span>
        <button id="settings-toggle-btn" class="secondary">Edit settings</button>
      </div>
    `;
  }
  const s = state.settings;
  return `
    <div class="panel">
      <h3 style="margin-top:0">Settings</h3>
      <p class="muted">Stored only in this browser's localStorage -- never bundled into the app, never sent anywhere except inline in the threshold-encrypted payload this browser sends on-chain for the LLM-proxy steps.</p>
      <label><strong>OpenRouter API key</strong> (required)</label><br/>
      <input type="text" id="set-openrouter-key" value="${escapeHtml(s.openRouterApiKey)}" placeholder="sk-or-v1-..." /><br/><br/>
      <details>
        <summary>Advanced (models, mock API)</summary>
        <label>Gateway model (fact extraction)</label><br/>
        <input type="text" id="set-gateway-model" value="${escapeHtml(s.gatewayModel)}" /><br/><br/>
        <label>External model (planning + final answer)</label><br/>
        <input type="text" id="set-external-model" value="${escapeHtml(s.externalModel)}" /><br/><br/>
        <label>Mock company-API base URL</label><br/>
        <input type="text" id="set-mock-url" value="${escapeHtml(s.mockApiBaseUrl)}" /><br/><br/>
        <label>Mock company-API key</label><br/>
        <input type="text" id="set-mock-key" value="${escapeHtml(s.mockApiKey)}" /><br/><br/>
      </details>
      <button id="settings-save-btn">Save</button>
      ${ready ? `<button id="settings-close-btn" class="secondary">Close</button>` : ""}
    </div>
  `;
}

function renderWalletPanel(): string {
  if (!state.identity) {
    return `
      <div class="panel">
        <div class="row">
          <button id="connect-btn" ${state.connecting ? "disabled" : ""}>${state.connecting ? "Connecting..." : "Connect Wallet"}</button>
          <span class="muted">${hasMetaMask() ? "MetaMask detected" : "No EVM wallet detected -- install MetaMask and reload"}</span>
        </div>
        ${state.connectError ? `<p class="blocked">${escapeHtml(state.connectError)}</p>` : ""}
      </div>
    `;
  }
  return `
    <div class="panel">
      <div class="row">
        <div>
          <div class="muted">Derived signer address</div>
          <div class="mono">${state.identity.signer.address}</div>
        </div>
        <button id="refresh-balance-btn" class="secondary">Refresh balance</button>
      </div>
      <p>Balance: <strong>${state.balance ?? "..."}</strong></p>
      ${state.balance === "0 PALI" ? `<p class="blocked">This address has no PALI yet. Send some to the address above before running a turn -- every one of the 9 on-chain steps needs fees.</p>` : ""}
      <p class="muted">Connected EVM account: <span class="mono">${state.identity.evmAddress}</span></p>
    </div>
  `;
}

function renderAskPanel(): string {
  const ready = hasRequiredSettings(state.settings);
  return `
    <div class="panel">
      <label for="ask-input"><strong>What should the assistant do?</strong></label>
      <br/><br/>
      <textarea id="ask-input">${escapeHtml(state.ask)}</textarea>
      <br/><br/>
      <button id="run-btn" ${state.running || !ready ? "disabled" : ""}>${state.running ? "Running..." : "Run"}</button>
      <span class="muted"> &mdash; a full turn is up to ~10 real on-chain agreements and can take several minutes. Keep this tab open.</span>
      ${!ready ? `<p class="blocked">Set an OpenRouter API key above first.</p>` : ""}
      ${state.runError ? `<p class="blocked">${escapeHtml(state.runError)}</p>` : ""}
    </div>
  `;
}

function renderProgressPanel(): string {
  const stepsHtml = state.steps
    .map(
      (s) => `
      <div class="step">
        <div>
          <div class="step-label">${escapeHtml(s.label)} <span class="muted">(${escapeHtml(s.artefact)})</span></div>
          ${s.progress ? `<div class="step-meta">${escapeHtml(s.progress)}</div>` : ""}
          ${s.detail ? `<div class="step-detail">${escapeHtml(s.detail)}</div>` : ""}
          ${
            s.agreementId
              ? `<div class="step-meta mono"><a href="${contractLink(s.agreementId)}" target="_blank" rel="noopener">${s.agreementId}</a> @ block ${s.submitBlock}</div>`
              : ""
          }
        </div>
        <span class="pill ${s.status}">${s.status === "running" ? "running" : "settled"}</span>
      </div>`,
    )
    .join("");
  const notesHtml = state.notes.map((n) => `<div class="note">${escapeHtml(n)}</div>`).join("");
  return `
    <div class="panel">
      <h3 style="margin-top:0">Live progress</h3>
      ${stepsHtml}
      ${notesHtml ? `<details style="margin-top:12px"><summary>Notes (${state.notes.length})</summary>${notesHtml}</details>` : ""}
    </div>
  `;
}

function renderResultPanel(): string {
  const r = state.record!;
  return `
    <div class="panel">
      <h3 style="margin-top:0">Result</h3>
      ${r.blocked ? `<p class="blocked">BLOCKED: ${escapeHtml(r.blocked_reason ?? "")}</p>` : `<p class="allowed">Allowed through checkpoint 2</p>`}
      ${r.returned ? `<div class="answer">${renderMarkdown(r.returned)}</div>` : ""}
      <details style="margin-top:16px">
        <summary>Provenance (click to expand)</summary>
        <p><strong>Checkpoint 1 decisions</strong></p>
        ${r.checkpoint1.map((c) => `<div class="note">${escapeHtml(c.tool)}: ${escapeHtml(c.action)} by rule "${escapeHtml(c.rule)}" &mdash; ${escapeHtml(c.note)}</div>`).join("")}
        <p><strong>Checkpoint 2 decision</strong></p>
        <div class="note">${escapeHtml(r.checkpoint2.action)} by rule "${escapeHtml(r.checkpoint2.rule)}" &mdash; ${escapeHtml(r.checkpoint2.note)}</div>
        <p><strong>Policy DA citations</strong> (sealed once per policy version, not fetched through -- see the chain repo's HOW-IT-WORKS.md, or the Policies tab above)</p>
        <div class="note mono">checkpoint1: <a href="${contractLink(r.policy_da.checkpoint1.agreementId)}" target="_blank" rel="noopener">${r.policy_da.checkpoint1.agreementId}</a></div>
        <div class="note mono">checkpoint2: <a href="${contractLink(r.policy_da.checkpoint2.agreementId)}" target="_blank" rel="noopener">${r.policy_da.checkpoint2.agreementId}</a></div>
        ${r.provenance_da ? `<p><strong>This turn's provenance record</strong></p><div class="note mono"><a href="${contractLink(r.provenance_da.agreementId)}" target="_blank" rel="noopener">${r.provenance_da.agreementId}</a> @ block ${r.provenance_da.submitBlock}</div>` : ""}
      </details>
    </div>
    ${renderGatekeeperComparison(r)}
  `;
}

/**
 * The final answer is real markdown from an external LLM whose input is
 * built from scraped ticket text -- i.e. not fully trusted -- and this
 * page holds a live signing key in memory (see wallet.ts/dispatcher.ts).
 * DOMPurify strips any script/event-handler/iframe payload before marked's
 * HTML (headings, bold, and critically pipe-tables) ever reaches innerHTML.
 */
function renderMarkdown(md: string): string {
  return DOMPurify.sanitize(marked.parse(md, { async: false, gfm: true }) as string);
}

function escapeHtml(s: string): string {
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

function isRecordArray(v: unknown): v is Record<string, unknown>[] {
  return Array.isArray(v) && v.length > 0 && v.every(isPlainRecord);
}

function cellText(v: unknown): string {
  if (v === undefined) return "";
  if (v === null) return "null";
  if (typeof v === "string") return v;
  if (Array.isArray(v)) return v.length ? v.map(cellText).join(", ") : "(none)";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Renders ANY step's payload shape as a readable table -- a line-numbered
 * record table for an array of records (e.g. fetched tickets), a simple
 * field table for a flat object (e.g. tool-call arguments), or a single
 * escaped line for a scalar. No diffing here; the three comparison columns
 * in renderGatekeeperComparison sit side by side instead. */
function renderValueTable(value: unknown): string {
  if (value === null || value === undefined) {
    return `<p class="muted" style="margin:0">(none)</p>`;
  }
  if (Array.isArray(value) && value.length === 0) {
    return `<p class="muted" style="margin:0">0 records</p>`;
  }
  if (isRecordArray(value)) {
    const keys = Array.from(new Set(value.flatMap((rec) => Object.keys(rec))));
    const rows = value
      .map(
        (rec, i) => `
      <tr>
        <td class="mono muted">${i + 1}</td>
        ${keys.map((k) => `<td class="mono">${escapeHtml(cellText(rec[k]))}</td>`).join("")}
      </tr>`,
      )
      .join("");
    return `
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>#</th>${keys.map((k) => `<th>${escapeHtml(k)}</th>`).join("")}</tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>`;
  }
  if (isPlainRecord(value)) {
    const rows = Object.entries(value)
      .map(([k, v]) => `<tr><td class="mono muted">${escapeHtml(k)}</td><td class="mono">${escapeHtml(cellText(v))}</td></tr>`)
      .join("");
    return `<table class="data-table"><tbody>${rows}</tbody></table>`;
  }
  return `<p class="mono" style="margin:0">${escapeHtml(cellText(value))}</p>`;
}

/**
 * The visual centerpiece: for every tool the external LLM asked for, shows
 * what it asked for, what it would have gotten with no gatekeeper at all
 * (real data -- see counterfactual_context's doc comment), and what
 * actually left to the external LLM (reflecting BOTH checkpoints: a
 * checkpoint1-trimmed tool's "with gatekeeper" column already has fewer/
 * stripped records, and if checkpoint2 additionally redacted/anonymized a
 * field, that shows up here too since this reads the final `sent` data).
 */
function renderGatekeeperComparison(r: ProvenanceRecord): string {
  if (!r.asked.length) return "";
  const sentObj = isPlainRecord(r.sent) ? r.sent : null;
  const blocks = r.asked
    .map(({ tool, args }) => {
      const cp1 = r.checkpoint1.find((c: Checkpoint1Record) => c.tool === tool);
      const gated = !!cp1 && cp1.action !== "allow";
      const withoutGatekeeper = gated ? r.counterfactual_context[tool] : r.assembled_context[tool];
      const withGatekeeper = cp1?.blocked ? null : sentObj ? sentObj[tool] : null;
      return `
        <div class="compare-block">
          <div class="compare-header">
            <strong>${escapeHtml(tool)}</strong>
            ${cp1 ? `<span class="pill ${cp1.blocked ? "blocked" : "done"}">${escapeHtml(cp1.action)} · ${escapeHtml(cp1.rule)}</span>` : ""}
          </div>
          <div class="compare-grid">
            <div class="compare-col">
              <div class="compare-label">Asked for</div>
              ${renderValueTable(args)}
            </div>
            <div class="compare-col compare-col-risk">
              <div class="compare-label">Without gatekeeper</div>
              ${renderValueTable(withoutGatekeeper ?? null)}
            </div>
            <div class="compare-col compare-col-safe">
              <div class="compare-label">With gatekeeper</div>
              ${withGatekeeper === null ? `<p class="blocked" style="margin:0">BLOCKED &mdash; nothing sent</p>` : renderValueTable(withGatekeeper)}
            </div>
          </div>
        </div>`;
    })
    .join("");
  return `
    <div class="panel">
      <h3 style="margin-top:0">Gatekeeper impact</h3>
      <p class="muted">What the external LLM asked for, what it would have received with no gatekeeper at all (fetched for real, for comparison -- never sent anywhere), and what it actually got.</p>
      ${blocks}
    </div>
  `;
}

function wireEvents() {
  document.querySelector("#tab-run")?.addEventListener("click", () => {
    state.tab = "run";
    render();
  });
  document.querySelector("#tab-policies")?.addEventListener("click", () => {
    state.tab = "policies";
    render();
  });
  document.querySelector("#connect-btn")?.addEventListener("click", onConnect);
  document.querySelector("#refresh-balance-btn")?.addEventListener("click", onRefreshBalance);
  document.querySelector("#run-btn")?.addEventListener("click", onRun);
  document.querySelector<HTMLTextAreaElement>("#ask-input")?.addEventListener("input", (e) => {
    state.ask = (e.target as HTMLTextAreaElement).value;
  });
  document.querySelector("#settings-toggle-btn")?.addEventListener("click", () => {
    state.settingsOpen = true;
    render();
  });
  document.querySelector("#settings-close-btn")?.addEventListener("click", () => {
    state.settingsOpen = false;
    render();
  });
  document.querySelector("#settings-save-btn")?.addEventListener("click", onSaveSettings);
}

function onSaveSettings() {
  const get = (id: string) => document.querySelector<HTMLInputElement>(`#${id}`)?.value ?? "";
  state.settings = {
    openRouterApiKey: get("set-openrouter-key"),
    openRouterApiUrl: state.settings.openRouterApiUrl,
    gatewayModel: get("set-gateway-model") || state.settings.gatewayModel,
    externalModel: get("set-external-model") || state.settings.externalModel,
    mockApiBaseUrl: get("set-mock-url"),
    mockApiKey: get("set-mock-key"),
  };
  saveSettings(state.settings);
  if (hasRequiredSettings(state.settings)) state.settingsOpen = false;
  render();
}

async function onConnect() {
  state.connecting = true;
  state.connectError = null;
  render();
  try {
    const identity = await connectAndDerive();
    state.identity = identity;
    render();
    const [guardian, balance] = await Promise.all([selectGuardian(), fetchBalance(identity.signer.address)]);
    state.guardian = guardian;
    state.balance = balance.formatted;
  } catch (err: any) {
    state.connectError = err?.message ?? String(err);
  } finally {
    state.connecting = false;
    render();
  }
}

async function onRefreshBalance() {
  if (!state.identity) return;
  const balance = await fetchBalance(state.identity.signer.address);
  state.balance = balance.formatted;
  render();
}

function onEvent(e: UiEvent) {
  if (e.type === "step-start") {
    state.steps.push({ label: e.label, artefact: e.artefact, status: "running" });
  } else if (e.type === "step-progress") {
    const row = [...state.steps].reverse().find((s) => s.label === e.label);
    if (row) row.progress = e.message;
  } else if (e.type === "step-done") {
    const row = [...state.steps].reverse().find((s) => s.label === e.label && s.status === "running");
    if (row) {
      row.status = "done";
      row.agreementId = e.agreementId;
      row.submitBlock = e.submitBlock;
      row.progress = undefined;
      if (e.detail) row.detail = e.detail;
    }
  } else if (e.type === "step-detail") {
    const row = [...state.steps].reverse().find((s) => s.label === e.label);
    if (row) row.detail = e.detail;
  } else if (e.type === "note") {
    state.notes.push(e.message);
  }
  render();
}

async function onRun() {
  if (!state.identity || !state.guardian) return;
  state.running = true;
  state.runError = null;
  state.steps = [];
  state.notes = [];
  state.record = null;
  render();
  try {
    const record = await runTask({ signer: state.identity.signer, encAccount: state.identity.encAccount, guardian: state.guardian }, "ui-run", state.ask, onEvent);
    state.record = record;
  } catch (err: any) {
    state.runError = err?.message ?? String(err);
  } finally {
    state.running = false;
    render();
  }
}

render();
