import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';

import { UserFileRepository } from '@erp-ocr/db/core';
import { badRequest, notFound, payloadTooLarge } from '@erp-ocr/http';
import { DEFAULT_GROUP_ID, type FileType, UploadedUserFile, type UserFile } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import type { FileInfo } from '@jig-software/trest-core';
import type { ObjectId } from 'bson';
import sharp from 'sharp';

import { MAX_IMAGE_PIXELS } from '../fs251/pageImages';

const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

async function isPdf(path: string): Promise<boolean> {
  const file = await open(path);
  try {
    const head = Buffer.alloc(1024);
    const { bytesRead } = await file.read(head, 0, head.length, 0);
    return head.subarray(0, bytesRead).includes('%PDF-');
  } finally {
    await file.close();
  }
}

/** The image's content type, when sharp reads it as a PNG, JPEG or WebP within the pixel limit. */
async function imageType(path: string): Promise<string | null> {
  try {
    const { format } = await sharp(path, { limitInputPixels: MAX_IMAGE_PIXELS }).metadata();
    return format === 'png' ? 'image/png' : format === 'jpeg' ? 'image/jpeg' : format === 'webp' ? 'image/webp' : null;
  } catch {
    return null;
  }
}

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** An upload that passed the checks, with what storing it needs. */
export interface CheckedUpload {
  upload: FileInfo;
  filename: string;
  contentType: string;
  sha256: string;
}

/** Uploaded documents: metadata in `userFile`, bytes in the `userFile.bucket` GridFS bucket, as saferp stores them. */
export class UserFileProvider {
  @Inject() declare private userFileRepository: UserFileRepository;

  /**
   * Check every upload is a PDF (or, with `allowImages`, a PNG, JPEG or WebP image) of 50 MB or less, before any is
   * stored, and hash it.
   */
  async check(uploads: readonly FileInfo[], allowImages = false): Promise<CheckedUpload[]> {
    const checked: CheckedUpload[] = [];
    for (const upload of uploads) {
      if (upload.size > MAX_UPLOAD_BYTES) {
        throw payloadTooLarge(`Choose ${allowImages ? 'files' : 'PDF files'} of 50 MB or less.`);
      }
      const contentType = !upload.size
        ? null
        : (await isPdf(upload.path))
          ? 'application/pdf'
          : allowImages
            ? await imageType(upload.path)
            : null;
      if (!contentType) {
        throw badRequest(allowImages ? 'Uploads must be PDF, PNG, JPEG or WebP files.' : 'Uploads must be PDF files.');
      }
      const filename = (upload.name || (contentType === 'application/pdf' ? 'document.pdf' : 'image')).slice(0, 255);
      checked.push({ upload, filename, contentType, sha256: await sha256(upload.path) });
    }
    return checked;
  }

  /** Store checked uploads in order. */
  async store(uploads: readonly CheckedUpload[], type: FileType, uploadedBy: ObjectId): Promise<UploadedUserFile[]> {
    const stored: UploadedUserFile[] = [];
    for (const { upload, filename, contentType, sha256: hash } of uploads) {
      const metadata = {
        groupId: DEFAULT_GROUP_ID,
        type,
        filename,
        uploadedBy: uploadedBy.toHexString(),
        contentType,
        size: upload.size,
        sha256: hash,
      };
      const file = await this.userFileRepository.createAndAttach(metadata, createReadStream(upload.path), { filename });
      stored.push({ ...file, contentType, size: upload.size, sha256: hash });
    }
    return stored;
  }

  /** Check every upload is a PDF of 50 MB or less, then store them in order. */
  async storePdfs(uploads: readonly FileInfo[], type: FileType, uploadedBy: ObjectId): Promise<UploadedUserFile[]> {
    return this.store(await this.check(uploads), type, uploadedBy);
  }

  /**
   * Files erp-ocr uploaded for its jobs. A file without erp-ocr's content type, size and hash, such as one saferp
   * stored, is not one of them and fails the call.
   */
  async find(ids: readonly ObjectId[]): Promise<UploadedUserFile[]> {
    const files = await this.userFileRepository.find({ _id: { $in: [...ids] } });
    return files.map((file) => {
      const uploaded = UploadedUserFile.safeParse(file);
      if (!uploaded.success)
        throw new Error(`User file ${file._id.toHexString()} lacks its content type, size or hash.`);
      return uploaded.data;
    });
  }

  async findOneOrFail(_id: ObjectId): Promise<UserFile> {
    const userFile = await this.userFileRepository.findOne({ _id });
    if (!userFile) throw notFound('user file', _id.toHexString());
    return userFile;
  }

  /** The stored bytes as a stream, for downloads. */
  async openDownloadStream(_id: ObjectId) {
    const userFile = await this.findOneOrFail(_id);
    const stream = this.userFileRepository.openDownloadStream(userFile);
    if (!stream) throw notFound('user file content', _id.toHexString());
    return { userFile, stream };
  }

  /** The stored bytes in memory, for parsing. */
  async readContent(_id: ObjectId): Promise<Uint8Array> {
    const { stream } = await this.openDownloadStream(_id);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    return Buffer.concat(chunks);
  }

  deleteMany(ids: readonly ObjectId[]) {
    return this.userFileRepository.deleteMany({ _id: { $in: [...ids] } });
  }
}
