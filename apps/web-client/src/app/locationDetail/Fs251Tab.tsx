import type { LocationCertificate } from '@erp-ocr/contract/core';
import { useLingui } from '@lingui/react/macro';
import { useState } from 'react';

import { ApiErrorAlert } from '../../components/ApiErrorAlert';
import { buttonClass, primaryButtonClass } from '../../components/buttonStyles';
import { formatDay, formatDayTime, InfoCard, InfoGrid, InfoItem } from '../../components/Detail';
import { inputClass } from '../../components/Field';
import { InspectionItems } from '../../components/InspectionItems';
import { Muted } from '../../components/Section';
import { useLocationCertificates } from '../../hooks/fetch/use-locations';
import { userFilePageUrl, userFileUrl } from '../../lib/core-server/client';
import { AddCertificateDialog } from './AddCertificateDialog';

/** A certificate as the selector lists it: its code and issue date, as the dashboard's `getDisplayText`. */
const optionText = ({ attachment, certificate }: LocationCertificate, unset: string) =>
  `${attachment.code} (${formatDay(certificate.issuedAt) ?? unset})`;

/** The page or pages of the upload the certificate is on, opened at its first page; an added file opens whole. */
const fileUrl = ({ attachment }: LocationCertificate) =>
  attachment.fileType === 'pdf' && attachment.page !== null
    ? userFilePageUrl(attachment.file.toHexString(), attachment.page)
    : userFileUrl(attachment.file.toHexString());

/**
 * The dashboard's FS251 資訊 tab (`AttachmentInfoTab` for certificates): the certificates filed under the site from
 * FS251 uploads, and those added with 新增 FS251. The chosen one's file is shown beside its details, dates and
 * Parts 1–3.
 */
export function Fs251Tab({ locationId }: { locationId: string }) {
  const { t } = useLingui();
  const { certificates, loading, error, refetch } = useLocationCertificates(locationId);
  const [selectedId, setSelectedId] = useState<string>();
  const [adding, setAdding] = useState(false);
  const addButton = (
    <button
      type="button"
      className={`${primaryButtonClass} inline-flex items-center gap-1`}
      onClick={() => setAdding(true)}
    >
      <span className="i-tabler-plus block" aria-hidden />
      {t`Add FS251`}
    </button>
  );
  const addDialog = adding && (
    <AddCertificateDialog locationId={locationId} onClose={() => setAdding(false)} onAdded={setSelectedId} />
  );

  if (error) {
    return (
      <div>
        <ApiErrorAlert error={error} />
        <button type="button" className={`${buttonClass} mt-3`} onClick={() => void refetch()}>
          {t`Try again`}
        </button>
      </div>
    );
  }
  if (loading || !certificates) return <Muted>{t`Loading data…`}</Muted>;
  if (!certificates.length) {
    return (
      <div className="flex flex-col items-center gap-2 py-12 text-center">
        <span className="i-tabler-certificate-off block text-3xl text-fg-subtle" aria-hidden />
        <p className="m-0 font-600">{t`No FS251 uploaded yet`}</p>
        <Muted>{t`FS251 certificates appear here once an upload is filed under this location or one is added.`}</Muted>
        <div className="mt-2">{addButton}</div>
        {addDialog}
      </div>
    );
  }

  const selected =
    certificates.find(({ attachment }) => attachment._id.toHexString() === selectedId) ?? certificates[0]!;
  const { attachment, certificate } = selected;
  const count = certificates.length;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
      <section className="flex flex-col rounded-lg border border-border bg-surface shadow-sm xl:col-span-7">
        <div className="flex flex-wrap items-center gap-2 p-3">
          {count > 1 && <span className="whitespace-nowrap text-sm text-fg-muted">{t`${count} in total`}</span>}
          <select
            className={`${inputClass} min-w-0 flex-1`}
            aria-label={t`Choose an FS251`}
            value={attachment._id.toHexString()}
            onChange={(event) => setSelectedId(event.target.value)}
          >
            {certificates.map((item) => (
              <option key={item.attachment._id.toHexString()} value={item.attachment._id.toHexString()}>
                {optionText(item, t`Not set`)}
              </option>
            ))}
          </select>
          <a
            href={fileUrl(selected)}
            target="_blank"
            rel="noopener noreferrer"
            className={`${buttonClass} inline-flex items-center gap-1 no-underline`}
          >
            <span className="i-tabler-zoom-in block" aria-hidden />
            {t`Enlarge`}
          </a>
          {addButton}
        </div>
        <div className="min-h-[500px] flex-1 overflow-auto border-t border-border bg-bg-subtle">
          {attachment.fileType === 'pdf' ? (
            <iframe
              key={attachment._id.toHexString()}
              src={fileUrl(selected)}
              title={t`FS251 file`}
              className="block h-[70vh] min-h-[500px] w-full border-0"
            />
          ) : (
            <img src={fileUrl(selected)} alt={t`FS251 file`} className="block h-auto w-full object-contain" />
          )}
        </div>
      </section>

      <div className="flex flex-col gap-4 xl:col-span-5">
        <section className="rounded-lg border border-border bg-surface p-4 shadow-sm">
          <InfoGrid>
            <InfoItem label={t`Attachment code`} value={attachment.code} />
            <InfoItem label={t`File type`} value={attachment.fileType} />
            <InfoItem label={t`Revision`} value={`v${attachment.revision}`} />
            <InfoItem label={t`Updated`} value={formatDayTime(attachment.updatedAt)} />
          </InfoGrid>
        </section>
        <InfoCard title={t`FS251 information`} icon="i-tabler-certificate" iconColor="text-pink">
          <InfoGrid>
            <InfoItem label={t`Issue date`} value={formatDay(certificate.issuedAt)} />
            <InfoItem label={t`FS251 expiry date`} value={formatDay(certificate.deadlineAt)} />
          </InfoGrid>
          <p className="mb-0 mt-3 text-xs text-fg-muted">
            {t`Issued on the earliest Part 1 completion date, expiring a year less a day later.`}
          </p>
        </InfoCard>
        <InspectionItems key={attachment._id.toHexString()} certificate={certificate} />
      </div>
      {addDialog}
    </div>
  );
}
