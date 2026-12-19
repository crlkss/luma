import type { Metadata } from "next";
import "video.js/dist/video-js.css";
import "./globals.css";
import "./clone-interfaces.css";
import "./player.css";
import "./catalog-discovery.css";
import "./experience-polish.css";
import "./refined-player.css";
import "./floating-player.css";
import "./immersive-experiences.css";
import "./minimal-home.css";
import "./interface-finish.css";
import "./menu-polish.css";
import "./prisma-playback-polish.css";
import "./prisma-catalog.css";
import "./community.css";
import "./live-tv.css";
import "./ai-curator.css";
import "./lumine-profile.css";
import "./cast.css";
import "./prisma-ambient-finish.css";
import "./player-menus.css";
import "./settings-polish.css";
import "./family.css";
import "./profile-auth.css";
import "./setup-guide.css";
import "./catalog-motion.css";
export const metadata: Metadata = {
  icons: {icon:"/prisma-mark.svg"},
  title: "Luma",
  description:
    "Cine, series y biblioteca personal en Luma.",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
