import type {Profile} from "../types";
import type {Party} from "./together";

type FamilyStatus = {
  connected: boolean;
  configured: boolean;
  selected?: string;
  profiles?: Profile[];
  parties?: Party[];
  lastSync?: number;
  error?: string;
};

export async function familyRequest(action: string, values: object = {}) {
  const response = await fetch("/api/family", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...values }),
  });
  const result = await response.json();
  if (!response.ok || result.error) throw new Error(result.error || "No se pudo conectar con el grupo.");
  return result as FamilyStatus & { code?: string };
}

