import type { Metadata } from "next";
import "./globals.css";

const tagline = "Built to Connect. Engineered to Perform.";
const brandTitle = `CloudForge | ${tagline}`;

export const metadata: Metadata = {
  title: brandTitle,
  description: "CloudForge connects inventory, engineering, production, maintenance, and field service. Developed by Delphia Designs.",
  metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"),
  alternates: {
    canonical: "/",
  },
  icons: { apple: "/branding/cloudforge-icon.png" },
  openGraph: {
    title: brandTitle,
    description: "Inventory, engineering, production, and field service operations.",
    url: "/",
    siteName: "CloudForge",
    images: [{ url: "/branding/cloudforge-social.jpg", width: 1200, height: 630, alt: "CloudForge" }],
    type: "website",
  },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">
        {children}
        <footer className="cloudforge-footer">
          <p><strong>{tagline}</strong></p>
          <p>Developed by Delphia Designs.</p>
        </footer>
      </body>
    </html>
  );
}
