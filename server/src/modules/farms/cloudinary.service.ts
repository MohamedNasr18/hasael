import {
  Injectable,
  ServiceUnavailableException,
  BadGatewayException,
} from '@nestjs/common';
import { v2 as cloud, type UploadApiResponse } from 'cloudinary';
// Never sign or convert authenticated assets for anonymous readers.
export function isPublicFarmImage({
  secureUrl,
  publicId,
}: {
  secureUrl: string;
  publicId: string;
}) {
  const name = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  if (!name || !/^[\w-]+(?:\/[\w-]+)*$/.test(publicId)) return false;
  const prefix = 'https://res.cloudinary.com/' + name + '/image/upload/';
  if (!secureUrl.startsWith(prefix)) return false;
  const path = secureUrl.slice(prefix.length).replace(/^v\d+\//, '');
  return (
    path.startsWith(publicId + '.') &&
    /^(jpg|jpeg|png|webp|avif)$/.test(path.slice(publicId.length + 1))
  );
}

@Injectable()
export class CloudinaryService {
  isPublicImage = isPublicFarmImage;

  private config() {
    const cloud_name = process.env.CLOUDINARY_CLOUD_NAME?.trim(),
      api_key = process.env.CLOUDINARY_API_KEY?.trim(),
      api_secret = process.env.CLOUDINARY_API_SECRET?.trim();
    if (!cloud_name || !api_key || !api_secret)
      throw new ServiceUnavailableException(
        'Cloudinary is not configured. Set the three Cloudinary credentials in the backend .env.',
      );
    return {
      cloud_name,
      api_key,
      api_secret,
      resource_type: 'image' as const,
      secure: true,
    };
  }
  ensureConfigured() {
    this.config();
  }
  async upload(publicId: string, buffer: Buffer) {
    const config = this.config();
    try {
      const result = await new Promise<UploadApiResponse>((resolve, reject) => {
        cloud.uploader
          .upload_stream(
            {
              ...config,
              type: 'upload',
              public_id: publicId,
              overwrite: false,
              timeout: 60000,
            },
            (error, data) => (error || !data ? reject(error) : resolve(data)),
          )
          .on('error', reject)
          .end(buffer);
      });
      const { secure_url, format, width, height, bytes } = result;
      if (!isPublicFarmImage({ secureUrl: secure_url, publicId }))
        throw new Error('Unexpected delivery URL');
      return { secureUrl: secure_url, format, width, height, bytes };
    } catch (e) {
      if (
        [400, 401, 403, 404].includes(
          Number((e as { http_code?: number })?.http_code),
        )
      )
        throw new ServiceUnavailableException(
          'Cloudinary rejected the upload. Check backend credentials and configuration.',
        );
      throw new BadGatewayException('Cloudinary upload failed');
    }
  }
  async destroy(publicId: string) {
    const config = this.config();
    try {
      // Cleanup jobs span both delivery types during the migration.
      for (const type of ['upload', 'authenticated'] as const) {
        const result = (await cloud.uploader.destroy(publicId, {
          ...config,
          type,
          invalidate: true,
        })) as { result: string };
        if (!['ok', 'not found'].includes(result.result)) throw Error();
      }
    } catch {
      throw new BadGatewayException('Cloudinary deletion failed');
    }
  }
  async download(photo: {
    publicId: string;
    secureUrl: string;
    format: string;
  }) {
    const url = isPublicFarmImage(photo)
      ? photo.secureUrl
      : cloud.url(photo.publicId, {
          ...this.config(),
          type: 'authenticated',
          format: photo.format,
          sign_url: true,
        });
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
      if (response.ok) return Buffer.from(await response.arrayBuffer());
    } catch {
      /* never expose signed URLs */
    }
    throw new BadGatewayException('Cloudinary photo unavailable');
  }
}
