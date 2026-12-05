import { DOCUMENTS_BUCKET, supabase } from './supabase'
import type { DocumentRow } from './types'

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024
export const ACCEPTED_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword',
  'application/vnd.ms-excel',
]

export function validateFile(file: File): string | null {
  if (file.size === 0) return 'The file is empty.'
  if (file.size > MAX_UPLOAD_BYTES) return 'Files must be 25 MB or smaller.'
  if (!ACCEPTED_TYPES.includes(file.type)) return 'Unsupported file type. Upload PDF, images, Office documents, CSV or text.'
  return null
}

function safeName(name: string) {
  return name.normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(-120)
}

export interface UploadMeta {
  propertyId: string
  title: string
  category: string
  entityType?: string | null
  entityId?: string | null
  description?: string | null
  tags?: string[]
  issueDate?: string | null
  expiryDate?: string | null
  reminderDaysBefore?: number | null
}

/** Upload to the private bucket, then record metadata. Rolls back the object if the row fails. */
export async function uploadDocument(file: File, meta: UploadMeta): Promise<DocumentRow> {
  const problem = validateFile(file)
  if (problem) throw new Error(problem)
  const path = `${meta.propertyId}/${meta.entityType ?? 'general'}/${crypto.randomUUID()}-${safeName(file.name)}`
  const up = await supabase.storage.from(DOCUMENTS_BUCKET).upload(path, file, { contentType: file.type, upsert: false })
  if (up.error) throw up.error
  const { data, error } = await supabase
    .from('documents')
    .insert({
      property_id: meta.propertyId,
      category: meta.category,
      title: meta.title,
      description: meta.description ?? null,
      storage_path: path,
      file_name: file.name,
      mime_type: file.type,
      size_bytes: file.size,
      entity_type: meta.entityType ?? null,
      entity_id: meta.entityId ?? null,
      tags: meta.tags ?? [],
      issue_date: meta.issueDate ?? null,
      expiry_date: meta.expiryDate ?? null,
      reminder_days_before: meta.reminderDaysBefore ?? null,
    })
    .select()
    .single()
  if (error) {
    await supabase.storage.from(DOCUMENTS_BUCKET).remove([path])
    throw error
  }
  return data as DocumentRow
}

/** Short-lived signed URL (60 s). Files are never publicly accessible. */
export async function signedUrl(doc: Pick<DocumentRow, 'storage_path'>, download?: string): Promise<string> {
  const { data, error } = await supabase.storage.from(DOCUMENTS_BUCKET).createSignedUrl(doc.storage_path, 60, download ? { download } : undefined)
  if (error) throw error
  return data.signedUrl
}

/** Soft-delete metadata (kept for audit) and remove the stored object. */
export async function removeDocument(doc: DocumentRow) {
  const { error } = await supabase.from('documents').update({ deleted_at: new Date().toISOString() }).eq('id', doc.id)
  if (error) throw error
  await supabase.storage.from(DOCUMENTS_BUCKET).remove([doc.storage_path])
}

export const isImage = (mime: string) => mime.startsWith('image/')
