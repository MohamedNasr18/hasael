function isPublicFarmImage({
  publicId,
  secureUrl,
}: {
  publicId: string;
  secureUrl: string;
}) {
  const cloud = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  if (!cloud || !/^[\w-]+(?:\/[\w-]+)*$/.test(publicId)) return false;
  const prefix = 'https://res.cloudinary.com/' + cloud + '/image/upload/';
  if (!secureUrl.startsWith(prefix)) return false;
  const path = secureUrl.slice(prefix.length).replace(/^v\d+\//, '');
  if (path.split('/').some((segment) => /^s--.+--$/.test(segment)))
    return false;
  return (
    path.startsWith(publicId + '.') &&
    /^(jpg|jpeg|png|webp|avif)$/.test(path.slice(publicId.length + 1))
  );
}

export const gallerySelect = {
  id: true,
  isCover: true,
  sortOrder: true,
  width: true,
  height: true,
  format: true,
  bytes: true,
  publicId: true,
  secureUrl: true,
} as const;

export const galleryOrder = [{ sortOrder: 'asc' }, { id: 'asc' }] as const;

export function presentFarmImage({
  publicId,
  secureUrl,
  ...metadata
}: {
  id: string;
  isCover: boolean;
  sortOrder: number;
  width: number;
  height: number;
  format: string;
  bytes: number;
  publicId: string;
  secureUrl: string;
}) {
  const url = isPublicFarmImage({ publicId, secureUrl }) ? secureUrl : null;
  return { ...metadata, url };
}

export function publicGallery(
  photos: Parameters<typeof presentFarmImage>[0][] = [],
) {
  const gallery = photos
    .map(presentFarmImage)
    .filter((photo) => photo.url !== null);
  return {
    gallery,
    coverImageUrl: gallery.find((photo) => photo.isCover)?.url ?? null,
  };
}
