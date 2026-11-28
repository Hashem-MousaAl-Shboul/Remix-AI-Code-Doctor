import { ChevronDown, ChevronRight, FileCode2, Folder, FolderOpen } from 'lucide-react';
import { memo, useState } from 'react';
import type { CodeIssue, FileTreeNode } from '../types/project';

interface FileTreeProps {
  nodes: FileTreeNode[];
  selectedPath: string | null;
  issuesByFile: Map<string, CodeIssue[]>;
  onSelectFile: (path: string) => void;
  depth?: number;
}

export function FileTree({ nodes, selectedPath, issuesByFile, onSelectFile, depth = 0 }: FileTreeProps) {
  return (
    <div className="space-y-0.5">
      {nodes.map((node) => (
        <FileTreeRow
          key={node.path}
          node={node}
          selectedPath={selectedPath}
          issuesByFile={issuesByFile}
          onSelectFile={onSelectFile}
          depth={depth}
        />
      ))}
    </div>
  );
}

const FileTreeRow = memo(function FileTreeRow({
  node,
  selectedPath,
  issuesByFile,
  onSelectFile,
  depth,
}: {
  node: FileTreeNode;
  selectedPath: string | null;
  issuesByFile: Map<string, CodeIssue[]>;
  onSelectFile: (path: string) => void;
  depth: number;
}) {
  const [expanded, setExpanded] = useState(depth < 2);

  if (node.type === 'dir') {
    return (
      <div>
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          style={{ paddingInlineStart: `${depth * 12 + 8}px` }}
          className="w-full flex items-center gap-1.5 py-1.5 px-2 text-xs text-slate-300 hover:bg-slate-800/60 rounded-md transition-colors text-start cursor-pointer"
        >
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          )}
          {expanded ? (
            <FolderOpen className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          ) : (
            <Folder className="w-3.5 h-3.5 text-blue-400 shrink-0" />
          )}
          <span className="truncate font-medium">{node.name}</span>
        </button>
        {expanded && node.children && (
          <FileTree
            nodes={node.children}
            selectedPath={selectedPath}
            issuesByFile={issuesByFile}
            onSelectFile={onSelectFile}
            depth={depth + 1}
          />
        )}
      </div>
    );
  }

  const openIssues = (issuesByFile.get(node.path) ?? []).filter((i) => i.status === 'open');
  const hasCritical = openIssues.some((i) => i.severity === 'critical' || i.severity === 'high');
  const isSelected = selectedPath === node.path;

  return (
    <button
      type="button"
      onClick={() => onSelectFile(node.path)}
      style={{ paddingInlineStart: `${depth * 12 + 24}px` }}
      className={`w-full flex items-center justify-between gap-2 py-1.5 px-2 text-xs rounded-md transition-colors text-start cursor-pointer ${
        isSelected ? 'bg-blue-600/20 text-blue-200 border border-blue-500/40' : 'text-slate-300 hover:bg-slate-800/60'
      }`}
    >
      <span className="inline-flex items-center gap-1.5 min-w-0">
        <FileCode2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
        <span className="truncate font-mono">{node.name}</span>
      </span>
      {openIssues.length > 0 && (
        <span
          className={`text-[11px] font-mono tabular-nums shrink-0 ${
            hasCritical ? 'text-red-400 font-semibold' : 'text-amber-400'
          }`}
        >
          {openIssues.length}
        </span>
      )}
    </button>
  );
});
