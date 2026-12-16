import type { Fs251Record, Fs251VisionResponse, GeoEvidence } from '@erp-ocr/schema';
import { ObjectId } from 'bson';
import { describe, expect, it } from 'vitest';

import { geocodePremises } from '../../src/fs251/als';
import { extractFields } from '../../src/fs251/certificateFields';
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
import { applyVision } from '../../src/fs251/vision';
import { inverseFrequencies, normalize, terms, weightedWording } from '../../src/fs251/wording';
import { recordStanding } from '../../src/providers/Fs251RecordProvider';

const location = (overrides: Partial<MatchLocation> = {}): MatchLocation => ({
  _id: new ObjectId(),
  contractualCode: 'A1.2',
  contractualName: 'Prince of Wales Hospital – Special Blk',
  structureNumber: null,
  warnings: [],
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

  it('does not accept a location with a conflicting tender identifier', () => {
    const footbridge = location({
      contractualName: 'KF169 Footbridge',
      structureNumber: 'KF135',
      warnings: ['Conflicting structure identifier in tender columns'],
    });
    expect(matchRecord(input('KF169 Footbridge'), [footbridge], true).status).toBe('awaiting_review');
  });

  it('normalizes structure identifiers but keeps their suffixes', () => {
    expect(structureIds('HF037 and HF37A')).toEqual(['HF37', 'HF37A']);
    const bridge = location({ contractualName: 'HF037 Footbridge at Central', structureNumber: 'HF037' });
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
    createdAt: new Date(),
    updatedAt: new Date(),
  };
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
    expect(read.warnings).toEqual(['remarks: unreadable', 'Historical/different stated contract: OLD-1']);
  });

  it('never falls back to the model once local OCR looked at the critical fields', () => {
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
    expect(read).toMatchObject({ serial: null, client: '', premises: 'Prince of Wales Hospital Special Block' });
    expect(read.warnings).toContain('Serial number not confidently transcribed by local OCR; review source image');
    expect(read.warnings).toContain('Missing certificate serial number');
  });

  it('rejects a response whose parts contradict each other', () => {
    expect(() => applyVision(record, { ...response, role: 'attachment' }, null, 'm/x', upright, 'X')).toThrow(
      'Only the certificate page role',
    );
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
  });
});
