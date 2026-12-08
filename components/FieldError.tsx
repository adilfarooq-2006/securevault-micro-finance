"use client";

export function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="mt-1 text-xs text-rose-600">{message}</p>;
}

export function fieldInputClass(hasError: boolean, extra = ""): string {
  const base =
    "w-full rounded-lg border bg-white text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none";
  const border = hasError
    ? "border-rose-300 focus:border-rose-500"
    : "border-slate-200 focus:border-slate-900";
  return `${base} ${border} ${extra}`.trim();
}
