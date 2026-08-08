import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "汽车线束产线看板盒子 · V1数字样机",
  description: "离线工控看板盒子全功能仿真。",
  icons: {
    icon: "/favicon.svg",
    shortcut: "/favicon.svg",
  },
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="zh-CN">
      <body>{children}</body>
    </html>
  );
}
