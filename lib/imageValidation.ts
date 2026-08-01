export const IMAGE_UPLOAD_RULES = {
  minWidth: 256,
  minHeight: 256,
  maxAspectRatio: 3,
} as const;

export type ImageValidationResult = {
  width: number;
  height: number;
  imageFit: "contain";
};

async function getImageDimensions(file: File): Promise<{
  width: number;
  height: number;
}> {
  const objectUrl = URL.createObjectURL(file);

  try {
    const dimensions = await new Promise<{ width: number; height: number }>(
      (resolve, reject) => {
        const image = new Image();
        image.onload = () =>
          resolve({
            width: image.naturalWidth,
            height: image.naturalHeight,
          });
        image.onerror = () =>
          reject(new Error("Unable to read image dimensions."));
        image.src = objectUrl;
      },
    );

    return dimensions;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function validateImageFile(
  file: File,
): Promise<ImageValidationResult | null> {
  if (!file.type.toLowerCase().startsWith("image/")) {
    return null;
  }

  const { width, height } = await getImageDimensions(file);
  const shortSide = Math.max(1, Math.min(width, height));
  const longSide = Math.max(width, height);
  const aspectRatio = longSide / shortSide;

  if (
    width < IMAGE_UPLOAD_RULES.minWidth ||
    height < IMAGE_UPLOAD_RULES.minHeight
  ) {
    throw new Error(
      `Image must be at least ${IMAGE_UPLOAD_RULES.minWidth}x${IMAGE_UPLOAD_RULES.minHeight}px. Received ${width}x${height}px.`,
    );
  }

  if (aspectRatio > IMAGE_UPLOAD_RULES.maxAspectRatio) {
    throw new Error(
      `Image aspect ratio is too extreme at ${width}x${height}px. Use something within ${IMAGE_UPLOAD_RULES.maxAspectRatio}:1.`,
    );
  }

  return {
    width,
    height,
    imageFit: "contain",
  };
}
