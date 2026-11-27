import { Bot, FileCode, Loader2, Send, User } from 'lucide-react';
import React, { useState } from 'react';
import { UI_TEXT, type Lang } from '../i18n/translations';
import type { ChatMessage, ProjectSummary } from '../types/project';

interface AssistantViewProps {
  project: ProjectSummary | null;
  lang: Lang;
  messages: ChatMessage[];
  isSending: boolean;
  error: string | null;
  onSendMessage: (message: string) => void;
  onOpenFile: (path: string) => void;
  onNavigateUpload: () => void;
}

export function AssistantView({
  project,
  lang,
  messages,
  isSending,
  error,
  onSendMessage,
  onOpenFile,
  onNavigateUpload,
}: AssistantViewProps) {
  const t = UI_TEXT[lang];
  const [input, setInput] = useState('');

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

  const submitPrompt = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isSending) return;
    setInput('');
    onSendMessage(trimmed);
  };

  return (
    <div className="max-w-4xl mx-auto flex flex-col gap-4 h-[700px]">
      <div>
        <h2 className="text-lg font-semibold text-slate-100">{t.assistant.title}</h2>
        <p className="text-xs text-slate-400">{t.assistant.subtitle}</p>
      </div>

      {/* Quick Developer Questions */}
      <div className="flex flex-wrap gap-2">
        {t.assistant.quickPrompts.map((qp) => (
          <button
            key={qp}
            type="button"
            disabled={isSending}
            onClick={() => onSendMessage(qp)}
            className="px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs text-slate-300 transition-colors cursor-pointer disabled:opacity-50"
          >
            {qp}
          </button>
        ))}
      </div>

      {/* Chat Thread */}
      <div className="flex-1 rounded-xl border border-slate-800 bg-[#111827] p-4 overflow-y-auto space-y-4">
        {messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center space-y-2 text-slate-500">
            <Bot className="w-8 h-8 text-blue-400" />
            <p className="text-xs max-w-md">{t.assistant.subtitle}</p>
          </div>
        ) : (
          messages.map((m) => (
            <div key={m.id} className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              {m.role === 'assistant' && (
                <div className="w-7 h-7 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0 mt-0.5">
                  <Bot className="w-4 h-4" />
                </div>
              )}

              <div
                className={`max-w-[82%] rounded-xl px-4 py-3 text-sm leading-relaxed space-y-2 ${
                  m.role === 'user'
                    ? 'bg-blue-600 text-white'
                    : 'bg-slate-900 border border-slate-800 text-slate-200'
                }`}
              >
                <div className="whitespace-pre-wrap break-words text-xs sm:text-sm">{m.content}</div>
                {m.referencedFiles && m.referencedFiles.length > 0 && (
                  <div className="pt-2 border-t border-slate-800 flex flex-wrap gap-2">
                    {m.referencedFiles.map((rf) => (
                      <button
                        key={rf}
                        type="button"
                        onClick={() => onOpenFile(rf)}
                        className="inline-flex items-center gap-1 text-[11px] font-mono text-blue-400 hover:underline cursor-pointer"
                      >
                        <FileCode className="w-3 h-3" />
                        <span>{rf}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {m.role === 'user' && (
                <div className="w-7 h-7 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-300 shrink-0 mt-0.5">
                  <User className="w-4 h-4" />
                </div>
              )}
            </div>
          ))
        )}

        {isSending && (
          <div className="flex items-center gap-2 text-xs text-slate-400">
            <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
            <span>{lang === 'ar' ? 'جاري تحليل ملفات المشروع...' : 'Analyzing project context...'}</span>
          </div>
        )}
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-950/40 border border-red-800 text-xs text-red-200">{error}</div>
      )}

      {/* Input Bar */}
      <form onSubmit={submitPrompt} className="flex items-center gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={t.assistant.placeholder}
          className="flex-1 bg-[#111827] border border-slate-700 rounded-xl px-4 py-3 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
        />
        <button
          type="submit"
          disabled={isSending || !input.trim()}
          className="inline-flex items-center gap-2 px-4 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-sm font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
        >
          <Send className="w-4 h-4" />
          <span>{t.actions.send}</span>
        </button>
      </form>
    </div>
  );
}
