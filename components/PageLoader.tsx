import { ShieldCheck } from "lucide-react";

export function PageLoader({ label = "Loading SecureVault..." }: { label?: string }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 px-4">
      <div className="flex items-center gap-3 text-sm text-slate-500">
        <ShieldCheck className="h-5 w-5 text-slate-400 animate-pulse" />
        <span>{label}</span>
      </div>
    </div>
  );
}
