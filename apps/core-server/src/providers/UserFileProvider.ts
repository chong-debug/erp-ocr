import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';

import { UserFileRepository } from '@erp-ocr/db/core';
import { badRequest, notFound, payloadTooLarge } from '@erp-ocr/http';
import type { FileType, UserFile } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import type { FileInfo } from '@jig-software/trest-core';
import type { ObjectId } from 'bson';

const MAX_PDF_BYTES = 50 * 1024 * 1024;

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

async function sha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Uploaded documents: metadata in `userFiles`, bytes in the `userFiles.bucket` GridFS bucket. */
export class UserFileProvider {
  @Inject() declare private userFileRepo: UserFileRepository;

  /** Check every upload is a PDF of 50 MB or less, then store them in order. */
  async storePdfs(uploads: readonly FileInfo[], type: FileType, uploadedBy: ObjectId): Promise<UserFile[]> {
    for (const upload of uploads) {
      if (upload.size > MAX_PDF_BYTES) throw payloadTooLarge('Choose PDF files of 50 MB or less.');
      if (!upload.size || !(await isPdf(upload.path))) throw badRequest('Uploads must be PDF files.');
    }
    const stored: UserFile[] = [];
    for (const upload of uploads) {
      const filename = (upload.name || 'document.pdf').slice(0, 255);
      const metadata = {
        type,
        filename,
        contentType: 'application/pdf',
        size: upload.size,
        sha256: await sha256(upload.path),
        uploadedBy,
      };
      stored.push(await this.userFileRepo.createAndAttach(metadata, createReadStream(upload.path), { filename }));
    }
    return stored;
  }

  async findOneOrFail(_id: ObjectId): Promise<UserFile> {
    const userFile = await this.userFileRepo.findOne({ _id });
    if (!userFile) throw notFound('user file', _id.toHexString());
    return userFile;
  }

  /** The stored bytes as a stream, for downloads. */
  async openDownloadStream(_id: ObjectId) {
    const userFile = await this.findOneOrFail(_id);
    const stream = this.userFileRepo.openDownloadStream(userFile);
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
    return this.userFileRepo.deleteMany({ _id: { $in: [...ids] } });
  }
}
