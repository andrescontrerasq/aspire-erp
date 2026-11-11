import type { Metadata } from "next";
import { Montserrat, Ubuntu } from "next/font/google";
import { connection } from "next/server";
import type { ReactNode } from "react";
import "./globals.css";

const montserrat = Montserrat({
  subsets: ["latin"],
  variable: "--font-montserrat",
  display: "swap",
});

const ubuntu = Ubuntu({
  subsets: ["latin"],
  weight: ["400", "500", "700"],
  style: ["normal", "italic"],
  variable: "--font-ubuntu",
  display: "swap",
});

export const metadata: Metadata = {
  title: { default: "Aspire ERP", template: "%s · Aspire ERP" },
  robots: { index: false, follow: false },
};

// La CSP lleva un nonce por solicitud: todas las páginas se generan al pedirlas.
export default async function RootLayout({ children }: { children: ReactNode }) {
  await connection();
  return (
    <html lang="es-PE" className={`${montserrat.variable} ${ubuntu.variable}`}>
      <body>{children}</body>
    </html>
  );
}
