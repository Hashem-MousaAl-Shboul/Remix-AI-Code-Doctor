import { jsPDF } from 'jspdf';
import { Download, FileJson, FileText, Printer } from 'lucide-react';
import { CATEGORY_LABELS, SEVERITY_LABELS, UI_TEXT, type Lang } from '../i18n/translations';
import type { ProjectSummary } from '../types/project';

interface ReportsViewProps {
  project: ProjectSummary | null;
  lang: Lang;
  onNavigateUpload: () => void;
}

export function ReportsView({ project, lang, onNavigateUpload }: ReportsViewProps) {
  const t = UI_TEXT[lang];

  if (!project) {
    return (
      <div className="rounded-xl border border-slate-800 bg-[#111827] p-10 text-center space-y-4">
        <p className="text-sm text-slate-400">{t.analysis.noProject}</p>
        <button
          type="button"
          onClick={onNavigateUpload}
          className="px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-sm font-semibold text-white cursor-pointer"
        >
          {t.actions.newProject}
        </button>
      </div>
    );
  }

  const handleExportJson = () => {
    const reportPayload = {
      generatedAt: new Date().toISOString(),
      project: {
        name: project.name,
        uploadType: project.uploadType,
        totalSize: project.totalSize,
        fileCount: project.fileCount,
        totalLines: project.totalLines,
        frameworks: project.frameworks,
        languages: project.languages,
        files: project.files.map((f) => ({ path: f.path, language: f.language, lines: f.lines, size: f.size })),
      },
      metrics: project.metrics,
      secretWarnings: project.secretWarnings,
      issues: project.issues,
      patches: project.patches.map((p) => ({
        id: p.id,
        filePath: p.filePath,
        issueIds: p.issueIds,
        status: p.status,
        retestStatus: p.retestStatus,
        retestMessage: p.retestMessage,
        explanation: p.explanation,
        changedSummary: p.changedSummary,
        appliedAt: p.appliedAt,
      })),
      auditLog: project.auditLog,
    };

    const blob = new Blob([JSON.stringify(reportPayload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${project.name.replace(/[^a-zA-Z0-9._-]/g, '_')}-report.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportArabicPdf = () => {
    // Render crisp UTF-8 RTL Arabic text via Canvas 2D onto A4 pages inside jsPDF
    const pageW = 1190;
    const pageH = 1684;
    const margin = 76;
    const contentW = pageW - margin * 2;
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });

    const createPageCanvas = () => {
      const canvas = document.createElement('canvas');
      canvas.width = pageW;
      canvas.height = pageH;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, pageW, pageH);
      return { canvas, ctx };
    };

    let { canvas, ctx } = createPageCanvas();
    let y = 90;
    let firstPage = true;

    const flushPage = () => {
      const imgData = canvas.toDataURL('image/png');
      if (!firstPage) doc.addPage();
      firstPage = false;
      doc.addImage(imgData, 'PNG', 0, 0, 595.28, 841.89);
      const next = createPageCanvas();
      canvas = next.canvas;
      ctx = next.ctx;
      y = 90;
    };

    const drawParagraph = (text: string, fontSize = 22, color = '#1e293b', bold = false, gap = 10) => {
      ctx.font = `${bold ? '700' : '400'} ${fontSize}px "IBM Plex Sans Arabic", "Plus Jakarta Sans", sans-serif`;
      ctx.fillStyle = color;
      ctx.direction = 'rtl';
      ctx.textAlign = 'right';

      const words = text.split(/\s+/);
      const lines: string[] = [];
      let current = '';
      for (const word of words) {
        const test = current ? `${current} ${word}` : word;
        if (ctx.measureText(test).width > contentW) {
          if (current) {
            lines.push(current);
            current = '';
          }
          if (ctx.measureText(word).width > contentW) {
            let chunk = '';
            for (const ch of word) {
              if (ctx.measureText(chunk + ch).width > contentW && chunk) {
                lines.push(chunk);
                chunk = ch;
              } else {
                chunk += ch;
              }
            }
            current = chunk;
          } else {
            current = word;
          }
        } else {
          current = test;
        }
      }
      if (current) lines.push(current);

      const lineH = Math.round(fontSize * 1.48);
      for (const l of lines) {
        if (y + lineH > pageH - 80) flushPage();
        ctx.font = `${bold ? '700' : '400'} ${fontSize}px "IBM Plex Sans Arabic", "Plus Jakarta Sans", sans-serif`;
        ctx.fillStyle = color;
        ctx.direction = 'rtl';
        ctx.textAlign = 'right';
        ctx.fillText(l, pageW - margin, y);
        y += lineH;
      }
      y += gap;
    };

    drawParagraph('التقرير الهندسي الشامل - AI Code Doctor', 32, '#0f172a', true, 10);
    drawParagraph(
      `المشروع: ${project.name} · الملفات: ${project.fileCount} · الأسطر: ${project.totalLines} · جودة المشروع: ${project.metrics.qualityScore}%`,
      20,
      '#475569',
      false,
      20
    );

    drawParagraph('1. ملخص التقنيات والمقاييس', 24, '#0f172a', true, 8);
    drawParagraph(`الأطر المكتشفة: ${project.frameworks.join('، ') || 'مشروع عام'}`, 20, '#334155', false, 6);
    drawParagraph(
      `إجمالي المشكلات: ${project.metrics.totalIssues} · حرجة: ${project.metrics.critical} · مرتفعة: ${project.metrics.high} · متوسطة: ${project.metrics.medium} · تم إصلاحها: ${project.metrics.fixedCount}`,
      20,
      '#334155',
      false,
      18
    );

    drawParagraph(`2. الأخطاء المكتشفة ومواقعها (${project.issues.length})`, 24, '#0f172a', true, 10);
    project.issues.forEach((iss, idx) => {
      drawParagraph(
        `${idx + 1}. [${SEVERITY_LABELS[iss.severity].ar}] ${iss.titleAr}`,
        20,
        '#0f172a',
        true,
        4
      );
      drawParagraph(
        `الموقع: ${iss.filePath} (السطر ${iss.line}) · الحالة: ${iss.status}`,
        18,
        '#1d4ed8',
        false,
        4
      );
      drawParagraph(`السبب: ${iss.causeAr}`, 18, '#334155', false, 4);
      drawParagraph(`الحل المقترح: ${iss.suggestedFixAr}`, 18, '#15803d', false, 14);
    });

    if (project.patches.length > 0) {
      drawParagraph(`3. التعديلات ونتائج إعادة الاختبار (${project.patches.length})`, 24, '#0f172a', true, 10);
      project.patches.forEach((p) => {
        drawParagraph(`${p.filePath} — ${t.autofix.statusLabels[p.status]}`, 20, '#0f172a', true, 4);
        drawParagraph(p.retestMessageAr || p.explanationAr, 18, '#334155', false, 12);
      });
    }

    if (project.auditLog.length > 0) {
      drawParagraph(`4. سجل التدقيق والعمليات (${project.auditLog.length})`, 24, '#0f172a', true, 10);
      project.auditLog.slice(0, 20).forEach((entry) => {
        drawParagraph(
          `• ${entry.detailAr} (${new Date(entry.timestamp).toLocaleTimeString()})`,
          17,
          '#475569',
          false,
          6
        );
      });
    }

    const finalImg = canvas.toDataURL('image/png');
    if (!firstPage) doc.addPage();
    doc.addImage(finalImg, 'PNG', 0, 0, 595.28, 841.89);
    doc.save(`${project.name.replace(/[^a-zA-Z0-9._-]/g, '_')}-report-ar.pdf`);
  };

  const handleExportPdf = () => {
    if (lang === 'ar') {
      handleExportArabicPdf();
      return;
    }
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 40;
    const maxLineWidth = pageWidth - margin * 2;
    let y = 48;

    const ensureSpace = (needed = 24) => {
      if (y + needed > pageHeight - 40) {
        doc.addPage();
        y = 48;
      }
    };

    const writeWrapped = (text: string, fontSize = 10, color: [number, number, number] = [30, 41, 59], bold = false) => {
      doc.setFont('helvetica', bold ? 'bold' : 'normal');
      doc.setFontSize(fontSize);
      doc.setTextColor(...color);
      const lines = doc.splitTextToSize(text, maxLineWidth) as string[];
      for (const line of lines) {
        ensureSpace(fontSize + 6);
        doc.text(line, margin, y);
        y += fontSize + 4;
      }
    };

    writeWrapped('AI Code Doctor - Engineering Audit Report', 16, [15, 23, 42], true);
    writeWrapped(
      `Project: ${project.name} | Files: ${project.fileCount} | Lines: ${project.totalLines} | Quality Score: ${project.metrics.qualityScore}%`,
      10,
      [71, 85, 105]
    );
    writeWrapped(`Generated: ${new Date().toISOString()}`, 9, [100, 116, 139]);
    y += 10;

    writeWrapped('1. Stack & Diagnostic Summary', 12, [15, 23, 42], true);
    writeWrapped(`Frameworks: ${project.frameworks.join(', ') || 'General'}`, 10);
    writeWrapped(
      `Languages: ${project.languages.map((l) => `${l.name} (${l.percentage}%)`).join(', ') || 'N/A'}`,
      10
    );
    writeWrapped(
      `Total Issues: ${project.metrics.totalIssues} | Critical: ${project.metrics.critical} | High: ${project.metrics.high} | Medium: ${project.metrics.medium} | Low: ${project.metrics.low} | Fixed: ${project.metrics.fixedCount}`,
      10
    );
    y += 10;

    writeWrapped(`2. Verified Issues (${project.issues.length})`, 12, [15, 23, 42], true);
    for (let idx = 0; idx < project.issues.length; idx++) {
      const iss = project.issues[idx];
      ensureSpace(64);
      writeWrapped(
        `${idx + 1}. [${iss.severity.toUpperCase()} | ${iss.status.toUpperCase()} | ${iss.confidence}] ${iss.title}`,
        10,
        [15, 23, 42],
        true
      );
      writeWrapped(`Location: ${iss.filePath} (Line ${iss.line})${iss.symbolName ? ` · Symbol: ${iss.symbolName}` : ''}`, 9, [37, 99, 235]);
      writeWrapped(`Cause: ${iss.cause}`, 9, [51, 65, 85]);
      writeWrapped(`Suggested Fix: ${iss.suggestedFix}`, 9, [22, 101, 52]);
      y += 6;
    }

    if (project.patches.length > 0) {
      y += 6;
      writeWrapped(`3. Applied & Proposed Patches (${project.patches.length})`, 12, [15, 23, 42], true);
      for (const p of project.patches) {
        ensureSpace(40);
        writeWrapped(
          `- ${p.filePath} [${p.status.toUpperCase()}] · Retest: ${p.retestStatus ?? 'pending'}`,
          10,
          [15, 23, 42],
          true
        );
        writeWrapped(p.retestMessage || p.explanation, 9, [51, 65, 85]);
        y += 4;
      }
    }

    doc.save(`${project.name.replace(/[^a-zA-Z0-9._-]/g, '_')}-report.pdf`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 print:hidden">
        <div>
          <h2 className="text-lg font-semibold text-slate-100">{t.reports.title}</h2>
          <p className="text-xs text-slate-400">{t.reports.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <FileJson className="w-4 h-4 text-blue-400" />
            <span>{t.actions.exportJson}</span>
          </button>
          <button
            type="button"
            onClick={handleExportPdf}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-blue-600 hover:bg-blue-500 text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            <span>{t.actions.exportPdf}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 cursor-pointer whitespace-nowrap"
          >
            <Printer className="w-4 h-4" />
            <span>{t.actions.printReport}</span>
          </button>
        </div>
      </div>

      <section className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-4">
        <div className="flex items-center gap-2 text-slate-100 font-semibold text-sm">
          <FileText className="w-4 h-4 text-blue-400" />
          <h3>{t.reports.sectionSummary}</h3>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
          <div>
            <div className="text-slate-400">{lang === 'ar' ? 'اسم المشروع' : 'Project'}</div>
            <div className="text-slate-100 font-mono mt-1">{project.name}</div>
          </div>
          <div>
            <div className="text-slate-400">{lang === 'ar' ? 'الملفات والأسطر' : 'Files & Lines'}</div>
            <div className="text-slate-100 font-mono tabular-nums mt-1">
              {project.fileCount} / {project.totalLines.toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-slate-400">{lang === 'ar' ? 'التقنيات المكتشفة' : 'Frameworks'}</div>
            <div className="text-slate-200 mt-1">{project.frameworks.join(', ') || '—'}</div>
          </div>
          <div>
            <div className="text-slate-400">{t.analysis.metrics.quality}</div>
            <div className="text-emerald-400 font-mono text-base font-bold tabular-nums mt-0.5">
              {project.metrics.qualityScore}%
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-[#111827] overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-800 font-semibold text-sm text-slate-100">
          {t.reports.sectionIssues} ({project.issues.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs text-start">
            <thead className="bg-slate-900/70 text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-4 text-start">{lang === 'ar' ? 'الخطورة' : 'Severity'}</th>
                <th className="py-2.5 px-4 text-start">{lang === 'ar' ? 'التصنيف' : 'Category'}</th>
                <th className="py-2.5 px-4 text-start">{lang === 'ar' ? 'الملف والسطر' : 'File & Line'}</th>
                <th className="py-2.5 px-4 text-start">{lang === 'ar' ? 'المشكلة والسبب' : 'Issue & Cause'}</th>
                <th className="py-2.5 px-4 text-start">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {project.issues.map((iss) => (
                <tr key={iss.id} className="align-top">
                  <td className="py-3 px-4 font-medium whitespace-nowrap">
                    {SEVERITY_LABELS[iss.severity][lang]}
                  </td>
                  <td className="py-3 px-4 text-slate-400 whitespace-nowrap">
                    {CATEGORY_LABELS[iss.category]?.[lang] ?? iss.category}
                  </td>
                  <td className="py-3 px-4 font-mono text-blue-400 whitespace-nowrap tabular-nums">
                    {iss.filePath}:{iss.line}
                  </td>
                  <td className="py-3 px-4 space-y-1">
                    <div className="font-medium text-slate-100">{lang === 'ar' ? iss.titleAr : iss.title}</div>
                    <div className="text-slate-400">{lang === 'ar' ? iss.causeAr : iss.cause}</div>
                  </td>
                  <td className="py-3 px-4 font-mono uppercase text-slate-300">{iss.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-3">
        <h3 className="text-sm font-semibold text-slate-100">
          {t.reports.sectionPatches} ({project.patches.length})
        </h3>
        {project.patches.length === 0 ? (
          <p className="text-xs text-slate-500">—</p>
        ) : (
          <div className="divide-y divide-slate-800">
            {project.patches.map((p) => (
              <div key={p.id} className="py-3 space-y-1 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-blue-400">{p.filePath}</span>
                  <span className="text-slate-300">
                    {t.autofix.statusLabels[p.status]} ·{' '}
                    {p.retestStatus ? t.autofix.retestLabels[p.retestStatus] : ''}
                  </span>
                </div>
                <p className="text-slate-400">{lang === 'ar' ? p.retestMessageAr || p.explanationAr : p.retestMessage || p.explanation}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-slate-800 bg-[#111827] p-6 space-y-3">
        <h3 className="text-sm font-semibold text-slate-100">{t.reports.sectionAudit}</h3>
        <div className="divide-y divide-slate-800/70 text-xs">
          {project.auditLog.map((entry) => (
            <div key={entry.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
              <span className="text-slate-200">{lang === 'ar' ? entry.detailAr : entry.detail}</span>
              <span className="font-mono text-slate-500 tabular-nums">
                {new Date(entry.timestamp).toLocaleTimeString()}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
