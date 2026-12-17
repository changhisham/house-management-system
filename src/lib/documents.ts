import { DOCUMENTS_BUCKET, supabase } from './supabase'
import type { DocumentRow } from './types'

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024
export const ACCEPTED_TYPES = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'text/plain', 'text/csv']

export function validateFile(file: File): string | null {
  if (file.size === 0) return 'The file is empty.'
  if (file.size > MAX_UPLOAD_BYTES) return 'Files must be 25 MB or smaller.'
  if (!ACCEPTED_TYPES.includes(file.type)) return 'Unsupported file type. Upload a PDF, a photo (JPG, PNG, HEIC, WebP), CSV or text.'
  return null
}

function safeName(name: string) {
  return name.normalize('NFKD').replace(/[^\w.-]+/g, '_').slice(-120)
}

export interface UploadMeta {
  householdId: string
  userId: string
  title: string
  category: string
  entityType?: string | null
  entityId?: string | null
  expiresOn?: string | null
  notes?: string | null
}

/** Upload to the private bucket, then record metadata. Rolls back the object if the row fails. */
export async function uploadDocument(file: File, meta: UploadMeta): Promise<DocumentRow> {
  const problem = validateFile(file)
  if (problem) throw new Error(problem)
  const path = `${meta.householdId}/${meta.entityType ?? 'general'}/${crypto.randomUUID()}-${safeName(file.name)}`
  const up = await supabase.storage.from(DOCUMENTS_BUCKET).upload(path, file, { contentType: file.type, upsert: false })
  if (up.error) throw up.error
  const { data, error } = await supabase
    .from('documents')
    .insert({
      household_id: meta.householdId,
      category: meta.category,
      title: meta.title,
      uploaded_by: meta.userId,
      created_by: meta.userId,
      storage_path: path,
      file_name: file.name,
      mime_type: file.type,
      size_bytes: file.size,
      entity_type: meta.entityType ?? null,
      entity_id: meta.entityId ?? null,
      expires_on: meta.expiresOn ?? null,
      notes: meta.notes ?? null,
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

export const DOCUMENT_CATEGORIES = [
  { value: 'agreement', label: 'Tenancy & agreements' },
  { value: 'receipt', label: 'Receipts' },
  { value: 'utility_bill', label: 'Utility bills' },
  { value: 'invoice', label: 'Invoices & quotes' },
  { value: 'warranty', label: 'Warranties' },
  { value: 'manual', label: 'Manuals' },
  { value: 'photo', label: 'Photos' },
  { value: 'other', label: 'Other' },
]
export const documentCategoryLabel = (c: string) => DOCUMENT_CATEGORIES.find((x) => x.value === c)?.label ?? c

/** Where an attached file lives in the app. */
export function documentSource(d: Pick<DocumentRow, 'entity_type' | 'entity_id'>): { label: string; to: string | null } {
  const id = d.entity_id
  switch (d.entity_type) {
    case 'bill': return { label: 'Bill', to: `/bills/${id}` }
    case 'expense': return { label: 'Shared expense', to: `/expenses/${id}` }
    case 'rent_period': return { label: 'Rent', to: `/rent/${id}` }
    case 'rent_payment': return { label: 'Landlord payment', to: null }
    case 'transfer': return { label: 'Repayment', to: '/balances' }
    case 'chore': return { label: 'Chore', to: `/chores/${id}` }
    case 'maintenance': return { label: 'Repair', to: `/maintenance/${id}` }
    case 'move_in': return { label: 'Move-in payment', to: `/movein/${id}` }
    case 'inventory': return { label: 'Inventory item', to: `/inventory/${id}` }
    case 'remark': return { label: 'Remark', to: `/remarks/${id}` }
    case 'announcement': return { label: 'Notice', to: `/notices/${id}` }
    default: return { label: 'House documents', to: null }
  }
}
