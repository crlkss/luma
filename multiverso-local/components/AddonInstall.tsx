"use client";

import {useState} from "react";
import {Plus} from "lucide-react";

export default function AddonInstall({platform, install}: {
  platform: "stremio" | "nuvio";
  install: (url:string, platform:"stremio"|"nuvio") => Promise<void>;
}) {
  const [saving,setSaving]=useState(false);
  const [error,setError]=useState("");
  return <form className="form addon-install" onSubmit={async event=>{
    event.preventDefault();
    if(saving)return;
    const form=event.currentTarget;
    const url=String(new FormData(form).get("manifest")??"").trim();
    if(!url)return;
    setSaving(true);
    setError("");
    try {
      await install(url,platform);
      form.reset();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {setSaving(false);}
  }}>
    <label>
      Enlace del complemento
      <input name="manifest" type="password" required maxLength={3000}
        placeholder="https://…/manifest.json" inputMode="url" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}/>
    </label>
    <button type="submit" className="btn primary" disabled={saving}><Plus size={16}/>
      {saving?"Verificando…":"Añadir y activar"}
    </button>
    {error&&<p className="addon-install-error" role="alert">{error}</p>}
  </form>;
}
