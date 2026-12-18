import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "WorkAsis",
  description: "个人工作台",
};

const themeInit = `try{var t=localStorage.getItem("theme");if(t==="dark"||(!t&&window.matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.classList.add("dark")}catch(e){}`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
      </head>
      <body
        style={{
          fontFamily: '-apple-system, "PingFang SC", sans-serif',
        }}
      >
        {children}
      </body>
    </html>
  );
}
