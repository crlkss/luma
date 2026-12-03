import { LinkIcon } from "lucide-react";
import { connectorErrorRecovery } from "@/lib/connector-errors.mjs";

/** Render in the affected feature, leaving the rest of the Site usable. */
export function ConnectorError({
  error,
  connectorName,
  reconnectHref,
}: {
  error: { status: string; message: string };
  connectorName: string;
  reconnectHref: string;
}) {
  const recovery = connectorErrorRecovery(error, connectorName, reconnectHref);
  return (
    <div
      role="alert"
      className="flex min-w-0 flex-col items-start gap-3 text-sm"
    >
      <p className="break-words">{recovery.message}</p>
      {recovery.action && (
        <a href={recovery.action.href} target="_top"
          className="inline-flex min-h-9 max-w-full items-center gap-2 rounded-md border px-3 text-left">
          <LinkIcon aria-hidden="true" size={16} />
          <span className="min-w-0 break-words">{recovery.action.label}</span>
        </a>
      )}
    </div>
  );
}
