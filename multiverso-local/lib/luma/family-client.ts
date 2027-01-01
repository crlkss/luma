import type {Profile,ProfileCard} from "../types";
import type {Party} from "./together";
import {rememberedPin, saveRememberedPin, usesNativeProfileVault} from "./device-vault";

type FamilyStatus = {
  connected: boolean;
  configured: boolean;
  selected?: string;
  providers?: import("./provider-sync").ProviderMap;
  profiles?: Profile[];
  parties?: Party[];
  lastSync?: number;
  familyVersion?: number;
  error?: string;
  rememberError?: boolean;
  code?: string;
  card?: ProfileCard;
  community?: import('./community').CommunityResponse;
  cast?: import('./cast').CastState;
};

export async function familyRequest(action: string, values: object = {}, signal?:AbortSignal):Promise<FamilyStatus> {
  const native = usesNativeProfileVault();
  const {profileId:id,pin:providedPin,remember}=values as {profileId?:string;pin?:string;remember?:boolean};
  if (!native && action === "forget-profile" && id) {
    await saveRememberedPin(id);
    return {connected:true,configured:true} as FamilyStatus;
  }
  if (!native && action === "resume-profile" && id) {
    const pin = await rememberedPin(id);
    if (!pin) throw new Error("Escribe el PIN del perfil.");
    try {
      return await sendFamilyRequest("unlock", {profileId:id,pin});
    } catch (error) {
      if (/pin.*(?:incorrecto|no es correcto|cambió)|perfil (?:no existe|no está en el grupo)/i.test((error as Error).message))
        await saveRememberedPin(id).catch(()=>{});
      throw error;
    }
  }
  const result = await sendFamilyRequest(action, values, signal);
  const selected = result.selected ?? id;
  if (!native && selected && providedPin && ["login","unlock","add","claim","pin"].includes(action)) {
    try {
      if (remember !== undefined) {
        if (remember || await rememberedPin(selected)) await saveRememberedPin(selected, remember ? providedPin : undefined);
      } else if (["claim","pin"].includes(action) && await rememberedPin(selected)) {
        await saveRememberedPin(selected, providedPin);
      }
    } catch { result.rememberError = remember === true; }
  }
  return result;
}

async function sendFamilyRequest(action:string,values:object,signal?:AbortSignal) {
  const response = await fetch("/api/family", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...values }),
  });
  const result = await response.json();
  if (!response.ok || result.error) throw new Error(result.error || "No se pudo conectar con el grupo.");
  return result as FamilyStatus & { code?: string };
}

