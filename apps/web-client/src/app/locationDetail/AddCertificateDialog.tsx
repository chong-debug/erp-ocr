import type { CertificateReading } from '@erp-ocr/contract/core';
import { useLingui } from '@lingui/react/macro';
import { ObjectId } from 'bson';
import { type FormEvent, useRef, useState } from 'react';
import { toast } from 'sonner';

import { ApiErrorAlert } from '../../components/ApiErrorAlert';
import { buttonClass, primaryButtonClass } from '../../components/buttonStyles';
import { Dialog } from '../../components/Dialog';
import { ReadOnlyField, TextField } from '../../components/Field';
import { FilePicker } from '../../components/FilePicker';
import { InspectionItems } from '../../components/InspectionItems';
import { useCertificateActions } from '../../hooks/actions/use-certificate-actions';

/** A date input's day, as stored: midnight UTC, as the scan's dates are read. */
const toDay = (date: Date | null | undefined) => (date ? date.toISOString().slice(0, 10) : '');
const fromDay = (day: string) => (day ? new Date(`${day}T00:00:00.000Z`) : null);

/** saferp's `computeFs251DeadlineFromIssuedAt`: a year less a day after the issue date; 29 February counts as the 28th. */
const deadlineOf = (issued: string) => {
  const date = fromDay(issued);
  if (!date) return '';
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCFullYear(date.getUTCFullYear() + 1);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay) - 1);
  return toDay(date);
};

/**
 * The dashboard's 新增 FS251 dialog (`AddCertificateDialog`). Choosing the file reads every page of it with tesseract while
 * the dialog waits, filling the code, dates and Parts 1–3 for a person to check. The organization and contact pickers are
 * left out, since erp-ocr has neither: the printed contractor and signatory are shown instead.
 */
export function AddCertificateDialog({
  locationId,
  onClose,
  onAdded,
}: {
  locationId: string;
  onClose: () => void;
  onAdded: (attachmentId: string) => void;
}) {
  const { t } = useLingui();
  const { readCertificate, isReading, readError, createCertificate, isCreating, createError } = useCertificateActions();
  const [file, setFile] = useState<File>();
  const [reading, setReading] = useState<CertificateReading>();
  const [code, setCode] = useState('');
  const [issued, setIssued] = useState('');
  const [deadline, setDeadline] = useState('');
  const [deadlineEdited, setDeadlineEdited] = useState(false);
  const [updateDeadline, setUpdateDeadline] = useState(true);
  const [predecessor, setPredecessor] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  // The latest file chosen: a reading of an earlier choice is dropped.
  const chosen = useRef<File>(undefined);

  const changeIssued = (day: string) => {
    setIssued(day);
    if (!deadlineEdited) setDeadline(deadlineOf(day));
  };

  const choose = (files: File[]) => {
    const next = files[0];
    chosen.current = next;
    setFile(next);
    setReading(undefined);
    if (!next) return;
    setCode(`CERT-${Date.now()}`);
    readCertificate(next).then(
      (read) => {
        if (chosen.current !== next) return;
        setReading(read);
        if (read.serialNumber) setCode(read.serialNumber);
        if (read.issuedAt) {
          setIssued(toDay(read.issuedAt));
          setDeadline(toDay(read.deadlineAt) || deadlineOf(toDay(read.issuedAt)));
          setDeadlineEdited(false);
        }
      },
      () => undefined,
    );
  };

  const required = t`This field is required.`;
  const errors = submitted
    ? {
        ...(!file && { file: required }),
        ...(!code.trim() && { code: required }),
        ...(!issued && { issued: required }),
        ...(!deadline && { deadline: required }),
      }
    : {};

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSubmitted(true);
    if (!file || !code.trim() || !issued || !deadline || isReading) return;
    createCertificate({
      data: {
        location: new ObjectId(locationId),
        code: code.trim(),
        remark: null,
        issueBy: null,
        signedBy: null,
        signatureImageId: null,
        issuedAt: fromDay(issued),
        deadlineAt: fromDay(deadline),
        inspectionItems: reading?.inspectionItems ?? [],
        installationWorks: reading?.installationWorks ?? [],
        defects: reading?.defects ?? [],
        predecessor,
      },
      updateLocationFs251Deadline: updateDeadline,
      file,
    }).then(
      (certificate) => {
        toast.success(t`FS251 added.`);
        onAdded(certificate.attachment.toHexString());
        onClose();
      },
      () => undefined,
    );
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="lg"
      title={t`Add FS251`}
      footer={
        <>
          <button type="button" className={buttonClass} onClick={onClose} disabled={isCreating}>
            {t`Cancel`}
          </button>
          <button
            type="submit"
            form="add-certificate"
            className={primaryButtonClass}
            disabled={isCreating || isReading}
          >
            {isCreating ? t`Adding…` : t`Add FS251`}
          </button>
        </>
      }
    >
      <form id="add-certificate" onSubmit={submit} noValidate className="flex flex-col gap-4">
        <div role="note" className="flex items-start gap-2 rounded-md bg-warning-soft px-3 py-2 text-sm text-warning">
          <span className="i-tabler-alert-circle mt-0.5 block flex-none" aria-hidden />
          {t`This only adds an FS251 certificate. To update a task's certificate, use the task list.`}
        </div>

        <div>
          <FilePicker
            id="add-certificate-file"
            label={t`FS251 file`}
            accept=".pdf,.png,.jpg,.jpeg"
            files={file ? [file] : []}
            disabled={isCreating}
            onChange={choose}
          />
          {errors.file && <p className="-mt-2 mb-0 text-xs text-danger">{errors.file}</p>}
          {isReading && (
            <p role="status" className="m-0 flex items-center gap-2 text-sm text-fg-muted">
              <span className="i-tabler-loader-2 block animate-spin" aria-hidden />
              {t`Reading every page of the file. This takes up to a minute a page.`}
            </p>
          )}
          {readError && (
            <>
              <ApiErrorAlert error={readError} />
              <p className="mb-0 mt-2 text-sm text-fg-muted">{t`The file could not be read; enter the details by hand.`}</p>
            </>
          )}
          {reading && reading.warnings.length > 0 && (
            <ul className="mb-0 mt-2 rounded-md bg-warning-soft py-2 pl-8 pr-3 text-sm text-warning">
              {reading.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <TextField
            label={t`Attachment code`}
            required
            value={code}
            error={errors.code}
            hint={t`The FS251 serial number when it was read.`}
            disabled={isReading}
            onChange={setCode}
          />
          <ReadOnlyField label={t`Signing date`} value={reading?.signingDate ?? '-'} />
          <TextField
            label={t`Issue date`}
            type="date"
            required
            value={issued}
            error={errors.issued}
            hint={t`The earliest Part 1 completion date.`}
            disabled={isReading}
            onChange={changeIssued}
          />
          <TextField
            label={t`FS251 expiry date`}
            type="date"
            required
            value={deadline}
            error={errors.deadline}
            hint={t`A year less a day after the issue date.`}
            disabled={isReading}
            onChange={(day) => {
              setDeadline(day);
              setDeadlineEdited(true);
            }}
          />
          <ReadOnlyField label={t`Issued by`} value={reading?.contractorName ?? '-'} />
          <ReadOnlyField label={t`Signed by`} value={reading?.signatoryName ?? '-'} />
        </div>

        <div className="flex flex-col gap-2 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={updateDeadline}
              onChange={(event) => setUpdateDeadline(event.target.checked)}
            />
            {t`Also update the location's FS251 expiry date`}
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={predecessor} onChange={(event) => setPredecessor(event.target.checked)} />
            {t`Mark as a legacy FS251`}
          </label>
        </div>

        {reading && <InspectionItems certificate={reading} />}
        <ApiErrorAlert error={createError} />
      </form>
    </Dialog>
  );
}
