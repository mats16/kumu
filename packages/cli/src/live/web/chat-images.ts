export const MAX_IMAGES = 4, IMAGE_MB = 5;
export const IMAGE_FORMATS = { "image/png": "png", "image/jpeg": "jpeg", "image/gif": "gif", "image/webp": "webp" } as const;
export const isImageType = (type: string): type is keyof typeof IMAGE_FORMATS => Object.hasOwn(IMAGE_FORMATS, type);
