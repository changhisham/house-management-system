import { useRef, useState } from 'react'
import { Download, Eye, FileText, Image as ImageIcon, Loader2, Paperclip, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useMut, useRows } from '@/hooks/useData'
import { useAuth } from '@/hooks/useAuth'
import { useOnline } from '@/hooks/useOnline'
import { formatDate } from '@/lib/dates'
import { ACCEPTED_TYPES, isImage, removeDocument, signedUrl, uploadDocument } from '@/lib/documents'
import { friendlyError } from '@/lib/errors'
import { formatBytes } from '@/lib/format'
import { supabase } from '@/lib/supabase'
import type { DocumentRow } from '@/lib/types'
import { ConfirmDialog } from './ConfirmDialog'
import { EmptyState, LoadingState } from './states'

export function useDocumentPreview() {
  const [preview, setPreview] = useState<{ doc: DocumentRow; url: string } | null>(null)
  const open = async (doc: DocumentRow) => {
    try {
      setPreview({ doc, url: await signedUrl(doc) })
    } catch (e) {
      toast.error(friendlyError(e))
    }
  }
  const download = async (doc: DocumentRow) => {
    try {
      window.location.assign(await signedUrl(doc, doc.file_name))
    } catch (e) {
      toast.error(friendlyError(e))
    }
  }
  const dialog = (
    <Dialog open={Boolean(preview)} onOpenChange={(o) => !o && setPreview(null)}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="truncate pr-6">{preview?.doc.title}</DialogTitle>
        </DialogHeader>
        {preview &&
          (isImage(preview.doc.mime_type) ? (
            <img src={preview.url} alt={preview.doc.title} className="max-h-[70dvh] w-full rounded-lg object-contain" />
          ) : preview.doc.mime_type === 'application/pdf' ? (
            <iframe src={preview.url} title={preview.doc.title} className="h-[70dvh] w-full rounded-lg border" />
          ) : (
            <div className="py-8 text-center text-sm text-muted-foreground">
              Preview isn’t available for this file type.
              <div className="mt-3">
                <Button onClick={() => download(preview.doc)}>
                  <Download /> Download
                </Button>
              </div>
            </div>
          ))}
      </DialogContent>
    </Dialog>
  )
  return { open, download, dialog }
}

/** Files attached to a record (bill, expense, maintenance, asset…). */
export function Attachments({
  householdId,
  entityType,
  entityId,
  category = 'other',
  canEdit,
  accept,
  label = 'Attachments',
}: {
  householdId: string
  entityType: string
  entityId: string
  category?: string
  canEdit: boolean
  accept?: string
  label?: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [uploading, setUploading] = useState(false)
  const [toDelete, setToDelete] = useState<DocumentRow | null>(null)
  const online = useOnline()
  const { session } = useAuth()
  const key = ['documents', householdId, entityType, entityId]
  const docs = useRows<DocumentRow>(key, () =>
    supabase.from('documents').select('*').eq('entity_type', entityType).eq('entity_id', entityId).is('deleted_at', null).order('created_at', { ascending: false }),
  )
  const preview = useDocumentPreview()
  const del = useMut((d: DocumentRow) => removeDocument(d), { invalidate: [key, ['documents']], success: 'File removed' })
  const allowed = canEdit

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return
    setUploading(true)
    try {
      for (const file of Array.from(files)) {
        await uploadDocument(file, { householdId, userId: session!.user.id, title: file.name.replace(/\.[^.]+$/, ''), category, entityType, entityId })
      }
      toast.success(files.length > 1 ? `${files.length} files uploaded` : 'File uploaded')
      await docs.refetch()
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setUploading(false)
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <Paperclip className="size-4 text-muted-foreground" /> {label}
        </h3>
        {allowed && (
          <>
            <input ref={inputRef} type="file" multiple hidden accept={accept ?? ACCEPTED_TYPES.join(',')} onChange={(e) => onFiles(e.target.files)} />
            <Button size="sm" variant="outline" disabled={uploading || !online} onClick={() => inputRef.current?.click()}>
              {uploading ? <Loader2 className="animate-spin" /> : <Upload />} Upload
            </Button>
          </>
        )}
      </div>
      {docs.isLoading ? (
        <LoadingState rows={2} />
      ) : (docs.data?.length ?? 0) === 0 ? (
        <EmptyState icon={Paperclip} title="No files attached" className="py-6" />
      ) : (
        <ul className="divide-y rounded-xl border">
          {docs.data!.map((d) => (
            <li key={d.id} className="flex items-center gap-3 px-3 py-2.5">
              {isImage(d.mime_type) ? <ImageIcon className="size-4 shrink-0 text-info" /> : <FileText className="size-4 shrink-0 text-primary" />}
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{d.title}</p>
                <p className="text-xs text-muted-foreground">
                  {formatBytes(d.size_bytes)} · {formatDate(d.created_at)}
                </p>
              </div>
              <Button size="icon-sm" variant="ghost" onClick={() => preview.open(d)} aria-label="Preview">
                <Eye />
              </Button>
              <Button size="icon-sm" variant="ghost" onClick={() => preview.download(d)} aria-label="Download">
                <Download />
              </Button>
              {allowed && (
                <Button size="icon-sm" variant="ghost" onClick={() => setToDelete(d)} aria-label="Remove">
                  <Trash2 />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {preview.dialog}
      <ConfirmDialog
        open={Boolean(toDelete)}
        onOpenChange={(o) => !o && setToDelete(null)}
        title="Remove file?"
        description="The file will be deleted. A record that it existed stays in the activity log."
        confirmLabel="Remove"
        destructive
        onConfirm={() => del.mutateAsync(toDelete!)}
      />
    </div>
  )
}
