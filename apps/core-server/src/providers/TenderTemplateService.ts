import { TenderTableTemplateRepository } from '@erp-ocr/db/core';
import { badRequest } from '@erp-ocr/http';
import { TableTemplate, type TableTemplateBody, type TenderTemplateSource } from '@erp-ocr/schema';
import { Inject } from '@jig-software/mini-di';
import { ObjectId } from 'bson';

import { BUILTIN_TEMPLATES } from '../tender/tableTemplates';

/** The highest version of each template id. */
function latest(templates: readonly TableTemplate[]): TableTemplate[] {
  const byId = new Map<string, TableTemplate>();
  for (const template of templates) {
    const prior = byId.get(template.id);
    if (!prior || template.version > prior.version) byId.set(template.id, template);
  }
  return [...byId.values()];
}

/**
 * The table template registry, after the SAIF OCR PoC's `tender-templates.ts`: the built-in templates, plus templates
 * a model learned. A learned template starts as a draft of its contract and is approved for that contract when it
 * reads the section it was learned from. People do not see templates; they edit the keyword list, which gives every
 * template its column headers (`applyKeywords`).
 */
export class TenderTemplateService {
  @Inject() declare private tenderTableTemplateRepository: TenderTableTemplateRepository;

  /**
   * The templates a contract's tenders are parsed with: the built-in ones and those approved for the contract or for
   * every contract, each at its highest approved version.
   */
  async usable(contractId: ObjectId): Promise<TableTemplate[]> {
    const approved = await this.tenderTableTemplateRepository.find({
      status: 'approved',
      $or: [{ contractId }, { contractId: null }],
    });
    return latest([...BUILTIN_TEMPLATES, ...approved.map((r) => r.template)]);
  }

  /**
   * Store a template a model learned as a draft of the contract. Running the same job again returns the draft
   * already stored for that page section instead of adding another. A template that cannot be parsed with is refused.
   */
  async saveDraft(contractId: ObjectId, body: TableTemplateBody, source: TenderTemplateSource): Promise<TableTemplate> {
    const existing = await this.tenderTableTemplateRepository.findOne({
      contractId,
      'source.sourceKey': source.sourceKey,
      'source.page': source.page,
      'source.section': source.section,
    });
    if (existing) return existing.template;
    const template = this.checked({ ...body, id: `learned-${new ObjectId().toHexString()}`, version: 1 });
    await this.tenderTableTemplateRepository.create({
      templateId: template.id,
      version: template.version,
      contractId,
      status: 'draft',
      template,
      source,
      createdBy: null,
      approvedAt: null,
      approvedBy: null,
    });
    return template;
  }

  /**
   * Approve a draft a model learned for its contract, once it has read the section it was learned from; the parser
   * uses it for the contract's later tenders. An approved template stays as it is.
   */
  async approveLearned(contractId: ObjectId, templateId: string, version: number): Promise<TableTemplate | null> {
    const record = await this.tenderTableTemplateRepository.findOne({ templateId, version, contractId });
    if (!record) return null;
    if (record.status === 'draft') {
      await this.tenderTableTemplateRepository.persist({ ...record, status: 'approved', approvedAt: new Date() });
    }
    return record.template;
  }

  private checked(input: TableTemplate): TableTemplate {
    const parsed = TableTemplate.safeParse(input);
    if (!parsed.success) {
      throw badRequest(`The table template cannot be used: ${parsed.error.issues.map((i) => i.message).join(' ')}`);
    }
    return parsed.data;
  }
}
