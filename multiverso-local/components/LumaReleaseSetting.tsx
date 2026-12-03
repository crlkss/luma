"use client";

import {useEffect, useState} from "react";

type ReleaseInfo = {version: string; updatedAt: string | null};

export default function LumaReleaseSetting() {
  const [release, setRelease] = useState<ReleaseInfo>();
  useEffect(() => {
    const bridge = (window as Window & {
      multiversoDesktop?: {releaseInfo?: () => Promise<ReleaseInfo>};
    }).multiversoDesktop;
    let mounted = true;
    void bridge?.releaseInfo?.().then(info => {
      if (mounted) setRelease(info);
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);
  if (!release) return null;

  const date = release.updatedAt && new Date(release.updatedAt);
  return <p className="muted">
    <strong>Luma {release.version}</strong>
    {date && <> · Actualizado el <time dateTime={date.toISOString()}>
      {new Intl.DateTimeFormat("es-MX", {dateStyle: "long"}).format(date)}
    </time></>}
  </p>;
}
