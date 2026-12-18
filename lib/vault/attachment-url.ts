export function attachmentUrl(rel: string): string {
  return `/api/attachments?path=${encodeURIComponent(rel)}`;
}
