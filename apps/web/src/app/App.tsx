import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AuthPage } from "../features/auth/AuthPage";
import { AuthProvider, useAuth } from "../features/auth/AuthProvider";
import { isConfigured } from "../shared/lib/supabase";
import { AppShell } from "./AppShell";

function Guard() {
  const { status } = useAuth();
  if (status === "loading") return <div className="h-full bg-stage" aria-busy="true" />;
  if (status === "signed_out") return <Navigate to="/auth" replace />;
  return <AppShell />;
}

export function App() {
  const { t } = useTranslation();
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: false } } }));
  if (!isConfigured()) {
    return <main className="p-6 t-body" role="alert">{t("app.config_missing")}</main>;
  }
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/auth" element={<AuthPage />} />
            <Route path="/" element={<Guard />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}
