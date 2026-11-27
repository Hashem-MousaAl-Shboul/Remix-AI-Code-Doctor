import crypto from 'node:crypto';
import path from 'node:path';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type {
  ChatMessage,
  CodeIssue,
  IssueCategory,
  IssueConfidence,
  ProjectFile,
  Severity,
} from '../src/types/project.ts';
import type { ProjectSession } from './sessionStore.ts';
import { redactInlineSecretsForAI } from './security.ts';

function getGeminiClient(): GoogleGenAI | null {
  const key = process.env.GEMINI_API_KEY;
  if (!key || key === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function withRetry<T>(
  fn: (modelName: string) => Promise<T>,
  primaryModel: string,
  maxRetries = 2
): Promise<T> {
  let lastErr: unknown;
  const fallbackModel = primaryModel === 'gemini-4-hydrogen' ? 'gemini-3.1-flash-lite' : primaryModel;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const modelToUse = attempt === maxRetries ? fallbackModel : primaryModel;
    try {
      return await fn(modelToUse);
    } catch (err: any) {
      lastErr = err;
      const msg = String(err?.message ?? '');
      const status = err?.status ?? err?.code;
      const isTransient = status === 429 || status === 503 || /429|503|RESOURCE_EXHAUSTED|UNAVAILABLE/i.test(msg);
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 700 * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}

function formatNumberedContent(content: string, maxLines = 450): string {
  const lines = content.split(/\r?\n/);
  const sliced = lines.slice(0, maxLines);
  const numbered = sliced.map((l, idx) => `${idx + 1}: ${redactInlineSecretsForAI(l)}`).join('\n');
  if (lines.length > maxLines) {
    return `${numbered}\n... [truncated ${lines.length - maxLines} remaining lines]`;
  }
  return numbered;
}

function prioritizeProjectFiles(session: ProjectSession, maxTotalChars = 85000): ProjectFile[] {
  const files = Array.from(session.workingFiles.values());
  const scoreFile = (f: ProjectFile): number => {
    let score = 0;
    const p = f.path.toLowerCase();
    if (p === 'package.json' || p === 'tsconfig.json' || p === 'pubspec.yaml' || p === 'requirements.txt') score += 100;
    if (/(auth|login|oauth|supabase|firebase|db|database|prisma|drizzle|api|route|server|app|main|index|config|middleware|hook)/.test(p)) {
      score += 50;
    }
    if (/\.(ts|tsx|js|jsx|py|dart|php|java|cs|sql)$/.test(p)) score += 25;
    if (p.includes('test') || p.includes('spec') || p.endsWith('.md')) score -= 20;
    return score;
  };

  const sorted = files.sort((a, b) => scoreFile(b) - scoreFile(a));
  const selected: ProjectFile[] = [];
  let charBudget = 0;

  for (const f of sorted) {
    const formattedLen = Math.min(f.content.length, 18000) + 200;
    if (charBudget + formattedLen > maxTotalChars && selected.length >= 4) continue;
    selected.push(f);
    charBudget += formattedLen;
  }

  return selected;
}

const VALID_CATEGORIES = new Set<IssueCategory>([
  'syntax',
  'runtime',
  'typescript_js',
  'imports_exports',
  'api_connection',
  'database',
  'auth',
  'oauth',
  'supabase_firebase',
  'navigation',
  'react_hooks',
  'performance',
  'security',
  'config_env',
  'build',
  'dependencies',
  'logic',
]);

const VALID_SEVERITIES = new Set<Severity>(['critical', 'high', 'medium', 'low', 'info']);

function verifyLineAndSnippet(
  file: ProjectFile,
  reportedLine: number,
  reportedSnippet: string
): { verifiedLine: number; verifiedSnippet: string } | null {
  const lines = file.content.split(/\r?\n/);
  if (lines.length === 0) return null;

  const cleanSnippet = (reportedSnippet ?? '').trim();
  const clampedLine = Math.max(1, Math.min(lines.length, Math.round(reportedLine || 1)));
  const exactLineText = (lines[clampedLine - 1] ?? '').trim();

  if (
    cleanSnippet &&
    (exactLineText === cleanSnippet ||
      exactLineText.includes(cleanSnippet) ||
      cleanSnippet.includes(exactLineText)) &&
    exactLineText.length > 0
  ) {
    return { verifiedLine: clampedLine, verifiedSnippet: lines[clampedLine - 1].trimEnd() };
  }

  if (cleanSnippet && cleanSnippet.length >= 4) {
    const firstSnippetLine = cleanSnippet.split(/\r?\n/)[0].trim();
    if (firstSnippetLine.length >= 4) {
      for (let offset = 1; offset <= 12; offset++) {
        for (const candidate of [clampedLine - offset, clampedLine + offset]) {
          if (candidate >= 1 && candidate <= lines.length) {
            const candidateText = lines[candidate - 1].trim();
            if (candidateText.includes(firstSnippetLine) || firstSnippetLine.includes(candidateText)) {
              if (candidateText.length > 0) {
                return { verifiedLine: candidate, verifiedSnippet: lines[candidate - 1].trimEnd() };
              }
            }
          }
        }
      }
      for (let idx = 0; idx < lines.length; idx++) {
        const lineText = lines[idx].trim();
        if (lineText.length >= 4 && (lineText === firstSnippetLine || lineText.includes(firstSnippetLine))) {
          return { verifiedLine: idx + 1, verifiedSnippet: lines[idx].trimEnd() };
        }
      }
    }
  }

  return null;
}

export async function runAiDeepAnalysis(
  session: ProjectSession,
  existingStaticIssues: CodeIssue[]
): Promise<{ issues: CodeIssue[]; aiAvailable: boolean; aiWarning?: string }> {
  const ai = getGeminiClient();
  if (!ai) {
    return {
      issues: [],
      aiAvailable: false,
      aiWarning:
        'GEMINI_API_KEY is not configured in server environment. Static compiler and security analyzers completed; configure GEMINI_API_KEY in Secrets to enable AI deep reasoning.',
    };
  }

  const prioritizedFiles = prioritizeProjectFiles(
    session,
    session.settings.depth === 'deep' ? 95000 : 45000
  );

  const fileListSummary = Array.from(session.workingFiles.values())
    .map((f) => `- ${f.path} (${f.language}, ${f.lines} lines)`)
    .join('\n');

  const depSummary = session.dependencies
    .slice(0, 80)
    .map((d) => `${d.from} -> ${d.to} (${d.resolved ? 'resolved' : 'UNRESOLVED'})`)
    .join('\n');

  const staticSummary = existingStaticIssues
    .slice(0, 40)
    .map((i) => `- [${i.severity}] ${i.filePath}:${i.line} (${i.category}) ${i.title}`)
    .join('\n');

  const filesBundle = prioritizedFiles
    .map((f) => `=== FILE: ${f.path} ===\n${formatNumberedContent(f.content)}`)
    .join('\n\n');

  const systemInstruction = `You are AI Code Doctor, an expert senior software engineer, security auditor, and QA verifier.
Analyze the entire uploaded codebase holistically—focusing on cross-file relationships, runtime bugs, API & database connection errors, authentication & Google OAuth mistakes, Supabase/Firebase misconfigurations, navigation/routing bugs, React Hook dependency/lifecycle bugs, memory/performance leaks, security vulnerabilities, build/config mistakes, dependency version conflicts, and logical errors affecting app functionality.

CRITICAL ACCURACY RULES:
1. Only report REAL issues directly observable in the provided source files. NEVER invent or guess issues, file paths, or line numbers.
2. Every issue MUST include the exact "filePath" from the provided files, the exact 1-indexed "line" number from the numbered lines, and the exact "codeSnippet" copied verbatim from that line.
3. If a problem depends on runtime config or external state you cannot verify from code alone, set "confidence" to "potential". Only set "confidence" to "confirmed" when directly proven by the code.
4. Do NOT duplicate issues already listed in "Already Detected Static Issues" unless adding important cross-file context.
5. Provide clear, actionable explanations in both English and Arabic (title/titleAr, cause/causeAr, impact/impactAr, suggestedFix/suggestedFixAr).
6. Return up to 18 high-value, genuine issues.`;

  const prompt = `Project Name: ${session.name}
Detected Frameworks: ${session.frameworks.join(', ') || 'General'}
Detected Languages: ${session.languages.map((l) => `${l.name} (${l.files})`).join(', ')}

All Project Files:
${fileListSummary}

Inter-file Dependency Graph:
${depSummary || 'None'}

Already Detected Static Issues:
${staticSummary || 'None'}

Numbered Source Files:
${filesBundle}`;

  const primaryModel = session.settings.model || 'gemini-4-hydrogen';
  try {
    const response = await withRetry(
      (modelName) =>
        ai.models.generateContent({
          model: modelName,
          contents: prompt,
          config: {
            systemInstruction,
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.LOW,
            },
            responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              issues: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    titleAr: { type: Type.STRING },
                    category: { type: Type.STRING },
                    severity: { type: Type.STRING },
                    confidence: { type: Type.STRING },
                    filePath: { type: Type.STRING },
                    line: { type: Type.INTEGER },
                    symbolName: { type: Type.STRING },
                    codeSnippet: { type: Type.STRING },
                    cause: { type: Type.STRING },
                    causeAr: { type: Type.STRING },
                    impact: { type: Type.STRING },
                    impactAr: { type: Type.STRING },
                    suggestedFix: { type: Type.STRING },
                    suggestedFixAr: { type: Type.STRING },
                    relatedFiles: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                  },
                  required: [
                    'title',
                    'titleAr',
                    'category',
                    'severity',
                    'confidence',
                    'filePath',
                    'line',
                    'codeSnippet',
                    'cause',
                    'causeAr',
                    'impact',
                    'impactAr',
                    'suggestedFix',
                    'suggestedFixAr',
                  ],
                },
              },
            },
            required: ['issues'],
          },
        },
      }),
      primaryModel
    );

    const rawText = (response.text ?? '{"issues":[]}').trim();
    const parsed = JSON.parse(rawText) as { issues?: any[] };
    const rawIssues = Array.isArray(parsed.issues) ? parsed.issues : [];

    const verifiedIssues: CodeIssue[] = [];
    const existingKeys = new Set(existingStaticIssues.map((i) => `${i.filePath}:${i.line}`));

    for (const item of rawIssues) {
      const targetFile = session.workingFiles.get(item.filePath);
      if (!targetFile) continue;

      const verified = verifyLineAndSnippet(targetFile, Number(item.line), String(item.codeSnippet ?? ''));
      if (!verified) continue;

      if (existingKeys.has(`${targetFile.path}:${verified.verifiedLine}`)) continue;
      existingKeys.add(`${targetFile.path}:${verified.verifiedLine}`);

      const category: IssueCategory = VALID_CATEGORIES.has(item.category) ? item.category : 'logic';
      const severity: Severity = VALID_SEVERITIES.has(item.severity) ? item.severity : 'medium';
      const confidence: IssueConfidence = item.confidence === 'confirmed' ? 'confirmed' : 'potential';

      const validRelated = Array.isArray(item.relatedFiles)
        ? item.relatedFiles.filter((rf: string) => typeof rf === 'string' && session.workingFiles.has(rf))
        : [];

      verifiedIssues.push({
        id: `ai_${crypto.randomBytes(6).toString('hex')}`,
        title: String(item.title),
        titleAr: String(item.titleAr || item.title),
        category,
        severity,
        confidence,
        source: 'ai',
        fileName: path.posix.basename(targetFile.path),
        filePath: targetFile.path,
        line: verified.verifiedLine,
        symbolName: item.symbolName ? String(item.symbolName) : undefined,
        codeSnippet: verified.verifiedSnippet,
        cause: String(item.cause),
        causeAr: String(item.causeAr || item.cause),
        impact: String(item.impact),
        impactAr: String(item.impactAr || item.impact),
        suggestedFix: String(item.suggestedFix),
        suggestedFixAr: String(item.suggestedFixAr || item.suggestedFix),
        relatedFiles: validRelated,
        status: 'open',
      });
    }

    return { issues: verifiedIssues, aiAvailable: true };
  } catch (err: any) {
    const msg = String(err?.message ?? 'Gemini API analysis failed');
    return {
      issues: [],
      aiAvailable: true,
      aiWarning: `AI deep analysis encountered an error: ${msg}`,
    };
  }
}

export async function generateAiFix(
  session: ProjectSession,
  issuesForFile: CodeIssue[],
  filePath: string
): Promise<{
  proposedContent: string;
  explanation: string;
  explanationAr: string;
  changedSummary: string[];
  changedSummaryAr: string[];
}> {
  const file = session.workingFiles.get(filePath);
  if (!file) {
    throw new Error(`File not found in workspace: ${filePath}`);
  }

  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const relatedPaths = new Set<string>();
  for (const iss of issuesForFile) {
    for (const rf of iss.relatedFiles) {
      if (rf !== filePath && session.workingFiles.has(rf)) relatedPaths.add(rf);
    }
  }

  const relatedContext = Array.from(relatedPaths)
    .slice(0, 4)
    .map((p) => {
      const rf = session.workingFiles.get(p)!;
      return `=== RELATED FILE: ${rf.path} ===\n${formatNumberedContent(rf.content, 200)}`;
    })
    .join('\n\n');

  const issuesDesc = issuesForFile
    .map(
      (iss, idx) =>
        `${idx + 1}. [${iss.severity.toUpperCase()}] Line ${iss.line}: ${iss.title}\n   Snippet: ${iss.codeSnippet}\n   Cause: ${iss.cause}\n   Suggested fix: ${iss.suggestedFix}`
    )
    .join('\n\n');

  const systemInstruction = `You are AI Code Doctor's Automated Repair Engine.
Your task is to fix ONLY the reported issues in the target file while preserving all existing functionality, formatting, imports, and unrelated code intact.
Do NOT truncate the file or omit unchanged functions with comments like "// ... rest of code".
Return the COMPLETE corrected content of "${filePath}" in "proposedContent".`;

  const prompt = `Target File: ${filePath}
Issues to Fix:
${issuesDesc}

${relatedContext ? `Related Connected Files for Context:\n${relatedContext}\n\n` : ''}
Original Complete File Content (with line numbers for reference only—do NOT include line numbers in proposedContent):
${formatNumberedContent(file.content, 1200)}`;

  const primaryModel = session.settings.model || 'gemini-4-hydrogen';
  const response = await withRetry(
    (modelName) =>
      ai.models.generateContent({
        model: modelName,
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              proposedContent: { type: Type.STRING },
              explanation: { type: Type.STRING },
              explanationAr: { type: Type.STRING },
              changedSummary: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              changedSummaryAr: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
            required: ['proposedContent', 'explanation', 'explanationAr', 'changedSummary', 'changedSummaryAr'],
          },
        },
      }),
    primaryModel
  );

  const parsed = JSON.parse((response.text ?? '{}').trim());
  if (!parsed.proposedContent || typeof parsed.proposedContent !== 'string') {
    throw new Error('AI did not return valid replacement file content.');
  }

  return {
    proposedContent: parsed.proposedContent,
    explanation: String(parsed.explanation || 'Applied targeted fix for the reported issue.'),
    explanationAr: String(parsed.explanationAr || parsed.explanation || 'تم إنشاء تعديل مستهدف لإصلاح المشكلة المحددة.'),
    changedSummary: Array.isArray(parsed.changedSummary) ? parsed.changedSummary.map(String) : [],
    changedSummaryAr: Array.isArray(parsed.changedSummaryAr) ? parsed.changedSummaryAr.map(String) : [],
  };
}

export async function chatWithAiAssistant(
  session: ProjectSession,
  userMessage: string,
  history: ChatMessage[],
  activeFilePath: string | undefined,
  lang: 'ar' | 'en'
): Promise<{ reply: string; referencedFiles: string[] }> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  const allPaths = Array.from(session.workingFiles.keys());
  const mentionedPaths = allPaths.filter(
    (p) => userMessage.toLowerCase().includes(p.toLowerCase()) || userMessage.toLowerCase().includes(path.posix.basename(p).toLowerCase())
  );

  const contextFilesSet = new Set<string>();
  if (activeFilePath && session.workingFiles.has(activeFilePath)) {
    contextFilesSet.add(activeFilePath);
  }
  for (const p of mentionedPaths.slice(0, 4)) contextFilesSet.add(p);
  for (const iss of session.issues.filter((i) => i.status === 'open').slice(0, 6)) {
    contextFilesSet.add(iss.filePath);
  }
  if (session.workingFiles.has('package.json')) contextFilesSet.add('package.json');

  const filesText = Array.from(contextFilesSet)
    .slice(0, 8)
    .map((p) => {
      const f = session.workingFiles.get(p)!;
      return `=== ${f.path} ===\n${formatNumberedContent(f.content, 250)}`;
    })
    .join('\n\n');

  const issuesSummary = session.issues
    .slice(0, 35)
    .map(
      (i) =>
        `- [${i.status.toUpperCase()} | ${i.severity.toUpperCase()} | ${i.confidence}] ${i.filePath}:${i.line} — ${i.title} | Cause: ${i.cause}`
    )
    .join('\n');

  const systemInstruction = `You are AI Code Doctor's Senior Engineering Assistant.
Answer the developer's question strictly using the actual project files, dependency graph, and verified scan results provided below.
Always cite exact file paths and line numbers when explaining bugs or architecture.
If something cannot be proven from the uploaded files (e.g., runtime .env values excluded for security), state that explicitly.
Respond in ${lang === 'ar' ? 'Arabic (العربية) with accurate technical terms' : 'English'}.`;

  const recentHistory = history
    .slice(-6)
    .map((m) => `${m.role === 'user' ? 'Developer' : 'AI Code Doctor'}: ${m.content}`)
    .join('\n');

  const prompt = `Project: ${session.name}
Frameworks: ${session.frameworks.join(', ') || 'Unknown'}
Secret Warnings: ${session.secretWarnings.map((w) => w.filePath).join(', ') || 'None'}
Project File List (${allPaths.length} files):
${allPaths.slice(0, 120).join('\n')}

Detected Issues:
${issuesSummary || 'No issues detected.'}

Relevant File Contents:
${filesText}

Recent Conversation:
${recentHistory || 'None'}

Developer Question: ${userMessage}`;

  const primaryModel = session.settings.model || 'gemini-4-hydrogen';
  const response = await withRetry(
    (modelName) =>
      ai.models.generateContent({
        model: modelName,
        contents: prompt,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      }),
    primaryModel
  );

  const reply = response.text ?? '';
  const referencedFiles = allPaths.filter((p) => reply.includes(p));

  return { reply, referencedFiles };
}
