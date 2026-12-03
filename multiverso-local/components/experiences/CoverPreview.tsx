"use client";

import { useEffect, useRef, useState } from "react";
import type { Media } from "@/lib/types";

export function useCoverPreview() {
  const [hovered, setHovered] = useState<string>();
  return {
    hovered,
    enter: (key: string, pointer: string) => {
      if (pointer === "mouse" && matchMedia("(hover: hover) and (prefers-reduced-motion: no-preference)").matches) {
        setHovered(key);
      }
    },
    leave: () => setHovered(undefined),
  };
}

export default function CoverPreview({ media, cover }: { media: Media; cover: string }) {
  const [url, setUrl] = useState<string>();
  const [visible, setVisible] = useState(false);
  const [images, setImages] = useState<string[]>([]);
  const [photo, setPhoto] = useState(0);
  const [photoReady, setPhotoReady] = useState(false);
  const [finished, setFinished] = useState(false);
  const fallback = useRef<() => void>(() => {});
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    const alternate = [media.backdrop, media.poster].find(path => path && path !== cover);
    const query = new URLSearchParams({
      type: media.type, tmdb: String(media.id), art: "/" + (cover.split("/").pop() || ""),
    });
    const eligible = Number.isSafeInteger(media.id) && media.id > 0 && media.id < 1e12;
    const showImages = (paths: string[]) => {
      if (!controller.signal.aborted) setImages(paths.length ? paths : alternate ? [alternate] : []);
    };
    async function lookup(imagesOnly = false) {
      if (!eligible) { showImages([]); return; }
      try {
        const params = new URLSearchParams(query);
        if (imagesOnly) params.set("images", "1");
        const response = await fetch(`/api/jellyfin-preview?${params}`, { signal: controller.signal });
        const data = response.status === 200 ? await response.json() : {};
        if (controller.signal.aborted) return;
        if (!imagesOnly && typeof data.url === "string" && data.url.startsWith("/api/jellyfin-preview?clip=")) {
          setUrl(data.url);
        } else {
          showImages(Array.isArray(data.images) ? data.images : []);
        }
      } catch { showImages([]); }
    }
    fallback.current = () => { void lookup(true); };
    const timer = setTimeout(() => void lookup(), 550);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [media.id, media.type, media.backdrop, media.poster, cover]);

  useEffect(() => {
    if (!url) return;
    const element = video.current;
    if (!element) return;
    let cancelled = false;
    let failed = false;
    const nextFormat = () => {
      if (cancelled || failed) return;
      failed = true;
      setVisible(false);
      if (!url.includes("&format=")) setUrl(url + "&format=mp4");
      else { setUrl(undefined); fallback.current(); }
    };
    element.addEventListener("error", nextFormat);
    const timer = setTimeout(() => {
      if (element.currentTime === 0) nextFormat();
    }, 6500);
    void element.play().catch(error => { if (error.name !== "AbortError") nextFormat(); });
    return () => {
      cancelled = true;
      clearTimeout(timer);
      element.removeEventListener("error", nextFormat);
      element.pause();
    };
  }, [url]);

  useEffect(() => {
    if (!photoReady || !images[photo + 1]) return;
    const timer = setTimeout(() => { setPhotoReady(false); setPhoto(index => index + 1); }, 2500);
    return () => clearTimeout(timer);
  }, [photo, photoReady, images]);

  function finish() {
    setVisible(false);
    setFinished(true);
    video.current?.pause();
  }
  if (url) return <video key={url} ref={video} className="cover-preview" data-playing={visible} src={url}
    muted autoPlay playsInline disablePictureInPicture aria-hidden="true"
    onPlaying={() => { if (!finished) setVisible(true); }} onEnded={finish}
    onTimeUpdate={event => { if (event.currentTarget.currentTime >= 12) finish(); }} />;
  if (!images[photo]) return null;
  return <img key={images[photo]} className="cover-preview" data-playing={photoReady}
    src={images[photo]} alt="" onLoad={() => setPhotoReady(true)} onError={() => setPhoto(index => index + 1)} />;
}
