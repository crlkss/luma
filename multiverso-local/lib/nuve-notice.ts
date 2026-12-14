export const nuveNoticeMessage="Nuve+ envió un aviso en lugar del video. Revisa si tu cuenta alcanzó el límite de reproducción.";

export function nuveNotice(source: {provider?:string;providerId?:string;name?:string;sizeBytes?:number}, duration:number) {
  if(!Number.isFinite(duration)||duration<=0||duration>25)return false;
  if(source.providerId!=="943f5671-9627-433f-87db-1f11b8bb4197"&&!/^nuve\s*\+/i.test(source.provider||""))return false;
  return (source.sizeBytes??0)>=100*1024**2||/\b\d+(?:[.,]\d+)?\s*(?:GB|GiB)\b/i.test(source.name||"");
}
