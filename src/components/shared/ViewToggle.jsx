import React from "react";

// Small segmented control to switch between visual and table views.
export default function ViewToggle({ value, onChange, options }) {
  return (
    <div className="inline-flex max-w-full flex-wrap rounded-lg border border-border bg-muted p-0.5">
      {options.map(opt => (
        <button
          key={opt.value}
          type="button"
          aria-pressed={value === opt.value}
          onClick={() => onChange(opt.value)}
          className={`flex min-h-11 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors sm:min-h-8 ${
            value === opt.value ? "bg-card text-foreground ring-1 ring-border" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {opt.icon && <opt.icon size={14} />}
          {opt.label}
        </button>
      ))}
    </div>
  );
}
