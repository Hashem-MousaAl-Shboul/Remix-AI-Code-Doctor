import type { IssueCategory, IssueStatus, Severity } from './project';

export type ViewId =
  | 'upload'
  | 'analysis'
  | 'issues'
  | 'editor'
  | 'autofix'
  | 'reports'
  | 'assistant'
  | 'settings';

export type NavGroupId = 'intake' | 'diagnostics' | 'delivery';

export interface IssuesPresetFilter {
  severity?: 'all' | Severity;
  status?: 'all' | IssueStatus;
  category?: 'all' | IssueCategory;
  nonce: number;
}
