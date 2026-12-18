import { newLocationDefaults } from '@erp-ocr/schema';
import type { Fs251Record, Fs251VisionResponse, GeoEvidence, Location } from '@erp-ocr/schema';
import { ObjectId } from 'bson';
import { describe, expect, it } from 'vitest';

import { geocodePremises } from '../../src/fs251/als';
import { extractFields } from '../../src/fs251/certificateFields';
import { authorizedSignatory, companyName } from '../../src/fs251/contractor';
import { automaticSelection, buildingQuery, makeEvidence, parseSuggestions } from '../../src/fs251/geography';
import { type MatchInput, type MatchLocation, matchRecord, structureIds } from '../../src/fs251/matching';
import {
  modelCompatible,
  type ModelInfo,
  parseKeyBudget,
  requestBound,
  resolveReasoningEffort,
} from '../../src/fs251/openRouter';
import { chooseOrientation, type OrientationProbe } from '../../src/fs251/orientation';
import {
  certificateDeadline,
  filledSite,
  parsePrintedDate,
  siteAddressLines,
  siteChineseAddress,
} from '../../src/fs251/siteFields';
import { part1Codes, suggestSiteType, suggestedType } from '../../src/fs251/siteType';
import { findSameSite, joinedAddress, nextSiteCode, siteAddress, siteSimilarity } from '../../src/fs251/sublocation';
import { applyVision } from '../../src/fs251/vision';
import { inverseFrequencies, normalize, terms, weightedWording } from '../../src/fs251/wording';
import { acceptedType, recordStanding } from '../../src/providers/Fs251RecordProvider';

const location = (overrides: Partial<MatchLocation> = {}): MatchLocation => ({
  _id: new ObjectId(),
  contractualCode: 'A1.2',
  contractualName: 'Prince of Wales Hospital – Special Blk',
  geometry: null,
  ...overrides,
});

const input = (premises: string, overrides: Partial<MatchInput> = {}): MatchInput => ({
  premises,
  warnings: [],
  geography: [],
  ...overrides,
});

/** An ALS answer with one building. */
function als(name = 'Site A', lat = '22.3', lon = '114.1', geo = 'address-A') {
  return {
    SuggestedAddress: [
      {
        Address: {
          PremisesAddress: {
            EngPremisesAddress: { BuildingName: name },
            ChiPremisesAddress: { BuildingName: '甲地點' },
            GeoAddress: geo,
            GeospatialInformation: [{ Latitude: lat, Longitude: lon }],
          },
        },
        ValidationInformation: { Score: '90' },
      },
    ],
  };
}

describe('FS251 matching', () => {
  const pwh = location();

  it('accepts automatically only on a confirmed list', () => {
    expect(matchRecord(input(pwh.contractualName), [pwh], false).status).toBe('awaiting_review');
    const match = matchRecord(input(pwh.contractualName), [pwh], true);
    expect(match).toMatchObject({ status: 'accepted_auto', acceptedLocationId: pwh._id });
  });

  it('asks for review when locations are equally plausible', () => {
    const match = matchRecord(input(pwh.contractualName), [pwh, { ...pwh, _id: new ObjectId() }], true);
    expect(match).toMatchObject({ status: 'awaiting_review', acceptedLocationId: null });
  });

  it('does not accept incomplete documents or uncertain orientation', () => {
    for (const warning of [
      'Incomplete document: page limit 2 of 10',
      'Uncertain page orientation; review source image',
    ]) {
      expect(matchRecord(input(pwh.contractualName, { warnings: [warning] }), [pwh], true).status).toBe(
        'awaiting_review',
      );
    }
  });

  it('treats a historical contract number as context, not a conflict', () => {
    const warnings = ['Historical/different stated contract: 2823EM21T'];
    expect(matchRecord(input(pwh.contractualName, { warnings }), [pwh], true).status).toBe('accepted_auto');
  });

  it('normalizes structure identifiers but keeps their suffixes', () => {
    expect(structureIds('HF037 and HF37A')).toEqual(['HF37', 'HF37A']);
    const bridge = location({ contractualName: 'HF037 Footbridge at Central' });
    expect(matchRecord(input('HF037A Footbridge at Central'), [bridge], true).status).not.toBe('accepted_auto');
  });

  it('treats different hospital blocks as contradictory', () => {
    const blockA = location({ contractualName: 'Shatin Hospital Block A' });
    const match = matchRecord(input('Shatin Hospital Block B'), [blockA], true);
    expect(match.status).not.toBe('accepted_auto');
    expect(match.candidates[0]?.conflicts.length).toBeGreaterThan(0);
  });

  it('leaves a record without premises unmatched', () => {
    expect(matchRecord(input(''), [pwh], true).status).toBe('unmatched');
  });

  it('lets geography reorder close wording matches without raising scores', () => {
    const near = location({
      contractualName: 'North Clinic',
      geometry: { type: 'Point', coordinates: [114.1, 22.3] },
    });
    const far = location({ contractualName: 'North Clinic', geometry: { type: 'Point', coordinates: [114.2, 22.4] } });
    const evidence = makeEvidence('North Clinic', 'North Clinic', als('North Clinic', '22.3', '114.1'));
    const match = matchRecord(input('North Clinic', { geography: [evidence] }), [far, near], true);
    expect(match.candidates[0]?.contractualLocation).toEqual(near._id);
    expect(match.candidates.map((c) => c.score)).toEqual([0.99, 0.99]);
    expect(match.candidates[1]?.conflicts).toContain(
      'Resolved addresses are over 1 km apart; review geographic evidence',
    );
    expect(match.status).toBe('awaiting_review');
  });
});

describe('FS251 wording', () => {
  it('expands abbreviations and keeps identifiers', () => {
    expect(normalize('PWH – Special Blk')).toBe(normalize('Prince of Wales Hospital Special Block'));
    expect(normalize('Room 12')).not.toBe(normalize('Room 21'));
  });

  it('weights rare terms, ignores function words and keeps block letters', () => {
    const weights = inverseFrequencies([
      ['North Hospital'],
      ['South Hospital'],
      ['West Hospital'],
      ['Hospital Evergreen Centre'],
    ]);
    expect(weights('evergreen')).toBeGreaterThan(weights('hospital'));
    expect(terms('The Hospital at the Park')).toEqual(terms('Hospital Park'));
    expect(terms('The Hospital Block A')).toContain('a');
    expect(weightedWording('The Hospital at the Park', 'Hospital Park', weights)).toBe(1);
    expect(weightedWording('Evergren centre', 'Evergreen centre', weights)).toBeGreaterThan(0.75);
  });
});

describe('FS251 geography', () => {
  it('builds building queries without rooms and floors', () => {
    expect(buildingQuery('Room 12, 3/F, Hospital Block A')).toBe('Hospital Block A');
    expect(buildingQuery('威爾斯親王醫院 A座 3樓 12室')).toBe('威爾斯親王醫院 A座');
  });

  it('resolves only a single exact building and keeps the raw answer', () => {
    const raw = als();
    const evidence = makeEvidence('Room 12 Site A', 'Site A', raw);
    expect(evidence).toMatchObject({ status: 'resolved', selection: 'automatic', raw });
    expect(evidence.candidates[0]).toMatchObject({ latitude: 22.3, providerScore: 90 });
    expect(automaticSelection('Other site', evidence.candidates)).toBeNull();
    const [only] = evidence.candidates;
    expect(automaticSelection('Site A', [only!, { ...only!, id: 'other' }])).toBeNull();
    expect(parseSuggestions(als('Site A', '', '114.1'))).toEqual([]);
    expect(parseSuggestions({})).toEqual([]);
  });

  it('does not resolve a parent building for a query naming a block', () => {
    const raw = als('Hospital');
    Object.assign(raw.SuggestedAddress[0]!.Address.PremisesAddress.EngPremisesAddress, {
      EngBlock: { BlockDescriptor: 'Block', BlockNo: 'B' },
    });
    expect(makeEvidence('Hospital Block A', 'Hospital Block A', raw).status).toBe('ambiguous');
  });

  it('keeps earlier lookups, retries failed ones and records an unavailable service', async () => {
    const record = { premises: 'Site A', geography: [] as GeoEvidence[] };
    const looked = await geocodePremises(record, async () => als());
    expect(looked.geography.map((e) => e.status)).toEqual(['resolved']);
    let calls = 0;
    const lookup = async () => {
      calls++;
      return als();
    };
    expect(await geocodePremises(looked, lookup)).toBe(looked);
    expect(calls).toBe(0);
    const down = await geocodePremises(record, lookup, 'Address service unavailable.');
    expect(down.geography[0]).toMatchObject({ status: 'failed', error: 'Address service unavailable.' });
    expect(calls).toBe(0);
    const retried = await geocodePremises(down, lookup);
    expect(retried.geography.map((e) => [e.status, e.active])).toEqual([
      ['failed', false],
      ['resolved', true],
    ]);
  });
});

describe('FS251 orientation', () => {
  const form =
    'CERTIFICATE OF FIRE SERVICE INSTALLATION Serial Number Name of Client Address of Building Annual Inspection';
  const turns = [0, 90, 180, 270] as const;

  it('finds each quarter turn on its own', () => {
    for (const rotation of turns) {
      const probes: OrientationProbe[] = turns.map((r) => ({
        rotation: r,
        confidence: r === rotation ? 85 : 20,
        text: r === rotation ? form : 'x ?',
      }));
      expect(chooseOrientation(probes)).toMatchObject({ correction: rotation, uncertain: false });
    }
  });

  it('never turns a page on blank, weak, tied or incomplete evidence', () => {
    const tied = turns.map((rotation) => ({ rotation, confidence: 80, text: form }));
    for (const probes of [
      tied,
      tied.map((p) => ({ ...p, text: '' })),
      tied.map((p) => ({ ...p, confidence: 10 })),
      [tied[1]!],
    ]) {
      expect(chooseOrientation(probes)).toMatchObject({ correction: 0, uncertain: true });
    }
  });

  it('reads Chinese-only pages', () => {
    const chinese = '消防裝置 顧客姓名 樓宇地址 消防安全年度檢查證明文件'.repeat(3);
    const probes = turns.map((rotation) => ({
      rotation,
      confidence: rotation === 270 ? 80 : 10,
      text: rotation === 270 ? chinese : '',
    }));
    expect(chooseOrientation(probes)).toMatchObject({ correction: 270, uncertain: false });
  });

  it('keeps a barcode page with a short labelled header upright', () => {
    // Confidences measured on a supplied certificate's barcode page: read sideways, the stripes pass for text.
    const stripes = 'IIlI lIIl IllI IIIl lIlI IIll lIII IlIl IIlI lIIl IllI IIIl'.repeat(2);
    const probes = (upright: string): OrientationProbe[] => [
      { rotation: 0, confidence: 44, text: upright },
      { rotation: 90, confidence: 48, text: stripes },
      { rotation: 180, confidence: 32, text: stripes },
      { rotation: 270, confidence: 22, text: stripes },
    ];
    expect(chooseOrientation(probes('Serial Number 1003 Name of Client'))).toMatchObject({
      correction: 0,
      uncertain: false,
    });
    // At probe size the header may not read at all: the page stays as it is, for review.
    expect(chooseOrientation(probes('0 ln 維 hi j in 司 WM 崎'))).toMatchObject({ correction: 0, uncertain: true });
  });
});

describe('FS251 reference fields', () => {
  it('reads the premises without installation rows or the contractor address', () => {
    const text =
      'Serial Number\n10030811386\nName of Client\nHospital Authority\nAddress 地址\nPrince of Wales Hospital, Special Block (EF), No. 30-32 Ngan Shing Street, Sha Tin, NT\nType of Building\nPart 1 Annual Maintenance\nLocation(s)\nG/F - 10/F\nCompany Name\nContractor address';
    const fields = extractFields(text);
    expect(fields.serial).toBe('10030811386');
    expect(fields.client).toBe('Hospital Authority');
    expect(fields.premises).toMatch(/Special Block/);
    expect(fields.premises).not.toMatch(/10\/F|Contractor address|Location/);
  });
});

const empty = { status: 'complete' as const, rows: [] };
const response: Fs251VisionResponse = {
  role: 'certificate',
  reason: 'FS251 form',
  certificate: {
    identity: {
      formNumber: 'FS251',
      printedRevision: '1/2025',
      serialNumber: '10030811386',
      fsdReference: null,
      printedPageNumber: null,
      printedPageCount: null,
    },
    clientName: 'Hospital Authority',
    premises: {
      addressLayout: 'free_text',
      addressText: 'Prince of Wales Hospital',
      block: null,
      building: null,
      estateOrVillage: null,
      streetOrLot: null,
      district: null,
      territory: null,
    },
    classification: { buildingTypes: [], licensedPremisesTypes: [] },
    parts: { part1AnnualInspection: empty, part2Works: empty, part3Defects: empty },
    contractor: { name: null, registrationNumbers: [], telephone: null, email: null, address: null },
    signing: { signatoryName: null, date: null, signaturePresent: null, stampPresent: null, stampText: null },
    remarks: null,
    additionalFields: [],
    issues: [{ field: 'remarks', reason: 'unreadable' }],
  },
};

describe('FS251 vision', () => {
  const contract = new ObjectId();
  const record: Fs251Record = {
    _id: new ObjectId(),
    contract,
    key: '0'.repeat(24),
    file: new ObjectId(),
    fileName: 'a.pdf',
    jobId: 'job',
    page: 1,
    endPage: 1,
    serial: null,
    premises: '',
    client: '',
    statedContract: null,
    method: 'reference-only',
    extractionVersion: 'fs251-v5-critical-ocr',
    warnings: ['Awaiting vision extraction; reference OCR does not populate certificate fields'],
    extractedText: '',
    referenceFields: { premises: '', client: '', serial: null, statedContract: 'OLD-1' },
    criticalOcr: null,
    criticalOcrStatus: 'not_candidate',
    pageOrientation: null,
    vision: null,
    geography: [],
    match: null,
    decisions: [],
    corrections: [],
    location: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const upright = { correction: 0 as const, uncertain: false, probes: [] };

  it("uses the model's fields when local OCR did not read the page", () => {
    const read = applyVision(record, response, { id: 'gen' }, 'qwen/vl', upright, 'NEW-1');
    expect(read).toMatchObject({
      serial: '10030811386',
      client: 'Hospital Authority',
      premises: 'Prince of Wales Hospital',
      method: 'vision:qwen/vl+local-critical-ocr',
      vision: { model: 'qwen/vl', raw: { id: 'gen' } },
    });
    expect(read.warnings).toEqual([
      'remarks: unreadable',
      'Historical/different stated contract: OLD-1',
      'Serial number read by the vision model; review source image',
      'Client name read by the vision model; review source image',
      'Premises read by the vision model; review source image',
    ]);
  });

  it("keeps confident local values, takes the model's for the rest and flags disagreements", () => {
    const local = {
      ...record,
      criticalOcrStatus: 'available' as const,
      criticalOcr: {
        premises: 'Prince of Wales Hospital Special Block',
        serial: '1003081',
        client: 'Hospital Authority',
        building: '',
        addressText: '',
        layout: 'free_text' as const,
        serialConfidence: 90,
        clientConfidence: 40,
        premisesConfidence: 80,
        method: 'tesseract',
        regions: {
          serial: [0, 0, 0, 0] as [number, number, number, number],
          client: [0, 0, 0, 0] as [number, number, number, number],
        },
      },
    };
    const read = applyVision(local, response, null, 'qwen/vl', upright, 'OLD-1');
    // The local serial is too short and the client not confident; the premises are confident but differ.
    expect(read).toMatchObject({
      serial: '10030811386',
      client: 'Hospital Authority',
      premises: 'Prince of Wales Hospital Special Block',
    });
    expect(read.warnings).toEqual(
      expect.arrayContaining([
        'Serial number read by the vision model; review source image',
        'Client name read by the vision model; review source image',
        'Premises differs from the vision model ("Prince of Wales Hospital"); review',
      ]),
    );
    expect(read.warnings).not.toContain('Missing certificate serial number');
    // Agreeing readings add no warning, whatever their spacing or case.
    const agreed = applyVision(
      { ...local, criticalOcr: { ...local.criticalOcr, premises: 'PRINCE OF WALES  HOSPITAL' } },
      response,
      null,
      'qwen/vl',
      upright,
      'OLD-1',
    );
    expect(agreed.warnings.filter((w) => w.startsWith('Premises'))).toEqual([]);
  });

  it('rejects a response whose parts contradict each other', () => {
    expect(() => applyVision(record, { ...response, role: 'attachment' }, null, 'm/x', upright, 'X')).toThrow(
      'Only the certificate page role',
    );
  });

  it('keeps the parts split from a free-text address only when they are printed in it', () => {
    const split = (building: string, district: string): Fs251VisionResponse => ({
      ...response,
      certificate: {
        ...response.certificate!,
        premises: {
          ...response.certificate!.premises,
          addressText: 'Prince of Wales Hospital, DG Store 00A41, No. 30-32 Ngan Shing Street, Sha Tin, NT',
          building,
          district,
        },
      },
    });
    const kept = applyVision(
      record,
      split('prince of wales  hospital, DG Store 00A41', 'Sha Tin'),
      null,
      'm/x',
      upright,
      'X',
    );
    expect(kept.vision!.response.certificate!.premises).toMatchObject({
      building: 'prince of wales  hospital, DG Store 00A41',
      district: 'Sha Tin',
    });
    const inferred = applyVision(record, split('Main Clinical Block', 'Sha Tin'), null, 'm/x', upright, 'X');
    expect(inferred.vision!.response.certificate!.premises).toMatchObject({ building: null, district: 'Sha Tin' });
    expect(inferred.warnings).toContain('premises.building: not in the printed address; ignored');
  });
});

describe('OpenRouter checks', () => {
  const model: ModelInfo = {
    id: 'qwen/vl',
    context_length: 1000,
    architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
    supported_parameters: ['structured_outputs'],
    pricing: { prompt: '0.000001', completion: '0.000002', image: '0.01' },
    reasoning: { supported_efforts: ['low'] },
  };

  it('accepts only priced, structured, image-capable models', () => {
    expect(modelCompatible(model, true)).toBe(true);
    expect(modelCompatible({ ...model, architecture: { input_modalities: ['text'] } }, true)).toBe(false);
    expect(modelCompatible({ ...model, supported_parameters: [] }, true)).toBe(false);
    expect(modelCompatible({ ...model, id: 'qwen/vl:batch' }, true)).toBe(false);
    expect(modelCompatible({ ...model, pricing: { prompt: '', completion: '1' } }, true)).toBe(false);
  });

  it('bounds a request by a full context window, the output cap and its images', () => {
    expect(requestBound(model, 100, 2).amount).toBeCloseTo(1000 * 0.000001 + 100 * 0.000002 + 2 * 0.01);
    expect(() => requestBound({ ...model, pricing: { completion: '1' } }, 1, 0)).toThrow('input pricing');
  });

  it('sends only efforts the model lists', () => {
    expect(resolveReasoningEffort(model, 'low')).toBe('low');
    expect(resolveReasoningEffort(model, 'high')).toBeNull();
    expect(resolveReasoningEffort({ ...model, reasoning: { mandatory: true } }, 'none')).toBeNull();
    // A model that lists no efforts reasons by default; `none` still switches it off.
    expect(resolveReasoningEffort({ ...model, reasoning: { mandatory: false } }, 'none')).toBe('none');
    expect(resolveReasoningEffort({ ...model, reasoning: undefined }, 'none')).toBeNull();
  });

  it('refuses incomplete or inconsistent key budgets', () => {
    expect(parseKeyBudget({ limit: 10, limit_remaining: 4 })).toMatchObject({ limit_remaining: 4 });
    expect(() => parseKeyBudget({ limit: 10, limit_remaining: null })).toThrow('did not report remaining funds');
    expect(() => parseKeyBudget({ limit: 1, limit_remaining: 4 })).toThrow('inconsistent');
    expect(() => parseKeyBudget({ limit: null })).toThrow('incomplete');
  });
});

describe('FS251 record standing', () => {
  const confirmedAt = new Date('2026-12-01');
  const contract = { locationsConfirmedAt: confirmedAt };
  const accepted = new ObjectId();
  const match = { status: 'accepted_auto' as const, candidates: [], acceptedLocationId: accepted };
  const decision = (action: 'approve' | 'reject' | 'reopen', at = confirmedAt) => ({
    action,
    contractualLocation: action === 'approve' ? accepted : null,
    note: '',
    decidedBy: new ObjectId(),
    decidedAt: at,
    locationsConfirmedAt: at,
  });

  it('follows the export rule', () => {
    expect(recordStanding({ match, decisions: [] }, false, contract)).toEqual({
      status: 'accepted_auto',
      acceptedLocationId: accepted,
      decisionStale: false,
    });
    expect(recordStanding({ match, decisions: [] }, true, contract).status).toBe('superseded');
    expect(recordStanding({ match, decisions: [] }, false, { locationsConfirmedAt: null }).status).toBe(
      'awaiting_contract_confirmation',
    );
    expect(recordStanding({ match: null, decisions: [decision('approve')] }, false, contract)).toMatchObject({
      status: 'accepted_manual',
      acceptedLocationId: accepted,
    });
    expect(recordStanding({ match, decisions: [decision('reject')] }, false, contract).status).toBe('rejected');
    expect(recordStanding({ match, decisions: [decision('reopen')] }, false, contract).status).toBe('awaiting_review');
    const stale = recordStanding({ match, decisions: [decision('approve', new Date('2026-11-01'))] }, false, contract);
    expect(stale).toEqual({ status: 'awaiting_review', acceptedLocationId: null, decisionStale: true });

    // Before the list is confirmed a person can still decide; such a decision stays after a later confirmation.
    const early = { ...decision('approve'), locationsConfirmedAt: null };
    const unconfirmed = { locationsConfirmedAt: null };
    expect(recordStanding({ match: null, decisions: [early] }, false, unconfirmed)).toEqual({
      status: 'accepted_manual',
      acceptedLocationId: accepted,
      decisionStale: false,
    });
    expect(recordStanding({ match: null, decisions: [early] }, false, contract).status).toBe('accepted_manual');
    const rejected = { ...decision('reject'), locationsConfirmedAt: null };
    expect(recordStanding({ match, decisions: [rejected] }, false, unconfirmed).status).toBe('rejected');
  });
});

describe('FS251 contractor', () => {
  const read = (name: string | null, signatory: string | null) => {
    const certificate = response.certificate!;
    return {
      model: 'm',
      raw: null,
      extractedAt: new Date(),
      response: {
        ...response,
        certificate: {
          ...certificate,
          contractor: { ...certificate.contractor, name },
          signing: { ...certificate.signing, signatoryName: signatory },
        },
      },
    };
  };
  const correction = (to: string | null) => ({
    field: 'companyName' as const,
    from: null,
    to,
    correctedBy: new ObjectId(),
    correctedAt: new Date(),
  });

  it('does not take the authorized signatory written in the contractor box for the company', () => {
    const vision = read('LAW  Kwok-lam', 'Law Kwok-lam');
    expect(companyName({ vision, corrections: [] })).toBeNull();
    expect(authorizedSignatory({ vision })).toBe('Law Kwok-lam');
    expect(companyName({ vision: read('ATAL Engineering Co., Ltd', 'LAW Kwok-lam'), corrections: [] })).toBe(
      'ATAL Engineering Co., Ltd',
    );
    expect(companyName({ vision: null, corrections: [] })).toBeNull();
  });

  it('uses the latest correction of the company name', () => {
    const vision = read('LAW Kwok-lam', 'LAW Kwok-lam');
    expect(companyName({ vision, corrections: [correction('A'), correction('ATAL Engineering Co., Ltd')] })).toBe(
      'ATAL Engineering Co., Ltd',
    );
    expect(companyName({ vision: read('ATAL', null), corrections: [correction(null)] })).toBeNull();
  });
});

describe('FS251 類別', () => {
  it('suggests the 類別 from the Part 1 codes, as saferp files them', () => {
    expect(suggestSiteType([19, 24, 25])).toBe('FE');
    expect(suggestSiteType([1, 13, 15, 16, 28, 30])).toBe('FS System');
    expect(suggestSiteType([3])).toBe('FM200 System');
    expect(suggestSiteType([35, 3])).toBe('FS System');
    expect(suggestSiteType([10])).toBe('Emergency Generator');
    expect(suggestSiteType([11, 12])).toBe('E-Light / Exit Sign');
    expect(suggestSiteType([35])).toBe('FS System');
    expect(suggestSiteType([99])).toBeNull();
    expect(suggestSiteType([])).toBeNull();
  });

  it('reads the Part 1 codes of the vision reading, and takes the approved 類別 over the suggestion', () => {
    const certificate = response.certificate!;
    const row = (code: string | null) => ({
      code,
      type: null,
      installationLocation: null,
      condition: null,
      completionDate: null,
      dueDate: null,
    });
    const vision = {
      model: 'm',
      raw: null,
      extractedAt: new Date(),
      response: {
        ...response,
        certificate: {
          ...certificate,
          parts: {
            ...certificate.parts,
            part1AnnualInspection: {
              status: 'complete' as const,
              rows: [row('19'), row(' 24 '), row('25'), row(null)],
            },
          },
        },
      },
    };
    expect(part1Codes({ vision })).toEqual([19, 24, 25]);
    expect(part1Codes({ vision: null })).toEqual([]);
    expect(suggestedType({ vision })).toBe('FE');

    const approval = {
      action: 'approve' as const,
      contractualLocation: new ObjectId(),
      note: '',
      decidedBy: new ObjectId(),
      decidedAt: new Date(),
      locationsConfirmedAt: null,
      type: 'FS System' as const,
    };
    expect(acceptedType({ vision, decisions: [approval] }, 'accepted_manual')).toBe('FS System');
    expect(acceptedType({ vision, decisions: [] }, 'accepted_auto')).toBe('FE');
    expect(acceptedType({ vision: null, decisions: [] }, 'accepted_auto')).toBeNull();
    expect(acceptedType({ vision, decisions: [] }, 'awaiting_review')).toBeNull();
  });
});

describe('FS251 sites', () => {
  it('takes the whole address as the site address', () => {
    expect(siteAddress({ premises: 'Butterfly Beach Laundry,  Ho Suen Street, Tuen Mun, NT ' })).toBe(
      'Butterfly Beach Laundry, Ho Suen Street, Tuen Mun, NT',
    );
  });

  it('codes a new site by the next number under its contractual location, as saferp codes sublocations', () => {
    expect(nextSiteCode('A1.1', [])).toBe('A1.1.1');
    const sites = [{ name: 'A1.1.1' }, { name: 'A1.1.10' }, { name: 'A1.1.2' }, { name: 'A1.10.20' }, { name: null }];
    expect(nextSiteCode('A1.1', sites)).toBe('A1.1.11');
    expect(nextSiteCode('A1.1', [{ name: 'A1.1.x' }, { name: 'Store' }])).toBe('A1.1.1');
  });

  it('treats similar names as one site, and added or different numbered parts as another', () => {
    const infirmary = 'Pok Oi Hospital, Tin Ka Ping Infirmary';
    expect(siteSimilarity(infirmary, 'Pok Oi Hospital Tin Ka Ping Infirmary')).toBe(1);
    expect(siteSimilarity(infirmary, 'Pok Oi Hospital, Tin Ka Ping lnfirmary')).toBeGreaterThan(0.85);
    expect(siteSimilarity(infirmary, `${infirmary}, D.G. Store, Liquid Oxygen Medical Gas Room`)).toBeLessThan(0.85);
    expect(siteSimilarity('1/F Dental Clinic', '2/F Dental Clinic')).toBe(0);

    const sites = [`${infirmary}, D.G. Store`, infirmary, ''].map((address1) => ({ address: { address1 } }));
    expect(findSameSite('Pok Oi Hospital - Tin Ka Ping Infirmary', sites)).toBe(sites[1]);
    expect(findSameSite('Butterfly Beach Laundry', sites)).toBeUndefined();
  });

  type Premises = NonNullable<Fs251VisionResponse['certificate']>['premises'];
  const read = (premises: Partial<Premises>, completionDates: (string | null)[] = []) => ({
    model: 'qwen/vl',
    raw: null,
    extractedAt: new Date(),
    response: {
      ...response,
      certificate: {
        ...response.certificate!,
        premises: { ...response.certificate!.premises, addressText: null, ...premises },
        parts: {
          ...response.certificate!.parts,
          part1AnnualInspection: {
            status: 'complete' as const,
            rows: completionDates.map((completionDate) => ({
              code: '1',
              type: null,
              installationLocation: null,
              condition: null,
              completionDate,
              dueDate: null,
            })),
          },
        },
      },
    },
  });
  const laundry = {
    building: 'Butterfly Beach Laundry',
    streetOrLot: 'Ho Suen Street',
    district: 'Tuen Mun',
    territory: 'NT' as const,
  };
  const premises = 'Butterfly Beach Laundry, Ho Suen Street, Tuen Mun, NT';

  it("splits the premises into saferp's building, floor and room lines by text rules", () => {
    const lines = (text: string, contractualName: string, vision: ReturnType<typeof read> | null = null) =>
      siteAddressLines({ premises: text, vision }, contractualName);
    // The supplied 2202EM24T certificates against their contractual locations.
    expect(lines(premises, 'Butterfly Beach Laundry')).toEqual({
      address1: 'Butterfly Beach Laundry',
      address2: 'Whole Building',
      address3: null,
    });
    expect(
      lines(
        'Pok Oi Hospital, Tin Ka Ping Infirmary, D.G. Store, Liquid Oxygen Medical Gas Room, Yau Shin Street, Yuen Long, NT',
        'Pok Oi Hospital – Tin Ka Ping Infirmary',
      ),
    ).toEqual({
      address1: 'Pok Oi Hospital, Tin Ka Ping Infirmary',
      address2: null,
      address3: 'D.G. Store, Liquid Oxygen Medical Gas Room',
    });
    // An owner printed first is not the building; streets differ but the site is the same infirmary.
    expect(
      lines('Hospital Authority - Pok Oi Hospital, Tin Ka Ping Infirmary', 'Pok Oi Hospital – Tin Ka Ping Infirmary'),
    ).toEqual({
      address1: 'Pok Oi Hospital, Tin Ka Ping Infirmary',
      address2: 'Whole Building',
      address3: null,
    });
    expect(
      lines(
        '1/F, Yuen Long Government Office, Dental Clinic, No. 2 Kiu Lok Square, Yuen Long, NT',
        'Yuen Long Government Office, 1/F Dental Clinic',
      ),
    ).toEqual({ address1: 'Yuen Long Government Office, Dental Clinic', address2: '1/F', address3: null });
    expect(
      lines(
        'Yuen Long Government Office, 1/F Dental Clinic / 2 Kiu Lok Square, Yuen Long, N.T.',
        'Yuen Long Government Office, 1/F Dental Clinic',
      ),
    ).toEqual({ address1: 'Yuen Long Government Office, Dental Clinic', address2: '1/F', address3: null });
    // Local OCR of the boxed form, with its box label and misread street; the district the model read is dropped.
    expect(
      lines(
        'Tuen Mun Eye Centre - GO3 Class 2.2 D.G. Store No. 1 (Lic. No. L006158) Name of, No. 4 Tuen Street Tuen Mun Istric',
        'Tuen Mun Eye Centre',
      ),
    ).toEqual({
      address1: 'Tuen Mun Eye Centre',
      address2: null,
      address3: 'GO3 Class 2.2 D.G. Store No. 1 (Lic. No. L006158)',
    });
    expect(
      lines(
        'Tuen Mun Eye Centre, Class 2.2 DG Store No.1, Tuen Mun, NT',
        'Tuen Mun Eye Centre',
        read({ district: 'Tuen Mun' }),
      ),
    ).toEqual({ address1: 'Tuen Mun Eye Centre', address2: null, address3: 'Class 2.2 DG Store No.1' });
    expect(lines('G/F, Main Block, DG Store 00A41', 'Prince of Wales Hospital')).toEqual({
      address1: 'Main Block',
      address2: 'G/F',
      address3: 'DG Store 00A41',
    });
    // Sites are compared by these lines, so one building printed with another street is the same site.
    const site = { address: lines(premises, 'Butterfly Beach Laundry') };
    expect(
      findSameSite(joinedAddress(lines('Butterfly Beach Laundry, Ho Suen Road, NT', 'Butterfly Beach Laundry')), [
        site,
      ]),
    ).toBe(site);
  });

  it('reads printed completion dates day first and expires a certificate a year less a day after the earliest', () => {
    expect(parsePrintedDate('15/03/2024')).toEqual(new Date(Date.UTC(2024, 2, 15)));
    expect(parsePrintedDate('5-3-24')).toEqual(new Date(Date.UTC(2024, 2, 5)));
    expect(parsePrintedDate('31/02/2024')).toBeNull();
    expect(parsePrintedDate('March 2024')).toBeNull();
    expect(certificateDeadline({ vision: read(laundry, ['20/03/2024', '15/03/2024', null, 'n/a']) })).toEqual(
      new Date(Date.UTC(2025, 2, 14)),
    );
    expect(certificateDeadline({ vision: read(laundry, []) })).toBeNull();
    expect(certificateDeadline({ vision: null })).toBeNull();
  });

  it('fills what a site is missing from its certificates and contractual location, keeping what a person entered', () => {
    const site: Location = {
      _id: new ObjectId(),
      contract: new ObjectId(),
      ...newLocationDefaults(),
      name: 'A2.38.1',
      type: 'FE',
      contractualCode: 'A2.38',
      contractualName: 'Butterfly Beach Laundry',
      address: { address1: premises, chiAddress1: '' },
      geometry: null,
      remarks: '',
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const geography = [makeEvidence(premises, 'Butterfly Beach Laundry', als('Butterfly Beach Laundry'))];
    const older = { premises, geography, vision: read(laundry, ['15/03/2023']) };
    const newer = { premises, geography, vision: read(laundry, ['10/04/2024']) };
    const parent = {
      contractualName: 'Butterfly Beach Laundry',
      region: 'NTW',
      department: 'Laundry Services',
      address: { address1: '', chiAddress1: '' },
      geometry: null,
    };
    const filled = filledSite(site, [older, newer], parent);
    expect(filled).toMatchObject({
      region: 'NTW',
      division: 'Laundry Services',
      address: {
        address1: 'Butterfly Beach Laundry',
        address2: 'Whole Building',
        address3: null,
        chiAddress1: '甲地點',
      },
      inspectionSystemCode: [1],
      geometry: { type: 'Point', coordinates: [114.1, 22.3] },
      fs251DeadlineAt: new Date(Date.UTC(2025, 3, 9)),
    });
    expect(siteChineseAddress(older)).toBe('甲地點');
    // A second run changes nothing; values a person entered stay.
    expect(filledSite(filled!, [older, newer], parent)).toBeNull();
    const edited = { ...site, region: 'Kowloon', address: { address1: 'Laundry', chiAddress1: '洗衣房' } };
    expect(filledSite(edited, [older], parent)).toMatchObject({
      region: 'Kowloon',
      address: { address1: 'Laundry', chiAddress1: '洗衣房' },
    });
  });
});
