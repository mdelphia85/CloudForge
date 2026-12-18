import Link from "next/link";
import CloudForgeBrand from "@/components/cloudforge-brand";

export default function NotFound() {
  return (
    <main className="auth-screen">
      <section className="auth-card">
        <CloudForgeBrand />
        <h1>Page not found</h1>
        <p className="subtitle">Check the address or return to the CloudForge workspace.</p>
        <Link href="/" className="font-semibold text-teal-800 underline">Return to CloudForge</Link>
      </section>
    </main>
  );
}
