import { Prisma } from '@prisma/client';
import { getPrismaClient } from '../../infrastructure/prisma/client';
import { deleteCsvObject, downloadCsvObject, uploadCsvObject } from '../../infrastructure/storage/csvGroupStorage';
import { InternalServerError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import { parseContactCsv } from './csvParser';
import type { ContactGroupDto, ContactGroupContactDto, listContactGroupsQuerySchema } from './contactGroups.schemas';
import type { z } from 'zod';

function prisma() {
  const db = getPrismaClient();
  if (!db) throw new InternalServerError('Database not configured', 'DATABASE_NOT_CONFIGURED');
  return db;
}

export type PreviewCsvResult = ReturnType<typeof parseContactCsv>;

export function previewContactCsv(buffer: Buffer): PreviewCsvResult {
  const result = parseContactCsv(buffer);
  if (result.valid.length === 0 && result.invalidRows.length > 0) {
    throw new ValidationError('No valid contacts found', {
      headers: result.headers,
      validCount: 0,
      invalidCount: result.invalidRows.length,
      invalidRows: result.invalidRows.slice(0, 100),
    });
  }
  return result;
}

function toDto(row: any): ContactGroupDto {
  return {
    id: row.id,
    name: row.name,
    originalFilename: row.originalFilename,
    bucket: row.bucket,
    objectKey: row.objectKey,
    contactCount: row.contactCount,
    invalidCount: row.invalidCount,
    uploader: row.uploadedBy ? {
      id: row.uploadedBy.id,
      firstName: row.uploadedBy.firstName,
      lastName: row.uploadedBy.lastName,
      email: row.uploadedBy.email,
    } : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listContactGroups(
  organizationId: string,
  query: z.infer<typeof listContactGroupsQuerySchema>,
) {
  const db = prisma();
  const where: Prisma.ContactGroupWhereInput = { organizationId };
  if (query.search) where.name = { contains: query.search, mode: 'insensitive' };
  const [rows, total] = await Promise.all([
    db.contactGroup.findMany({
      where,
      include: { uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } } },
      orderBy: { createdAt: 'desc' },
      skip: (query.page - 1) * query.limit,
      take: query.limit,
    }),
    db.contactGroup.count({ where }),
  ]);
  return { items: rows.map(toDto), total, page: query.page, limit: query.limit };
}

export async function getContactGroup(organizationId: string, groupId: string, includeContacts = false) {
  const db = prisma();
  const row = await db.contactGroup.findFirst({
    where: { id: groupId, organizationId },
    include: {
      uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } },
      ...(includeContacts ? { contacts: { orderBy: { phone: 'asc' } } } : {}),
    },
  });
  if (!row) throw new NotFoundError('Contact group not found', 'CONTACT_GROUP_NOT_FOUND');
  return {
    ...toDto(row),
    ...(includeContacts && 'contacts' in row ? {
      contacts: (row as any).contacts.map((contact: any): ContactGroupContactDto => ({
        id: contact.id,
        phone: contact.phone,
        name: contact.name,
        variables: contact.variables && typeof contact.variables === 'object' && !Array.isArray(contact.variables)
          ? contact.variables as Record<string, string>
          : null,
      })),
    } : {}),
  };
}

export async function createContactGroup(input: {
  organizationId: string;
  uploadedById: string;
  name: string;
  originalFilename: string;
  buffer: Buffer;
}) {
  const parsed = previewContactCsv(input.buffer);
  const stored = await uploadCsvObject({
    organizationId: input.organizationId,
    uploadedById: input.uploadedById,
    fileName: input.originalFilename,
    buffer: input.buffer,
  });

  const db = prisma();
  try {
    const row = await db.contactGroup.create({
      data: {
        organizationId: input.organizationId,
        uploadedById: input.uploadedById,
        name: input.name,
        originalFilename: input.originalFilename,
        bucket: stored.bucket,
        objectKey: stored.objectKey,
        contactCount: parsed.valid.length,
        invalidCount: parsed.invalidRows.length,
        contacts: {
          create: parsed.valid.map((contact) => ({
            phone: contact.phone,
            name: contact.name,
            variables: contact.variables as Prisma.InputJsonValue,
          })),
        },
      },
      include: { uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } } },
    });
    return { group: toDto(row), invalidRows: parsed.invalidRows.slice(0, 100), headers: parsed.headers };
  } catch (error) {
    await deleteCsvObject(stored.bucket, stored.objectKey).catch(() => undefined);
    throw error;
  }
}

export async function updateContactGroup(organizationId: string, groupId: string, name: string) {
  const existing = await prisma().contactGroup.findFirst({ where: { id: groupId, organizationId }, select: { id: true } });
  if (!existing) throw new NotFoundError('Contact group not found', 'CONTACT_GROUP_NOT_FOUND');
  const row = await prisma().contactGroup.update({
    where: { id: groupId },
    data: { name },
    include: { uploadedBy: { select: { id: true, firstName: true, lastName: true, email: true } } },
  });
  return toDto(row);
}

export async function deleteContactGroup(organizationId: string, groupId: string) {
  const row = await prisma().contactGroup.findFirst({
    where: { id: groupId, organizationId },
    select: { id: true, bucket: true, objectKey: true },
  });
  if (!row) throw new NotFoundError('Contact group not found', 'CONTACT_GROUP_NOT_FOUND');

  await prisma().campaignContactGroup.deleteMany({ where: { groupId } });
  await prisma().contactGroup.delete({ where: { id: groupId } });
  await deleteCsvObject(row.bucket, row.objectKey).catch(() => undefined);
}

export async function downloadContactGroupCsv(organizationId: string, groupId: string) {
  const row = await prisma().contactGroup.findFirst({
    where: { id: groupId, organizationId },
    select: { originalFilename: true, bucket: true, objectKey: true },
  });
  if (!row) throw new NotFoundError('Contact group not found', 'CONTACT_GROUP_NOT_FOUND');
  const buffer = await downloadCsvObject(row.bucket, row.objectKey);
  return { buffer, originalFilename: row.originalFilename };
}
