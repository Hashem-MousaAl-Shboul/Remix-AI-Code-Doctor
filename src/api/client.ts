import type { AnalysisSettings, ChatMessage, PatchRecord, ProjectSummary } from '../types/project';

async function handleJsonResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    let errMsg = `Request failed (${res.status})`;
    try {
      const data = await res.json();
      if (data?.error) errMsg = data.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(errMsg);
  }
  return (await res.json()) as T;
}

export async function uploadZipProject(file: File): Promise<ProjectSummary> {
  const form = new FormData();
  form.append('archive', file);
  const res = await fetch('/api/projects/upload-zip', {
    method: 'POST',
    body: form,
  });
  return handleJsonResponse<ProjectSummary>(res);
}

export async function uploadIndividualFiles(
  files: File[],
  paths?: string[],
  projectName?: string
): Promise<ProjectSummary> {
  const form = new FormData();
  for (const f of files) {
    form.append('files', f);
  }
  if (paths && paths.length === files.length) {
    form.append('paths', JSON.stringify(paths));
  }
  if (projectName) {
    form.append('projectName', projectName);
  }
  const res = await fetch('/api/projects/upload-files', {
    method: 'POST',
    body: form,
  });
  return handleJsonResponse<ProjectSummary>(res);
}

export async function loadRealSampleProject(): Promise<ProjectSummary> {
  const res = await fetch('/api/projects/sample', { method: 'POST' });
  return handleJsonResponse<ProjectSummary>(res);
}

export async function fetchProjectSession(id: string, token: string): Promise<ProjectSummary> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}`, {
    headers: { 'x-workspace-token': token },
  });
  return handleJsonResponse<ProjectSummary>(res);
}

export async function updateProjectSettings(
  id: string,
  token: string,
  settings: Partial<AnalysisSettings>
): Promise<ProjectSummary> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/settings`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'x-workspace-token': token,
    },
    body: JSON.stringify(settings),
  });
  return handleJsonResponse<ProjectSummary>(res);
}

export async function reanalyzeProject(id: string, token: string): Promise<ProjectSummary> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/reanalyze`, {
    method: 'POST',
    headers: { 'x-workspace-token': token },
  });
  return handleJsonResponse<ProjectSummary>(res);
}

export async function toggleIgnoreIssue(id: string, token: string, issueId: string): Promise<ProjectSummary> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/issues/${encodeURIComponent(issueId)}/ignore`, {
    method: 'POST',
    headers: { 'x-workspace-token': token },
  });
  return handleJsonResponse<ProjectSummary>(res);
}

export async function proposePatch(
  id: string,
  token: string,
  issueIds: string[]
): Promise<{ patch: PatchRecord; summary: ProjectSummary }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/patches/propose`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-workspace-token': token,
    },
    body: JSON.stringify({ issueIds }),
  });
  return handleJsonResponse<{ patch: PatchRecord; summary: ProjectSummary }>(res);
}

export async function proposeBatchPatchesRequest(
  id: string,
  token: string,
  issueIds: string[]
): Promise<{ patches: PatchRecord[]; summary: ProjectSummary }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/patches/propose-batch`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-workspace-token': token,
    },
    body: JSON.stringify({ issueIds }),
  });
  return handleJsonResponse<{ patches: PatchRecord[]; summary: ProjectSummary }>(res);
}

export async function applyAllPendingPatchesRequest(
  id: string,
  token: string
): Promise<{ summary: ProjectSummary }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/patches/apply-all-pending`, {
    method: 'POST',
    headers: { 'x-workspace-token': token },
  });
  return handleJsonResponse<{ summary: ProjectSummary }>(res);
}

export async function applyPatch(
  id: string,
  token: string,
  patchId: string
): Promise<{ patch: PatchRecord; summary: ProjectSummary }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/patches/${encodeURIComponent(patchId)}/apply`, {
    method: 'POST',
    headers: { 'x-workspace-token': token },
  });
  return handleJsonResponse<{ patch: PatchRecord; summary: ProjectSummary }>(res);
}

export async function rollbackPatchRequest(
  id: string,
  token: string,
  patchId: string
): Promise<{ patch: PatchRecord; summary: ProjectSummary }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/patches/${encodeURIComponent(patchId)}/rollback`, {
    method: 'POST',
    headers: { 'x-workspace-token': token },
  });
  return handleJsonResponse<{ patch: PatchRecord; summary: ProjectSummary }>(res);
}

export async function rejectPatchRequest(
  id: string,
  token: string,
  patchId: string
): Promise<{ patch: PatchRecord; summary: ProjectSummary }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/patches/${encodeURIComponent(patchId)}/reject`, {
    method: 'POST',
    headers: { 'x-workspace-token': token },
  });
  return handleJsonResponse<{ patch: PatchRecord; summary: ProjectSummary }>(res);
}

export async function sendAssistantMessage(
  id: string,
  token: string,
  message: string,
  history: ChatMessage[],
  activeFilePath: string | undefined,
  lang: 'ar' | 'en'
): Promise<{ reply: string; referencedFiles: string[] }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-workspace-token': token,
    },
    body: JSON.stringify({ message, history, activeFilePath, lang }),
  });
  return handleJsonResponse<{ reply: string; referencedFiles: string[] }>(res);
}

export function getDownloadFixedZipUrl(id: string, token: string): string {
  return `/api/projects/${encodeURIComponent(id)}/download?token=${encodeURIComponent(token)}`;
}

export interface ExpoBundleRequest {
  siteUrl: string;
  appName?: string;
  slug?: string;
  packageId?: string;
  version?: string;
  defaultProfile?: 'preview' | 'production' | 'development';
}

export interface ExpoBundleResponse {
  config: Required<ExpoBundleRequest> & { scheme: string };
  files: Record<string, string>;
}

export async function previewExpoBundle(payload: ExpoBundleRequest): Promise<ExpoBundleResponse> {
  const res = await fetch('/api/expo/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJsonResponse<ExpoBundleResponse>(res);
}

export function getExpoZipDownloadUrl(payload: ExpoBundleRequest): string {
  const params = new URLSearchParams();
  params.set('url', payload.siteUrl);
  if (payload.appName) params.set('name', payload.appName);
  if (payload.slug) params.set('slug', payload.slug);
  if (payload.packageId) params.set('packageId', payload.packageId);
  if (payload.version) params.set('version', payload.version);
  if (payload.defaultProfile) params.set('profile', payload.defaultProfile);
  return `/api/expo/download-zip?${params.toString()}`;
}

export async function analyzeExpoBundle(payload: ExpoBundleRequest): Promise<ProjectSummary> {
  const res = await fetch('/api/expo/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return handleJsonResponse<ProjectSummary>(res);
}

export async function importProjectByUrl(url: string): Promise<ProjectSummary> {
  const res = await fetch('/api/projects/import-url', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  return handleJsonResponse<ProjectSummary>(res);
}

export async function fetchSiteInfo(): Promise<{
  officialUrl: string;
  requestOrigin: string;
  localUrls: string[];
  port: number;
}> {
  const res = await fetch('/api/site-info');
  return handleJsonResponse<{
    officialUrl: string;
    requestOrigin: string;
    localUrls: string[];
    port: number;
  }>(res);
}

export interface CiCdTestReport {
  passed: boolean;
  totalFilesChecked: number;
  openStaticCount: number;
  criticalOrHighCount: number;
  unresolvedDependencies: number;
  checkedAt: string;
}

export async function runCiCdTestsRequest(
  id: string,
  token: string
): Promise<{ report: CiCdTestReport; summary: ProjectSummary }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/ci-test`, {
    method: 'POST',
    headers: { 'x-workspace-token': token },
  });
  return handleJsonResponse<{ report: CiCdTestReport; summary: ProjectSummary }>(res);
}

export async function rollbackAllPatchesRequest(
  id: string,
  token: string
): Promise<{ rolledCount: number; summary: ProjectSummary }> {
  const res = await fetch(`/api/projects/${encodeURIComponent(id)}/rollback-all`, {
    method: 'POST',
    headers: { 'x-workspace-token': token },
  });
  return handleJsonResponse<{ rolledCount: number; summary: ProjectSummary }>(res);
}



