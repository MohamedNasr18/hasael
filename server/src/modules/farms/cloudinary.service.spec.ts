import { Writable } from 'node:stream';
import {
  BadGatewayException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Callback = (error?: unknown, data?: unknown) => void;
const sdk = vi.hoisted(() => ({
  upload: vi.fn<(options: object, callback: Callback) => void>(),
  destroy: vi.fn(),
  url: vi.fn(),
}));
vi.mock('cloudinary', () => ({
  v2: {
    uploader: {
      upload_stream: (options: object, callback: Callback) => {
        const stream = new Writable({
          write: (_chunk, _encoding, next) => next(),
          final: (done) => {
            sdk.upload(options, callback);
            done();
          },
        });
        return stream;
      },
      destroy: sdk.destroy,
    },
    url: sdk.url,
  },
}));

const { CloudinaryService, isPublicFarmImage } =
  await import('./cloudinary.service.js');

const id = 'hasael/farms/f/gallery/abc';
const delivered = (publicId = id) => ({
  secure_url:
    'https://res.cloudinary.com/demo/image/upload/v1/' + publicId + '.webp',
  format: 'webp',
  width: 4,
  height: 4,
  bytes: 40,
});

describe('CloudinaryService (SDK mocked, no network)', () => {
  const service = new CloudinaryService();
  beforeEach(() => {
    vi.stubEnv('CLOUDINARY_CLOUD_NAME', 'demo');
    vi.stubEnv('CLOUDINARY_API_KEY', 'key');
    vi.stubEnv('CLOUDINARY_API_SECRET', 'secret');
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetAllMocks();
  });

  it.each([
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
  ])('fails closed with 503 when %s is missing or blank', async (key) => {
    for (const value of ['', '   ']) {
      vi.stubEnv(key, value);
      expect(() => service.ensureConfigured()).toThrow(
        ServiceUnavailableException,
      );
      await expect(service.upload(id, Buffer.from('x'))).rejects.toThrow(
        ServiceUnavailableException,
      );
      await expect(service.destroy(id)).rejects.toThrow(
        ServiceUnavailableException,
      );
    }
    expect(sdk.upload).not.toHaveBeenCalled();
    expect(sdk.destroy).not.toHaveBeenCalled();
  });

  it('never puts credentials in error messages', () => {
    vi.stubEnv('CLOUDINARY_API_SECRET', '');
    try {
      service.ensureConfigured();
    } catch (error) {
      expect(String((error as Error).message)).not.toMatch(/key|demo/);
    }
  });

  it('uploads a public image without overwrite and returns its metadata', async () => {
    sdk.upload.mockImplementation((_options, done) =>
      done(undefined, delivered()),
    );
    await expect(service.upload(id, Buffer.from('x'))).resolves.toEqual({
      secureUrl: delivered().secure_url,
      format: 'webp',
      width: 4,
      height: 4,
      bytes: 40,
    });
    expect(sdk.upload.mock.calls[0][0]).toMatchObject({
      public_id: id,
      type: 'upload',
      overwrite: false,
      resource_type: 'image',
      secure: true,
    });
  });

  it('rejects an unexpected delivery URL', async () => {
    sdk.upload.mockImplementation((_options, done) =>
      done(undefined, delivered('someone/else')),
    );
    await expect(service.upload(id, Buffer.from('x'))).rejects.toThrow(
      BadGatewayException,
    );
  });

  it('maps credential rejections to 503 and other failures to 502', async () => {
    for (const code of [400, 401, 403, 404]) {
      sdk.upload.mockImplementationOnce((_options, done) =>
        done({ http_code: code, message: 'secret detail' }),
      );
      const error = await service.upload(id, Buffer.from('x')).catch((e) => e);
      expect(error).toBeInstanceOf(ServiceUnavailableException);
      expect(error.message).not.toMatch(/secret/);
    }
    sdk.upload.mockImplementationOnce((_options, done) =>
      done({ http_code: 500 }),
    );
    await expect(service.upload(id, Buffer.from('x'))).rejects.toThrow(
      BadGatewayException,
    );
  });

  it('destroys both delivery types and accepts "not found"', async () => {
    sdk.destroy
      .mockResolvedValueOnce({ result: 'ok' })
      .mockResolvedValueOnce({ result: 'not found' });
    await service.destroy(id);
    expect(sdk.destroy.mock.calls.map((call) => call[1].type)).toEqual([
      'upload',
      'authenticated',
    ]);
    sdk.destroy.mockResolvedValueOnce({ result: 'error' });
    await expect(service.destroy(id)).rejects.toThrow(BadGatewayException);
    sdk.destroy.mockRejectedValueOnce(new Error('network'));
    await expect(service.destroy(id)).rejects.toThrow(BadGatewayException);
  });

  it('recognises only this cloud’s unsigned image delivery URLs', () => {
    const secureUrl = delivered().secure_url;
    expect(isPublicFarmImage({ secureUrl, publicId: id })).toBe(true);
    expect(
      isPublicFarmImage({
        secureUrl: secureUrl.replace('demo', 'other'),
        publicId: id,
      }),
    ).toBe(false);
    expect(
      isPublicFarmImage({
        secureUrl: secureUrl.replace('.webp', '.svg'),
        publicId: id,
      }),
    ).toBe(false);
    expect(isPublicFarmImage({ secureUrl, publicId: '../x' })).toBe(false);
    vi.stubEnv('CLOUDINARY_CLOUD_NAME', ' ');
    expect(isPublicFarmImage({ secureUrl, publicId: id })).toBe(false);
  });
});
