import React from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import { AuthProvider } from "./auth/AuthContext";
import { supabaseConfigurationError, supabaseConfigured } from "./services/supabase";
import "./styles/global.css";

function SupabaseSetupNotice() {
  return (
    <main className="omax-config-page">
      <section className="omax-config-card" role="alert">
        <span className="eyebrow">OMAX TAILORS</span>
        <h1>Supabase setup required</h1>
        <p>{supabaseConfigurationError}</p>
        <p>Copy <code>.env.example</code> to <code>.env.local</code>, add the project URL and anon/publishable key from your Supabase project settings, then restart the Vite server.</p>
        <pre>{`VITE_SUPABASE_URL=https://your-project.supabase.co\nVITE_SUPABASE_ANON_KEY=your-anon-or-publishable-key`}</pre>
        <p className="omax-config-warning">Use the anon/publishable key only. Never put a service-role key in the browser app.</p>
      </section>
    </main>
  );
}

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {supabaseConfigured ? (
      <BrowserRouter>
        <AuthProvider>
          <App />
        </AuthProvider>
      </BrowserRouter>
    ) : <SupabaseSetupNotice />}
  </React.StrictMode>
);
