
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL?.trim();
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim();
let projectUrl = null;
let configurationError = "";

if (!supabaseUrl || !supabaseKey) {
  configurationError = "Supabase environment variables are missing.";
} else {
  try {
    projectUrl = new URL(supabaseUrl);
    if (!["http:", "https:"].includes(projectUrl.protocol)) {
      configurationError = "VITE_SUPABASE_URL must use HTTP or HTTPS.";
    }
  } catch {
    configurationError = "VITE_SUPABASE_URL must be a valid project URL.";
  }
}

export const supabaseConfigurationError = configurationError;
export const supabaseConfigured = !configurationError;
export const supabase = supabaseConfigured
  ? createClient(supabaseUrl, supabaseKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  })
  : null;

export const supabaseAuthStorageKey = projectUrl
  ? `sb-${projectUrl.hostname.split(".")[0]}-auth-token`
  : null;

if (import.meta.env.DEV && supabaseConfigured) {
  console.debug("[OMAX auth] Supabase project:", projectUrl.origin);
  console.debug("[OMAX auth] Auth storage key:", supabaseAuthStorageKey);
}
