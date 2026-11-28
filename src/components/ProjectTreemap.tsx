import { hierarchy, interpolateRgbBasis, scaleSequential, treemap, treemapSquarify } from 'd3';
import { LayoutGrid } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SEVERITY_LABELS, UI_TEXT, type Lang } from '../i18n/translations';
import type { ProjectFile, ProjectSummary, Severity } from '../types/project';

interface ProjectTreemapProps {
  project: ProjectSummary;
  lang: Lang;
  onSelectFile: (path: string) => void;
}

interface FileStats {
  file: ProjectFile;
  totalIssues: number;
  openIssues: number;
  highestSeverity: Severity | null;
}

interface TreemapDatum {
  name: string;
  path: string;
  fileStats?: FileStats;
  children?: TreemapDatum[];
}

const SEVERITY_RANK: Record<Severity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1,
};

function buildTree(
  files: ProjectFile[],
  statsMap: Map<string, FileStats>,
  rootLabel: string
): TreemapDatum {
  const root: TreemapDatum = {
    name: rootLabel,
    path: '',
    children: [],
  };

  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    let current = root;

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isLeaf = i === parts.length - 1;
      const nodePath = parts.slice(0, i + 1).join('/');

      if (!current.children) current.children = [];

      if (isLeaf) {
        current.children.push({
          name: part,
          path: file.path,
          fileStats: statsMap.get(file.path) ?? {
            file,
            totalIssues: 0,
            openIssues: 0,
            highestSeverity: null,
          },
        });
      } else {
        let dirNode = current.children.find((c) => !c.fileStats && c.path === nodePath);
        if (!dirNode) {
          dirNode = { name: part, path: nodePath, children: [] };
          current.children.push(dirNode);
        }
        current = dirNode;
      }
    }
  }

  return root;
}

function findSubtree(node: TreemapDatum, targetPath: string): TreemapDatum | null {
  if (node.path === targetPath) return node;
  if (!node.children) return null;
  for (const child of node.children) {
    if (!child.fileStats) {
      const found = findSubtree(child, targetPath);
      if (found) return found;
    }
  }
  return null;
}

export function ProjectTreemap({ project, lang, onSelectFile }: ProjectTreemapProps) {
  const t = UI_TEXT[lang];
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 880, height: 420 });
  const [issueScope, setIssueScope] = useState<'all' | 'open'>('all');
  const [zoomPath, setZoomPath] = useState<string>('');
  const [hovered, setHovered] = useState<{
    stats: FileStats;
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    setZoomPath('');
    setHovered(null);
  }, [project.id]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 100) {
        const nextWidth = Math.floor(rect.width);
        const nextHeight = nextWidth < 640 ? 360 : 440;
        setSize((prev) =>
          prev.width === nextWidth && prev.height === nextHeight
            ? prev
            : { width: nextWidth, height: nextHeight }
        );
      }
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const fileStatsMap = useMemo(() => {
    const map = new Map<string, FileStats>();
    for (const file of project.files) {
      map.set(file.path, {
        file,
        totalIssues: 0,
        openIssues: 0,
        highestSeverity: null,
      });
    }

    for (const iss of project.issues) {
      const entry = map.get(iss.filePath);
      if (!entry) continue;
      entry.totalIssues += 1;
      if (iss.status === 'open') {
        entry.openIssues += 1;
      }
      const considerForSeverity = issueScope === 'all' || iss.status === 'open';
      if (
        considerForSeverity &&
        (!entry.highestSeverity || SEVERITY_RANK[iss.severity] > SEVERITY_RANK[entry.highestSeverity])
      ) {
        entry.highestSeverity = iss.severity;
      }
    }

    return map;
  }, [project.files, project.issues, issueScope]);

  const fullTree = useMemo(
    () => buildTree(project.files, fileStatsMap, t.analysis.treemap.rootLabel),
    [project.files, fileStatsMap, t.analysis.treemap.rootLabel]
  );

  const activeSubtree = useMemo(() => {
    if (!zoomPath) return fullTree;
    return findSubtree(fullTree, zoomPath) ?? fullTree;
  }, [fullTree, zoomPath]);

  const { leaves, groups, maxIssues, colorScale } = useMemo(() => {
    const rootHierarchy = hierarchy<TreemapDatum>(activeSubtree)
      .sum((d) => (d.fileStats ? Math.max(d.fileStats.file.lines, 1) : 0))
      .sort((a, b) => (b.value ?? 0) - (a.value ?? 0));

    const layout = treemap<TreemapDatum>()
      .size([size.width, size.height])
      .tile(treemapSquarify)
      .paddingOuter(4)
      .paddingInner(3)
      .paddingTop((node) => (node.depth >= 1 && node.children && node.children.length > 0 ? 20 : 0));

    const laidOut = layout(rootHierarchy);
    const leafNodes = laidOut.leaves().filter((n) => Boolean(n.data.fileStats));
    const groupNodes = laidOut
      .descendants()
      .filter((n) => n.depth >= 1 && n.children && n.children.length > 0 && n.x1 - n.x0 >= 48 && n.y1 - n.y0 >= 28);

    let peak = 0;
    for (const leaf of leafNodes) {
      const stats = leaf.data.fileStats!;
      const count = issueScope === 'open' ? stats.openIssues : stats.totalIssues;
      if (count > peak) peak = count;
    }

    const domainMax = Math.max(peak, 3);
    const interpolator = interpolateRgbBasis(['#78350F', '#C2410C', '#DC2626', '#991B1B']);
    const scale = scaleSequential(interpolator).domain([1, domainMax]);

    return {
      leaves: leafNodes,
      groups: groupNodes,
      maxIssues: peak,
      colorScale: scale,
    };
  }, [activeSubtree, size.width, size.height, issueScope]);

  const breadcrumbs = useMemo(() => {
    if (!zoomPath) return [];
    const parts = zoomPath.split('/').filter(Boolean);
    return parts.map((name, idx) => ({
      name,
      path: parts.slice(0, idx + 1).join('/'),
    }));
  }, [zoomPath]);

  const getTileColors = (count: number) => {
    if (count <= 0) {
      return {
        fill: '#0F2922',
        stroke: '#1F5143',
      };
    }
    return {
      fill: colorScale(Math.max(1, count)),
      stroke: '#334155',
    };
  };

  return (
    <div className="rounded-xl border border-slate-800/90 bg-[#0F1624] overflow-hidden">
      {/* Header + Controls + Color Legend */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 border-b border-slate-800/90">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <LayoutGrid className="w-4 h-4 text-blue-400 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-100">{t.analysis.treemap.title}</h3>
          </div>
          <p className="text-xs text-slate-400">{t.analysis.treemap.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          {/* Continuous Color Legend */}
          <div className="flex items-center gap-2.5 text-[11px] text-slate-400 font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span
                className="w-3 h-3 rounded-xs border border-[#1F5143] bg-[#0F2922] inline-block shrink-0"
                aria-hidden="true"
              />
              <span>{t.analysis.treemap.cleanLabel}</span>
            </span>
            <span className="text-slate-600" aria-hidden="true">|</span>
            <span>1</span>
            <div
              className="w-20 h-2.5 rounded-xs border border-slate-700 shrink-0"
              style={{
                background: 'linear-gradient(to right, #78350F, #C2410C, #DC2626, #991B1B)',
              }}
              aria-hidden="true"
            />
            <span>
              {Math.max(maxIssues, 1)}+ {t.analysis.treemap.issuesUnit}
            </span>
          </div>

          {/* Issue Scope Toggle */}
          <div className="flex items-center gap-1 p-1 bg-[#090D16] rounded-lg border border-slate-800">
            <button
              type="button"
              onClick={() => setIssueScope('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                issueScope === 'all' ? 'bg-[#131C2E] text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.analysis.treemap.allIssues}
            </button>
            <button
              type="button"
              onClick={() => setIssueScope('open')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                issueScope === 'open' ? 'bg-[#131C2E] text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {t.analysis.treemap.openIssues}
            </button>
          </div>
        </div>
      </div>

      {/* Directory Drill-down Breadcrumb */}
      {breadcrumbs.length > 0 && (
        <div
          dir="ltr"
          className="px-5 py-2 border-b border-slate-800/80 bg-[#090D16] flex flex-wrap items-center gap-1.5 text-xs font-mono"
        >
          <button
            type="button"
            onClick={() => setZoomPath('')}
            className="text-blue-400 hover:text-blue-300 cursor-pointer"
          >
            {t.analysis.treemap.rootLabel}
          </button>
          {breadcrumbs.map((crumb, idx) => (
            <span key={crumb.path} className="inline-flex items-center gap-1.5">
              <span className="text-slate-600">/</span>
              {idx === breadcrumbs.length - 1 ? (
                <span className="text-slate-200 font-semibold">{crumb.name}</span>
              ) : (
                <button
                  type="button"
                  onClick={() => setZoomPath(crumb.path)}
                  className="text-blue-400 hover:text-blue-300 cursor-pointer"
                >
                  {crumb.name}
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {/* Treemap Canvas */}
      {project.files.length === 0 ? (
        <div className="p-8 text-center text-xs text-slate-500">{t.analysis.treemap.noFiles}</div>
      ) : (
        <div ref={containerRef} className="relative w-full bg-[#090D16] select-none">
          <svg
            width={size.width}
            height={size.height}
            viewBox={`0 0 ${size.width} ${size.height}`}
            className="block w-full h-auto"
            role="img"
            aria-label={t.analysis.treemap.title}
            onMouseLeave={() => setHovered(null)}
          >
            <defs>
              {leaves.map((leaf, idx) => {
                const w = Math.max(0, leaf.x1 - leaf.x0 - 6);
                const h = Math.max(0, leaf.y1 - leaf.y0 - 4);
                return (
                  <clipPath key={`clip-${idx}`} id={`treemap-leaf-clip-${idx}`}>
                    <rect x={leaf.x0 + 3} y={leaf.y0 + 2} width={w} height={h} rx={2} />
                  </clipPath>
                );
              })}
            </defs>

            {/* Directory Group Containers */}
            {groups.map((grp) => {
              const w = Math.max(0, grp.x1 - grp.x0);
              const h = Math.max(0, grp.y1 - grp.y0);
              return (
                <g key={`dir-${grp.data.path}`}>
                  <rect
                    x={grp.x0}
                    y={grp.y0}
                    width={w}
                    height={h}
                    rx={4}
                    fill="#0F1624"
                    fillOpacity={0.7}
                    stroke="#1E293B"
                    strokeWidth={1}
                  />
                  <text
                    x={grp.x0 + 7}
                    y={grp.y0 + 14}
                    fill="#94A3B8"
                    fontSize={10}
                    fontFamily="JetBrains Mono, monospace"
                    className="cursor-pointer hover:fill-blue-400"
                    onClick={() => setZoomPath(grp.data.path)}
                  >
                    {grp.data.name}/
                  </text>
                </g>
              );
            })}

            {/* File Leaf Tiles */}
            {leaves.map((leaf, idx) => {
              const stats = leaf.data.fileStats!;
              const count = issueScope === 'open' ? stats.openIssues : stats.totalIssues;
              const { fill, stroke } = getTileColors(count);
              const w = Math.max(0, leaf.x1 - leaf.x0);
              const h = Math.max(0, leaf.y1 - leaf.y0);
              const isHovered = hovered?.stats.file.path === stats.file.path;
              const showTitle = w >= 54 && h >= 26;
              const showMeta = w >= 78 && h >= 44;

              return (
                <g
                  key={stats.file.path}
                  className="cursor-pointer"
                  onClick={() => onSelectFile(stats.file.path)}
                  onMouseMove={(e) => {
                    const rect = containerRef.current?.getBoundingClientRect();
                    if (!rect) return;
                    setHovered({
                      stats,
                      x: e.clientX - rect.left,
                      y: e.clientY - rect.top,
                    });
                  }}
                >
                  <rect
                    x={leaf.x0}
                    y={leaf.y0}
                    width={w}
                    height={h}
                    rx={3}
                    fill={fill}
                    stroke={isHovered ? '#60A5FA' : stroke}
                    strokeWidth={isHovered ? 1.75 : 1}
                  />

                  {showTitle && (
                    <g clipPath={`url(#treemap-leaf-clip-${idx})`} pointerEvents="none">
                      <text
                        x={leaf.x0 + 6}
                        y={leaf.y0 + 16}
                        fill="#F8FAFC"
                        fontSize={11}
                        fontWeight={600}
                        fontFamily="JetBrains Mono, monospace"
                      >
                        {leaf.data.name}
                      </text>
                      {showMeta && (
                        <text
                          x={leaf.x0 + 6}
                          y={leaf.y0 + 31}
                          fill="#CBD5E1"
                          fontSize={10}
                          fontFamily="JetBrains Mono, monospace"
                        >
                          {stats.file.lines}L · {count}
                        </text>
                      )}
                    </g>
                  )}
                </g>
              );
            })}
          </svg>

          {/* Interactive Floating Tooltip */}
          {hovered && (
            <div
              dir={lang === 'ar' ? 'rtl' : 'ltr'}
              className="pointer-events-none absolute z-20 w-64 rounded-lg border border-slate-700 bg-[#0D131F]/95 p-3 shadow-xl space-y-1.5 text-xs"
              style={{
                left: `${Math.min(Math.max(12, hovered.x + 14), Math.max(12, size.width - 270))}px`,
                top: `${Math.min(Math.max(12, hovered.y + 14), Math.max(12, size.height - 135))}px`,
              }}
            >
              <div dir="ltr" className="font-mono font-semibold text-blue-300 truncate">
                {hovered.stats.file.path}
              </div>
              <div className="flex items-center justify-between text-slate-300 font-mono tabular-nums">
                <span>{hovered.stats.file.language}</span>
                <span>
                  {hovered.stats.file.lines.toLocaleString()} {t.analysis.treemap.linesUnit}
                </span>
              </div>
              <div className="pt-1 border-t border-slate-800 flex items-center justify-between font-mono tabular-nums">
                <span className="text-slate-400">
                  {issueScope === 'open' ? t.analysis.treemap.openIssues : t.analysis.treemap.allIssues}
                </span>
                <span
                  className={
                    (issueScope === 'open' ? hovered.stats.openIssues : hovered.stats.totalIssues) > 0
                      ? 'text-red-400 font-semibold'
                      : 'text-emerald-400 font-semibold'
                  }
                >
                  {issueScope === 'open' ? hovered.stats.openIssues : hovered.stats.totalIssues}{' '}
                  {(issueScope === 'open' ? hovered.stats.openIssues : hovered.stats.totalIssues) === 1
                    ? t.analysis.treemap.issueSingle
                    : t.analysis.treemap.issuesUnit}
                </span>
              </div>
              {hovered.stats.highestSeverity && (
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>{t.analysis.treemap.highestSeverity}</span>
                  <span className="font-semibold text-slate-200">
                    {SEVERITY_LABELS[hovered.stats.highestSeverity][lang]}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
