import type { ReactNode } from "react";

export default function MatchDisclosure({ label, children }: { label: string; children: ReactNode }) {
    return <details className="min-w-0 border-b border-gray-200 dark:border-gray-700">
        <summary className="cursor-pointer py-3.5 text-sm font-semibold">{label}</summary>
        <div className="min-w-0 pb-4">{children}</div>
    </details>;
}
