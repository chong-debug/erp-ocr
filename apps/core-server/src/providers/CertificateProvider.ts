import { readFile } from 'node:fs/promises';

import type { CertificateInitFields, CertificateReading } from '@erp-ocr/contract/core';
import { AttachmentRepository, CertificateRepository, LocationRepository } from '@erp-ocr/db/core';
import { conflict, notFound } from '@erp-ocr/http';
import type { Certificate } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { MONGO_CLIENT } from '@jig-software/mongo-di';
import type { FileInfo } from '@jig-software/trest-core';
import type { ObjectId } from 'bson';
import { type ClientSession, type MongoClient, MongoServerError } from 'mongodb';

import { AppConfig } from '../config';
import { READ_MS_PER_PAGE, readCertificate } from '../fs251/certificateReading';
import { Fs251PageReader } from '../fs251/pageReader';
import { deadlineFrom } from '../fs251/recordRows';
import { UserFileProvider } from './UserFileProvider';

/** How long the add dialog's reading may take before the request gives up; three pages take about two minutes. */

const DUPLICATE_KEY = 11000;

/**
 * FS251 certificates added to a site by hand, as saferp's `CertificateProvider` stores them: an `attachment` record
 * linking the file to the site and a `certificate` record with its dates and Parts 1–3.
 */
export class CertificateProvider {
  @Inject() declare private locationRepository: LocationRepository;
  @Inject() declare private attachmentRepository: AttachmentRepository;
  @Inject() declare private certificateRepository: CertificateRepository;
  @Inject() declare private userFileProvider: UserFileProvider;
  @Inject() declare private fs251PageReader: Fs251PageReader;
  @Inject() declare private appConfig: AppConfig;
  @Inject(MONGO_CLIENT()) declare private client: MongoClient;

  /** Read an FS251 file with local OCR while the request waits, to fill the add dialog; nothing is stored. */
  async read(upload: FileInfo): Promise<CertificateReading> {
    const [checked] = await this.userFileProvider.check([upload], true);
    const { maxFilePages } = this.appConfig.fs251;
    // Every page is read, so the time allowed grows with the pages; the file's pages are known once it is open.
    const controller = new AbortController();
    const session = this.fs251PageReader.session();
    let timer: NodeJS.Timeout | undefined;
    try {
      const file = await session.open(await readFile(checked!.upload.path), checked!.contentType, controller.signal);
      const pages = Math.min(file.pages.length, maxFilePages);
      timer = setTimeout(
        () => controller.abort(new Error('Reading the file took too long.')),
        pages * READ_MS_PER_PAGE,
      );
      try {
        return await readCertificate(file, controller.signal, maxFilePages);
      } finally {
        await file.close();
      }
    } finally {
      clearTimeout(timer);
      await session.close();
    }
  }

  /**
   * saferp `CertificateProvider.create`: store the file, link it to the site as the next revision of its attachments
   * and store the certificate. Without an expiry date it expires a year less a day after its issue date; with
   * `updateLocationFs251Deadline` the site takes that date as its FS251 expiry date.
   */
  async create(fields: CertificateInitFields, upload: FileInfo, uploadedBy: ObjectId): Promise<Certificate> {
    const { location, code, remark, predecessor, ...init } = fields.data;
    const site = await this.locationRepository.findOne({ _id: location });
    if (!site) throw notFound('Location', location.toHexString());
    const codeTaken = () => conflict(`The attachment code ${code} is already used; choose another.`);
    if (await this.attachmentRepository.findOne({ groupId: site.groupId, code })) throw codeTaken();
    const [checked] = await this.userFileProvider.check([upload], true);
    const [file] = await this.userFileProvider.store([checked!], 'CertificateSignatureImage', uploadedBy);
    const deadlineAt = init.deadlineAt ?? (init.issuedAt ? deadlineFrom(init.issuedAt) : null);
    try {
      return await this.transact(async (session) => {
        const [latest] = await this.attachmentRepository.find(
          { groupId: site.groupId, 'links.location': site._id },
          { sort: { revision: -1 }, limit: 1, session },
        );
        const attachment = await this.attachmentRepository.create(
          {
            type: 'certificate',
            links: [{ location: site._id }],
            file: file!._id,
            fileType: file!.contentType === 'application/pdf' ? 'pdf' : 'image',
            groupId: site.groupId,
            contract: site.contract,
            code,
            revision: (latest?.revision ?? -1) + 1,
            remark: remark ?? null,
            predecessor: predecessor ?? false,
          },
          { session },
        );
        const certificate = await this.certificateRepository.create(
          {
            attachment: attachment._id,
            inspectionItems: init.inspectionItems,
            installationWorks: init.installationWorks ?? null,
            defects: init.defects ?? null,
            signatureImageId: init.signatureImageId ?? null,
            issueBy: init.issueBy ?? null,
            issuedAt: init.issuedAt ?? null,
            deadlineAt,
            signedBy: init.signedBy ?? null,
          },
          { session },
        );
        if (fields.updateLocationFs251Deadline === 'true') {
          await this.locationRepository.updateOne(
            { _id: site._id },
            { $set: { fs251DeadlineAt: deadlineAt, updatedAt: new Date() } },
            { session },
          );
        }
        return certificate;
      });
    } catch (error) {
      // Another request took the code between the check and the insert.
      if (error instanceof MongoServerError && error.code === DUPLICATE_KEY) throw codeTaken();
      throw error;
    }
  }

  private transact<T>(action: (session: ClientSession) => Promise<T>): Promise<T> {
    return this.client.withSession((session) => session.withTransaction(() => action(session)));
  }
}
