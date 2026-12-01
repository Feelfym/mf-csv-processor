import React from 'react';
import { MoneyForwardRecord } from '../types';
import { TrendingDown, TrendingUp, Tag, Layers, CheckCheck } from 'lucide-react';

interface SummaryCardsProps {
  records: MoneyForwardRecord[];
  previousRecords?: MoneyForwardRecord[];
  previousPeriodLabel?: string | null;
  customFlags: string[];
  onMarkAsSettled?: (count: number, sum: number) => void;
}

const formatDeltaBadge = (
  current: number,
  previous: number,
  invertGoodColor = false
): { text: string; className: string } => {
  const diff = current - previous;
  const sign = diff > 0 ? '+' : diff < 0 ? '-' : '±';
  const absDiff = Math.abs(diff);
  const pct =
    previous !== 0 ? ` (${diff >= 0 ? '+' : ''}${((diff / Math.abs(previous)) * 100).toFixed(1)}%)` : '';
  const text = `${sign}¥${absDiff.toLocaleString()}${pct}`;

  if (diff === 0) {
    return { text: '±¥0 (0.0%)', className: 'text-slate-500 bg-slate-100' };
  }
  const isPositiveGood = invertGoodColor ? diff < 0 : diff > 0;
  return {
    text,
    className: isPositiveGood
      ? 'text-emerald-700 bg-emerald-50'
      : 'text-rose-700 bg-rose-50',
  };
};

export const SummaryCards: React.FC<SummaryCardsProps> = React.memo(({
  records,
  previousRecords,
  previousPeriodLabel,
  customFlags,
  onMarkAsSettled,
}) => {
  // 振替ではない支出（MFの計算対象カラムに関わらず全レコード対象）
  const validExpenses = records.filter((r) => !r.transfer && r.amount < 0);
  const totalExpense = validExpenses.reduce((sum, r) => sum + Math.abs(r.amount), 0);

  // 収入
  const validIncomes = records.filter((r) => !r.transfer && r.amount > 0);
  const totalIncome = validIncomes.reduce((sum, r) => sum + r.amount, 0);

  // 前月比較用サマリー（前月データがある場合のみ算出）
  const hasPrev = Boolean(previousRecords && previousRecords.length > 0);
  const prevExpense = hasPrev
    ? previousRecords!
        .filter((r) => !r.transfer && r.amount < 0)
        .reduce((sum, r) => sum + Math.abs(r.amount), 0)
    : 0;
  const prevIncome = hasPrev
    ? previousRecords!
        .filter((r) => !r.transfer && r.amount > 0)
        .reduce((sum, r) => sum + r.amount, 0)
    : 0;
  const expenseDelta = hasPrev ? formatDeltaBadge(totalExpense, prevExpense, true) : null;
  const incomeDelta = hasPrev ? formatDeltaBadge(totalIncome, prevIncome, false) : null;
  const balanceDelta = hasPrev
    ? formatDeltaBadge(totalIncome - totalExpense, prevIncome - prevExpense, false)
    : null;
  const prevPrefix = previousPeriodLabel ? `${previousPeriodLabel}比` : '前月比';

  // フラグ別集計（未設定以外、清算対象からは振替を除外）
  // 支出（マイナス）と割引・返金（プラス）を相殺した「実質金額（純額）」を算出
  const flagSummaries = customFlags
    .filter((f) => f !== '未設定')
    .map((flag) => {
      const isSettlementFlag = flag === '清算対象' || flag === '精算対象';
      const matching = records.filter(
        (r) => r.customFlag === flag && (!isSettlementFlag || !r.transfer)
      );
      // 支出合計（絶対値）
      const expenseSum = matching
        .filter((r) => r.amount < 0)
        .reduce((acc, r) => acc + Math.abs(r.amount), 0);
      // 割引・返金合計（プラス金額）
      const discountSum = matching
        .filter((r) => r.amount > 0)
        .reduce((acc, r) => acc + r.amount, 0);

      // 実質純額（支出 - 割引）
      const netSum = expenseSum - discountSum;
      const count = matching.length;
      return { flag, sum: netSum, expenseSum, discountSum, count };
    })
    .filter((item) => item.count > 0);

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* メイン統計カード（スマホでは2×2、PCでは4列） */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
        {/* 総支出 */}
        <div className="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 flex items-center gap-1">
            <TrendingDown className="w-3.5 h-3.5 text-rose-500 shrink-0" />
            <span className="truncate">総支出（振替除）</span>
          </p>
          <p className="text-lg sm:text-2xl font-bold text-slate-900 mt-1 sm:mt-1.5 tracking-tight truncate">
            ¥{totalExpense.toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">{validExpenses.length} 件の支出</p>
          {expenseDelta && (
            <div className="mt-1.5 flex items-center gap-1 flex-wrap">
              <span className="text-[10px] text-slate-400">{prevPrefix}</span>
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded font-mono ${expenseDelta.className}`}
              >
                {expenseDelta.text}
              </span>
            </div>
          )}
        </div>

        {/* 総収入 */}
        <div className="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 flex items-center gap-1">
            <TrendingUp className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span className="truncate">総収入（振替除）</span>
          </p>
          <p className="text-lg sm:text-2xl font-bold text-slate-900 mt-1 sm:mt-1.5 tracking-tight truncate">
            ¥{totalIncome.toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">{validIncomes.length} 件の収入</p>
          {incomeDelta && (
            <div className="mt-1.5 flex items-center gap-1 flex-wrap">
              <span className="text-[10px] text-slate-400">{prevPrefix}</span>
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded font-mono ${incomeDelta.className}`}
              >
                {incomeDelta.text}
              </span>
            </div>
          )}
        </div>

        {/* 収支差額 */}
        <div className="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 flex items-center gap-1">
            <Layers className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
            <span>収支差額</span>
          </p>
          <p
            className={`text-lg sm:text-2xl font-bold mt-1 sm:mt-1.5 tracking-tight truncate ${
              totalIncome - totalExpense >= 0 ? 'text-emerald-600' : 'text-rose-600'
            }`}
          >
            ¥{(totalIncome - totalExpense).toLocaleString()}
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">全 {records.length} 件</p>
          {balanceDelta && (
            <div className="mt-1.5 flex items-center gap-1 flex-wrap">
              <span className="text-[10px] text-slate-400">{prevPrefix}</span>
              <span
                className={`text-[10px] font-bold px-1.5 py-0.5 rounded font-mono ${balanceDelta.className}`}
              >
                {balanceDelta.text}
              </span>
            </div>
          )}
        </div>

        {/* フラグ付き明細の件数 */}
        <div className="bg-white p-3.5 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
          <p className="text-[11px] sm:text-xs font-medium text-slate-500 flex items-center gap-1">
            <Tag className="w-3.5 h-3.5 text-amber-500 shrink-0" />
            <span>フラグ設定済</span>
          </p>
          <p className="text-lg sm:text-2xl font-bold text-slate-900 mt-1 sm:mt-1.5 tracking-tight truncate">
            {records.filter((r) => r.customFlag && r.customFlag !== '未設定').length}{' '}
            <span className="text-xs sm:text-sm font-normal text-slate-500">/ {records.length}</span>
          </p>
          <p className="text-[11px] text-slate-400 mt-0.5">
            未設定: {records.filter((r) => !r.customFlag || r.customFlag === '未設定').length} 件
          </p>
        </div>
      </div>

      {/* フラグ別の小計タグ・バッジ（清算対象などの合計） */}
      {flagSummaries.length > 0 && (
        <div className="bg-white p-4 rounded-xl border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold text-slate-500 shrink-0 flex items-center gap-1">
              <Tag className="w-3 h-3" /> フラグ別小計:
            </span>
            <div className="flex flex-wrap gap-2">
              {flagSummaries.map((item) => {
                const isSettlementTarget = item.flag === '清算対象' || item.flag === '精算対象';
                const isSettled = item.flag === '清算済み' || item.flag === '精算済み';

                return (
                  <div
                    key={item.flag}
                    className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border text-xs ${
                      isSettlementTarget
                        ? 'bg-indigo-50/70 border-indigo-300 text-indigo-950 shadow-2xs font-medium'
                        : isSettled
                        ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                        : 'bg-slate-50 border-slate-200 text-slate-700'
                    }`}
                  >
                    <span className="font-semibold">{item.flag}</span>
                    <span
                      className={`font-bold ${
                        isSettlementTarget
                          ? 'text-indigo-600 text-sm'
                          : isSettled
                          ? 'text-emerald-700'
                          : 'text-slate-800'
                      }`}
                    >
                      ¥{item.sum.toLocaleString()}
                    </span>
                    {item.discountSum > 0 && (
                      <span className="text-[10px] text-emerald-600 font-medium">
                        (支出: ¥{item.expenseSum.toLocaleString()} / 割引・返金: -¥{item.discountSum.toLocaleString()})
                      </span>
                    )}
                    <span className="text-[10px] text-slate-400">({item.count}件)</span>

                    {/* 「清算対象」の横に「清算済みにする」一括変更ボタン */}
                    {isSettlementTarget && onMarkAsSettled && item.count > 0 && (
                      <button
                        type="button"
                        onClick={() => onMarkAsSettled(item.count, item.sum)}
                        className="ml-1 px-2 py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] rounded-md transition-all cursor-pointer shadow-2xs flex items-center gap-1"
                        title="表示中の清算対象レコードを一括で「清算済み」に変更します"
                      >
                        <CheckCheck className="w-3.5 h-3.5" />
                        <span>清算済みにする</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
