import { z } from 'zod';

const ChiDistrictSchema = z.object({
  DcDistrict: z.string(),
});

const ChiStreetSchema = z.object({
  StreetName: z.string(),
  BuildingNoFrom: z.string().optional(),
  BuildingNoTo: z.string().optional(),
  LocationName: z.string().optional(),
});

const ChiEstateSchema = z.object({
  EstateName: z.string(),
});

export const ChiPremisesAddressSchema = z.object({
  Region: z.string().optional(),
  BuildingName: z.string().optional(),
  ChiDistrict: ChiDistrictSchema.optional(),
  ChiStreet: ChiStreetSchema.optional(),
  ChiEstate: ChiEstateSchema.optional(),
});

const EngDistrictSchema = z.object({
  DcDistrict: z.string(),
});

const EngStreetSchema = z.object({
  StreetName: z.string().optional(),
  BuildingNoFrom: z.string().optional(),
  BuildingNoTo: z.string().optional(),
  LocationName: z.string().optional(),
});

const EngEstateSchema = z.object({
  EstateName: z.string(),
});

export const EngPremisesAddressSchema = z.object({
  BuildingName: z.string().optional(),
  Region: z.string().optional(),
  EngDistrict: EngDistrictSchema.optional(),
  EngStreet: EngStreetSchema.optional(),
  EngEstate: EngEstateSchema.optional(),
});

export const GeospatialInformationSchema = z.object({
  Northing: z.string().nullable(),
  Easting: z.string().nullable(),
  Latitude: z.string().nullable(),
  Longitude: z.string().nullable(),
});

export const PremisesAddressSchema = z.object({
  EngPremisesAddress: EngPremisesAddressSchema.optional(),
  ChiPremisesAddress: ChiPremisesAddressSchema.optional(),
  GeoAddress: z.string().optional(),
  GeospatialInformation: GeospatialInformationSchema.optional(),
});

export const AlsBestMatchAddress = z.object({
  PremisesAddress: PremisesAddressSchema,
});

export const AlsBestMatch = z.object({
  Address: AlsBestMatchAddress.optional(),
  ValidationInformation: z
    .object({
      Score: z.number(),
    })
    .optional(),
});

export type ChiPremisesAddress = z.infer<typeof ChiPremisesAddressSchema>;
export type EngPremisesAddress = z.infer<typeof EngPremisesAddressSchema>;
export type GeospatialInformation = z.infer<typeof GeospatialInformationSchema>;
export type PremisesAddress = z.infer<typeof PremisesAddressSchema>;
export type AlsBestMatchAddress = z.infer<typeof AlsBestMatchAddress>;
export type AlsBestMatch = z.infer<typeof AlsBestMatch>;
