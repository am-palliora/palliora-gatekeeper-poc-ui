/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_PALLIORA_WS?: string;
  readonly VITE_DEBUG?: string;
  readonly VITE_STORE_USAGE_PRICE?: string;
  readonly VITE_COMPUTE_RATE?: string;
  readonly VITE_RESULT_TIMEOUT_BLOCKS?: string;
  readonly VITE_AUTH_SERVICE_URL?: string;
  readonly VITE_AWS_REGION?: string;
  readonly VITE_AWS_S3_BUCKET?: string;
  readonly VITE_GUARDIAN_NODE_PUBKEYS?: string;
  readonly VITE_OPENROUTER_API_URL?: string;
  readonly VITE_OPENROUTER_API_KEY?: string;
  readonly VITE_GATEWAY_MODEL?: string;
  readonly VITE_EXTERNAL_MODEL?: string;
  readonly VITE_MOCK_API_BASE_URL?: string;
  readonly VITE_MOCK_API_KEY?: string;
  readonly VITE_EXPLORER_BASE_URL?: string;
  readonly VITE_EXPLORER_CONTRACT_PATH?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
