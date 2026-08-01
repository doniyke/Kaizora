"use client";

import * as React from "react";

/**
 * Stand-in for the Base44 build's `@/components/ui/image`.
 *
 * That component existed to rewrite Wix Media Platform URLs
 * (media.base44.com / static.wixstatic.com) into resized, WebP-encoded
 * `/v1/` transform URLs. Kaizora serves its images from Supabase storage and
 * Unsplash, so no URL the outer pages reference is ever eligible for that
 * path — the original fell through to a plain <img> for every one of them.
 *
 * This keeps the parts that actually applied: the prop signature the ported
 * sections already pass, the fallback-on-error swap, and `fittingType`
 * mapped onto object-fit (the original expressed the same intent
 * server-side via fill/fit transforms).
 */

const FALLBACK_IMAGE_URL =
  "https://static.wixstatic.com/media/12d367_4f26ccd17f8f4e3a8958306ea08c2332~mv2.png";

type ImageProps = Omit<React.ImgHTMLAttributes<HTMLImageElement>, "src"> & {
  src?: string;
  fittingType?: "fill" | "fit";
};

export const Image = React.forwardRef<HTMLImageElement, ImageProps>(
  ({ src, fittingType = "fill", className, alt = "", ...props }, ref) => {
    const [imgSrc, setImgSrc] = React.useState(src ?? FALLBACK_IMAGE_URL);

    React.useEffect(() => {
      setImgSrc(src ?? FALLBACK_IMAGE_URL);
    }, [src]);

    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        ref={ref}
        src={imgSrc}
        alt={alt}
        className={[
          className,
          fittingType === "fit" ? "object-contain" : "object-cover",
        ]
          .filter(Boolean)
          .join(" ")}
        onError={() => setImgSrc(FALLBACK_IMAGE_URL)}
        {...props}
      />
    );
  }
);

Image.displayName = "Image";
