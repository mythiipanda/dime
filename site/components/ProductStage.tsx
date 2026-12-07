"use client";

import { useReducedMotion } from "@/lib/hooks/use-reduced-motion";
import { publicAsset } from "@/lib/public-asset";

type ProductStageProps =
  | {
      kind: "video";
      src: string;
      poster: string;
      mobileSrc?: string;
      alt: string;
      aspectClass?: string;
      fadeBottom?: boolean;
    }
  | {
      kind: "image";
      src: string;
      mobileSrc?: string;
      alt: string;
      aspectClass?: string;
      fadeBottom?: boolean;
    };

export function ProductStage(props: ProductStageProps) {
  const reduce = useReducedMotion();

  return (
    <div className="stage-frame rounded-2xl p-1.5 sm:p-2">
      {props.mobileSrc && (
        <div className="relative w-full overflow-hidden rounded-xl border border-white/[0.08] bg-[#0c0d0f] sm:hidden">
          <img
            src={publicAsset(props.mobileSrc)}
            alt={props.alt}
            className="block h-auto w-full"
          />
        </div>
      )}

      <div
        className={`relative w-full overflow-hidden rounded-xl border border-white/[0.08] bg-[#0c0d0f] ${props.mobileSrc ? "hidden sm:block" : ""} ${props.aspectClass ?? "aspect-[16/9]"}`}
      >
        {props.kind === "video" && !reduce ? (
          <video
            src={publicAsset(props.src)}
            poster={publicAsset(props.poster)}
            autoPlay
            muted
            loop
            playsInline
            preload="metadata"
            aria-label={props.alt}
            className="h-full w-full object-cover object-top"
          />
        ) : (
          <img
            src={publicAsset(props.kind === "video" ? props.poster : props.src)}
            alt={props.alt}
            className="h-full w-full object-cover object-top"
          />
        )}
        {props.fadeBottom && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#08090a] via-[#08090a]/45 to-transparent"
          />
        )}
      </div>
    </div>
  );
}
