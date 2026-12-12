import Image from "next/image";

export default function CloudForgeBrand({ full = false }: { full?: boolean }) {
  return full ? (
    <figure className="cloudforge-brand-full">
      <Image unoptimized src="/branding/cloudforge.webp" width={800} height={533}
        alt="CloudForge. Built to Connect. Engineered to Perform." />
    </figure>
  ) : (
    <Image unoptimized className="cloudforge-brand-compact" src="/branding/cloudforge-wordmark.webp"
      width={440} height={71} alt="CloudForge" />
  );
}
