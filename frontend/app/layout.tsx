import "./globals.css";
import Tooltip from "./Tooltip";
export const metadata = { title: "PCB Design Studio" };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@400;600&family=JetBrains+Mono&display=swap" /></head><body>{children}<Tooltip /></body></html>;
}
