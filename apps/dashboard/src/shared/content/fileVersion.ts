export interface FileVersion {
  resourceId: string;
  path: string;
  commit: string;
}

export function fileURL({ resourceId, path, commit }: FileVersion) {
  return `/api/resources/${encodeURIComponent(resourceId)}/file?path=${encodeURIComponent(path)}&commit=${encodeURIComponent(commit)}`;
}
