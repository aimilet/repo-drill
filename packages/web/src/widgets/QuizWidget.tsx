/**
 * 原生交互组件：源码理解互动自测卡。
 * 支持作答即时判题、显示原理解析、定位关联源码行以及答错后一键让 AI 补讲前置概念。
 */

import type { QuizData } from '@codelearn/shared';
import { CheckCircle2, FileCode2, HelpCircle, XCircle } from 'lucide-react';
import React, { useState } from 'react';
import { useWorkbenchStore } from '../stores/useWorkbenchStore';

interface Props {
  data: QuizData;
}

export const QuizWidget: React.FC<Props> = ({ data }) => {
  const openFile = useWorkbenchStore((s) => s.openFile);
  const sendPrompt = useWorkbenchStore((s) => s.sendPrompt);
  const [answers, setAnswers] = useState<Record<number, number>>({});

  const answeredCount = Object.keys(answers).length;
  const correctCount = data.questions.reduce(
    (acc, q, idx) => (answers[idx] === q.answerIndex ? acc + 1 : acc),
    0,
  );

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>共 {data.questions.length} 题，选择答案即时校验</span>
        <span>
          已答 {answeredCount}/{data.questions.length} · 正确 {correctCount}
        </span>
      </div>

      {data.questions.map((q, qIdx) => {
        const picked = answers[qIdx];
        const isAnswered = picked !== undefined;
        const isCorrect = picked === q.answerIndex;

        return (
          <div key={q.id ?? qIdx} className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5">
            <div className="text-sm font-medium text-slate-900">
              {qIdx + 1}. {q.prompt}
            </div>

            {q.codeSnippet && (
              <pre className="mt-2 overflow-x-auto rounded-md bg-slate-900 p-2.5 font-mono text-xs text-slate-100">
                <code>{q.codeSnippet}</code>
              </pre>
            )}

            <div className="mt-2.5 grid gap-1.5">
              {q.options.map((opt, oIdx) => {
                let cls = 'border-slate-200 bg-white text-slate-700 hover:bg-blue-50/60';
                if (isAnswered) {
                  if (oIdx === q.answerIndex) {
                    cls = 'border-emerald-400 bg-emerald-50 text-emerald-900 font-medium';
                  } else if (oIdx === picked) {
                    cls = 'border-rose-300 bg-rose-50 text-rose-900';
                  } else {
                    cls = 'border-slate-200 bg-white/70 text-slate-400';
                  }
                }
                return (
                  <button
                    key={oIdx}
                    type="button"
                    onClick={() => setAnswers((prev) => ({ ...prev, [qIdx]: oIdx }))}
                    className={`flex items-center justify-between rounded-md border px-3 py-2 text-left text-xs transition ${cls}`}
                  >
                    <span>
                      <span className="mr-2 font-mono font-semibold">
                        {String.fromCharCode(65 + oIdx)}.
                      </span>
                      {opt}
                    </span>
                    {isAnswered && oIdx === q.answerIndex && (
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                    )}
                    {isAnswered && oIdx === picked && oIdx !== q.answerIndex && (
                      <XCircle className="h-4 w-4 shrink-0 text-rose-500" />
                    )}
                  </button>
                );
              })}
            </div>

            {isAnswered && (
              <div
                className={`mt-2.5 rounded-md border p-2.5 text-xs ${
                  isCorrect
                    ? 'border-emerald-200 bg-emerald-50/80 text-emerald-900'
                    : 'border-amber-200 bg-amber-50/80 text-amber-900'
                }`}
              >
                <div className="font-semibold">{isCorrect ? '回答正确' : '回答有偏差'}</div>
                <p className="mt-1 leading-relaxed">{q.explanation}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {q.filePath && (
                    <button
                      type="button"
                      onClick={() => void openFile(q.filePath!, q.line)}
                      className="inline-flex items-center gap-1 rounded bg-white px-2 py-1 text-blue-700 ring-1 ring-blue-200 hover:bg-blue-50"
                    >
                      <FileCode2 className="h-3.5 w-3.5" />
                      对照源码
                    </button>
                  )}
                  {!isCorrect && (
                    <button
                      type="button"
                      onClick={() =>
                        void sendPrompt(
                          `我刚才在做这道题时理解错了：「${q.prompt}」。请结合项目里的真实源码，把背后的前置概念和执行细节再讲透一点。`,
                        )
                      }
                      className="inline-flex items-center gap-1 rounded bg-white px-2 py-1 text-amber-800 ring-1 ring-amber-300 hover:bg-amber-100"
                    >
                      <HelpCircle className="h-3.5 w-3.5" />
                      让 AI 补讲前置概念
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};
