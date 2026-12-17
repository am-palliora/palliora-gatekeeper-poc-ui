/**
 * User-supplied secrets (OpenRouter API key, mock-API key/URL), entered in
 * the Settings panel and stored ONLY in this browser's localStorage --
 * never in the client bundle, never sent anywhere but straight into the
 * threshold-encrypted payload that goes on-chain (see llmProxy.ts/
 * dispatcher.ts). This is what makes it safe to host this app publicly:
 * nobody's real OpenRouter credential ships in a bundle a stranger could
 * inspect. Each visitor supplies and "owns" their own key, scoped to
 * their own browser.
 */
export interface UserSettings {
  openRouterApiKey: string;
  openRouterApiUrl: string;
  gatewayModel: string;
  externalModel: string;
  mockApiBaseUrl: string;
  mockApiKey: string;
}

const STORAGE_KEY = "palliora-gatekeeper-poc:settings:v1";

const DEFAULTS: UserSettings = {
  openRouterApiKey: "",
  openRouterApiUrl: "https://openrouter.ai/api/v1/chat/completions",
  gatewayModel: "anthropic/claude-haiku-5.5",
  externalModel: "anthropic/claude-opus-5.5",
  // Low-stakes defaults: this worker only ever serves synthetic demo data
  // (see palliora-gatekeeper-poc-chain's toolSet.ts), so shipping a
  // default here (still overridable below) doesn't carry the same risk
  // as a real paid credential.
  mockApiBaseUrl: import.meta.env.VITE_MOCK_API_BASE_URL ?? "",
  mockApiKey: import.meta.env.VITE_MOCK_API_KEY ?? "",
};

export function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULTS };
    return { ...DEFAULTS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveSettings(settings: UserSettings): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
}

export function hasRequiredSettings(settings: UserSettings): boolean {
  return !!settings.openRouterApiKey.trim();
}
