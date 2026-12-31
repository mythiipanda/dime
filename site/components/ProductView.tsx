import { publicAsset } from "@/lib/public-asset";

export function ProductView({ view, alt, backdrop = "clay" }: {
  view: string;
  alt: string;
  backdrop?: "clay" | "harbor";
}) {
  return (
    <picture className="product-view" style={{ backgroundImage: `url(${publicAsset(`/media/${backdrop}.webp`)})` }}>
      <source media="(max-width: 639px)" width={768} height={896} srcSet={publicAsset(`/media/${view}-mobile.png`)} />
      <img src={publicAsset(`/media/${view}.png`)} alt={alt} width={1856} height={1160} loading="lazy" decoding="async" />
    </picture>
  );
}
