import React, { useState, useEffect } from 'react';
import { MoneyForwardRecord } from '../types';
import { useModal } from '../hooks/useModal';
import { X, Scissors, Check } from 'lucide-react';

interface SplitRecordModalProps {
  isOpen: boolean;
  onClose: () => void;
  record: MoneyForwardRecord | null;
  customFlags: string[];
  onSplitRecord: (
    originalId: string,
    parts: [MoneyForwardRecord, MoneyForwardRecord]
  ) => void;
}

const PRESETS = [
  { label: '50%（折半）', ratio: 0.5, desc: '2人で折半' },
  { label: '1/3（3人割）', ratio: 1 / 3, desc: '3人で均等割' },
  { label: '1/4（4人割）', ratio: 0.25, desc: '4人で均等割' },
  { label: '2/3', ratio: 2 / 3, desc: '2/3を清算' },
];

export const SplitRecordModal: React.FC<SplitRecordModalProps> = ({
  isOpen,
  onClose,
  record,
  customFlags,
  onSplitRecord,
}) => {
  const { overlayProps, dialogProps } = useModal(isOpen, onClose, { closeOnBackdrop: false });

  const totalAbs = record ? Math.abs(record.amount) : 0;
  const isExpense = record ? record.amount < 0 : true;

  const [firstAmountStr, setFirstAmountStr] = useState('');
  const [firstFlag, setFirstFlag] = useState('清算対象');
  const [secondFlag, setSecondFlag] = useState('除外');
  const [firstMemo, setFirstMemo] = useState('');
  const [secondMemo, setSecondMemo] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen && record) {
      const abs = Math.abs(record.amount);
      const half = Math.floor(abs / 2);
      setFirstAmountStr(String(half));
      setFirstFlag(
        !record.transfer && customFlags.includes('清算対象') ? '清算対象' : '未設定'
      );
      setSecondFlag(customFlags.includes('除外') ? '除外' : '未設定');
      const baseMemo = record.customMemo ? `${record.customMemo} / ` : '';
      setFirstMemo(`${baseMemo}元金額 ¥${abs.toLocaleString()} から分割（清算分）`);
      setSecondMemo(`${baseMemo}元金額 ¥${abs.toLocaleString()} から分割（自分負担分）`);
      setError(null);
    }
  }, [isOpen, record, customFlags]);

  if (!isOpen || !record) return null;

  const firstAbs = Math.max(0, Math.min(totalAbs, parseInt(firstAmountStr || '0', 10) || 0));
  const secondAbs = Math.max(0, totalAbs - firstAbs);
  const firstPercent = totalAbs > 0 ? Math.round((firstAbs / totalAbs) * 100) : 0;
  const secondPercent = 100 - firstPercent;

  const applyPreset = (ratio: number, label: string) => {
    const calc = Math.round(totalAbs * ratio);
    const clamped = Math.max(1, Math.min(totalAbs - 1, calc));
    setFirstAmountStr(String(clamped));
    const baseMemo = record.customMemo ? `${record.customMemo} / ` : '';
    setFirstMemo(`${baseMemo}元金額 ¥${totalAbs.toLocaleString()} の${label}（清算分）`);
    setSecondMemo(`${baseMemo}元金額 ¥${totalAbs.toLocaleString()} の残り（自分負担分）`);
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (totalAbs < 2) {
      setError('2円以上の明細のみ分割できます');
      return;
    }

    const parsedFirst = parseInt(firstAmountStr, 10);
    if (isNaN(parsedFirst) || parsedFirst <= 0 || parsedFirst >= totalAbs) {
      setError(`1円 〜 ${(totalAbs - 1).toLocaleString()}円 の範囲で指定してください`);
      return;
    }

    const parsedSecond = totalAbs - parsedFirst;
    const sign = isExpense ? -1 : 1;
    const ts = Date.now().toString(36);
    const rand = Math.random().toString(36).slice(2, 6);

    const resolveSplitFlag = (flag: string) => {
      if (record.transfer && (flag === '清算対象' || flag === '精算対象')) {
        return '未設定';
      }
      return flag || '未設定';
    };

    const withUniqueSuffix = (base: string, suffix: string) =>
      `${base.slice(0, Math.max(1, 128 - suffix.length))}${suffix}`;

    // 元の mfId は片方に残して次回CSV再取り込み時の重複復活を防止し、2件目は複数回分割でも衝突しない一意IDを付与
    const secondMfId = record.mfId
      ? withUniqueSuffix(record.mfId, `-s${ts}${rand}`)
      : '';

    const partA: MoneyForwardRecord = {
      ...record,
      id: withUniqueSuffix(record.id, `-a${ts}`),
      amount: sign * parsedFirst,
      rawAmount: sign * parsedFirst,
      customFlag: resolveSplitFlag(firstFlag),
      customMemo: firstMemo.trim().slice(0, 2000),
      selected: false,
    };

    const partB: MoneyForwardRecord = {
      ...record,
      id: withUniqueSuffix(record.id, `-b${ts}${rand}`),
      mfId: secondMfId,
      amount: sign * parsedSecond,
      rawAmount: sign * parsedSecond,
      customFlag: resolveSplitFlag(secondFlag),
      customMemo: secondMemo.trim().slice(0, 2000),
      selected: false,
    };

    onSplitRecord(record.id, [partA, partB]);
    onClose();
  };

  return (
    <div
      {...overlayProps}
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-4 animate-fadeIn"
    >
      <div
        {...dialogProps}
        className="bg-white rounded-2xl shadow-xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh] outline-none"
      >
        {/* ヘッダー */}
        <div className="p-4 sm:p-5 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center">
              <Scissors className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-800">明細を折半・分割</h2>
              <p className="text-xs text-slate-500">
                1件の明細を「清算分」と「自分負担分」の2件に分けます
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-4 sm:p-5 overflow-y-auto space-y-4 text-xs">
          {/* 元明細サマリー */}
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-mono text-slate-400">{record.date}</div>
              <div className="font-bold text-slate-800 truncate">{record.content}</div>
              <div className="text-[11px] text-slate-500">
                {record.majorCategory}
                {record.institution ? ` / ${record.institution}` : ''}
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[10px] text-slate-400">元金額</div>
              <div className="font-mono text-base font-bold text-slate-900">
                {isExpense ? `-¥${totalAbs.toLocaleString()}` : `+¥${totalAbs.toLocaleString()}`}
              </div>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium">
              {error}
            </div>
          )}

          {/* 割合プリセット */}
          <div className="space-y-1.5">
            <label className="block font-bold text-slate-700">よく使う割合（プリセット）</label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
              {PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => applyPreset(p.ratio, p.label)}
                  className="px-2.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-indigo-50 hover:border-indigo-300 hover:text-indigo-700 font-semibold text-slate-700 transition-colors cursor-pointer text-center"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* 分割先 A（清算分など） */}
          <div className="p-3.5 rounded-xl border border-indigo-200 bg-indigo-50/40 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-indigo-900">分割 1（清算・立替分など）</span>
              <span className="text-[11px] font-mono font-bold text-indigo-700">
                約 {firstPercent}%
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">金額（円）</label>
                <div className="relative">
                  <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 font-bold">
                    ¥
                  </span>
                  <input
                    type="number"
                    data-autofocus
                    min={1}
                    max={Math.max(1, totalAbs - 1)}
                    step={1}
                    value={firstAmountStr}
                    onChange={(e) => setFirstAmountStr(e.target.value)}
                    className="w-full pl-7 pr-3 py-1.5 text-sm font-bold bg-white border border-indigo-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">フラグ</label>
                <select
                  value={firstFlag}
                  onChange={(e) => setFirstFlag(e.target.value)}
                  className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 font-semibold text-indigo-700"
                >
                  {customFlags.map((flag) => (
                    <option
                      key={flag}
                      value={flag}
                      disabled={record.transfer && (flag === '清算対象' || flag === '精算対象')}
                    >
                      {flag}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-600 mb-1">独自メモ</label>
              <input
                type="text"
                value={firstMemo}
                onChange={(e) => setFirstMemo(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          </div>

          {/* 分割先 B（残り・自分負担分） */}
          <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-700">分割 2（残り・自分負担分）</span>
              <span className="text-[11px] font-mono font-bold text-slate-600">
                約 {secondPercent}%
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">残り金額（自動計算）</label>
                <div className="px-3 py-1.5 text-sm font-mono font-bold bg-slate-100 border border-slate-200 rounded-lg text-slate-700">
                  ¥{secondAbs.toLocaleString()}
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">フラグ</label>
                <select
                  value={secondFlag}
                  onChange={(e) => setSecondFlag(e.target.value)}
                  className="w-full px-2.5 py-2 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 font-semibold text-slate-700"
                >
                  {customFlags.map((flag) => (
                    <option
                      key={flag}
                      value={flag}
                      disabled={record.transfer && (flag === '清算対象' || flag === '精算対象')}
                    >
                      {flag}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-600 mb-1">独自メモ</label>
              <input
                type="text"
                value={secondMemo}
                onChange={(e) => setSecondMemo(e.target.value)}
                className="w-full px-2.5 py-1.5 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20"
              />
            </div>
          </div>

          {/* フッター */}
          <div className="pt-3 border-t border-slate-200 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg transition-colors cursor-pointer"
            >
              キャンセル
            </button>
            <button
              type="submit"
              disabled={firstAbs <= 0 || secondAbs <= 0}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-lg transition-colors shadow-xs cursor-pointer"
            >
              <Check className="w-4 h-4" />
              <span>2件に分割する</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
