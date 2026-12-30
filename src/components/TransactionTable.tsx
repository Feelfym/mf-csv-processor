import React, { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { MoneyForwardRecord, FilterOptions } from '../types';
import {
  Search,
  Filter,
  CheckSquare,
  Square,
  ChevronLeft,
  ChevronRight,
  ArrowUpDown,
  Tag,
  EyeOff,
  Check,
  Keyboard,
  PlusCircle,
  SlidersHorizontal,
  X,
  Ban,
  Pencil,
  Scissors,
  Sparkles,
} from 'lucide-react';
import { isAnyModalOpen } from '../hooks/useModal';
import { applyFiltersToRecords, DEFAULT_FILTERS } from '../utils/filterUtils';
import { normalizeDateString } from '../utils/dateUtils';

/** 画面幅がモバイル (768px 未満) かどうかを監視（PC/スマホの片側のみマウントしてDOM負荷を半減） */
const useIsMobile = () => {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 767px)').matches : false
  );

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isMobile;
};

const triggerHaptic = () => {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(10);
    }
  } catch {
    // 非対応環境は無視
  }
};

interface MobileRecordCardProps {
  record: MoneyForwardRecord;
  isSelected: boolean;
  customFlags: string[];
  onToggleSelect: (id: string) => void;
  onUpdateRecord: (id: string, updates: Partial<MoneyForwardRecord>) => void;
  onEditRecord?: (record: MoneyForwardRecord) => void;
  onSplitRecord?: (record: MoneyForwardRecord) => void;
  onCreateRuleFromRecord?: (record: MoneyForwardRecord) => void;
}

/**
 * モバイル用明細カード（React.memo で変更された1枚だけ再描画し、タップ応答を最速化）
 */
const MobileRecordCard = React.memo<MobileRecordCardProps>(
  ({
    record,
    isSelected,
    customFlags,
    onToggleSelect,
    onUpdateRecord,
    onEditRecord,
    onSplitRecord,
    onCreateRuleFromRecord,
  }) => {
    const [popState, setPopState] = useState<{
      btn: 'settlement' | 'exclude';
      seq: number;
    } | null>(null);

    const triggerPop = (btn: 'settlement' | 'exclude') => {
      triggerHaptic();
      setPopState((prev) => ({ btn, seq: (prev?.seq ?? 0) + 1 }));
    };

    const isExpense = record.amount < 0;
    const isTransfer = record.transfer;
    const isExcluded = record.customFlag === '除外';
    const isSettlement =
      record.customFlag === '清算対象' || record.customFlag === '精算対象';
    const isSettled =
      record.customFlag === '清算済み' || record.customFlag === '精算済み';
    const isOtherFlag =
      !isExcluded &&
      Boolean(record.customFlag) &&
      record.customFlag !== '未設定' &&
      !isSettlement &&
      !isSettled;

    const leftBorderClass = isExcluded
      ? 'border-l-4 border-l-slate-400'
      : isSettlement
      ? 'border-l-4 border-l-indigo-500'
      : isSettled
      ? 'border-l-4 border-l-emerald-500'
      : 'border-l-4 border-l-transparent';

    return (
      <div
        className={`p-3.5 space-y-2.5 transition-colors duration-150 ${leftBorderClass} ${
          isSelected
            ? 'bg-indigo-50/50'
            : isExcluded
            ? 'bg-slate-50/90 opacity-75'
            : 'bg-white'
        }`}
      >
        {/* 1段目: チェックボックス・日付・金融機関 ／ 金額 */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => onToggleSelect(record.id)}
              className="p-1 -m-1 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0 touch-manipulation"
              aria-label="行を選択"
            >
              {isSelected ? (
                <CheckSquare className="w-5 h-5 text-indigo-600" />
              ) : (
                <Square className="w-5 h-5" />
              )}
            </button>
            <span className="font-mono text-[11px] text-slate-500 shrink-0">
              {record.date}
            </span>
            {isTransfer && (
              <span className="text-[10px] px-1.5 py-0.2 bg-slate-200 text-slate-600 rounded shrink-0">
                振替
              </span>
            )}
            {record.institution && (
              <span className="text-[11px] text-slate-400 truncate">
                {record.institution}
              </span>
            )}
          </div>
          <span
            className={`font-mono text-sm font-bold whitespace-nowrap shrink-0 transition-colors ${
              isExcluded
                ? 'text-slate-400 line-through'
                : isExpense
                ? 'text-slate-900'
                : 'text-emerald-600'
            }`}
          >
            {record.amount > 0
              ? `+¥${record.amount.toLocaleString()}`
              : `¥${record.amount.toLocaleString()}`}
          </span>
        </div>

        {/* 2段目: 内容 & カテゴリ */}
        <div className="space-y-1">
          <p
            className={`text-sm font-semibold leading-snug break-words transition-colors ${
              isExcluded ? 'text-slate-400 line-through' : 'text-slate-800'
            }`}
          >
            {record.content}
          </p>
          <div className="flex flex-wrap items-center gap-1">
            <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-[11px] text-slate-700">
              {record.majorCategory}
            </span>
            {record.mediumCategory && record.mediumCategory !== '未分類' && (
              <span className="text-[11px] text-slate-400">/ {record.mediumCategory}</span>
            )}
          </div>
        </div>

        {/* 3段目: ワンタップ仕分けボタン（「対象」と「対象外」の2択＋その他） */}
        <div className="flex items-center gap-2 pt-0.5">
          {/* 対象（清算対象）ワンタップトグル（振替レコードは無効・アイコン常設でサイズ固定） */}
          <button
            key={popState?.btn === 'settlement' ? `s-${popState.seq}` : 's'}
            type="button"
            disabled={isTransfer}
            title={isTransfer ? '振替レコードは清算対象にできません' : '清算対象にする'}
            onClick={() => {
              if (isTransfer) return;
              triggerPop('settlement');
              onUpdateRecord(record.id, {
                customFlag: isSettlement ? '未設定' : '清算対象',
              });
            }}
            aria-pressed={!isTransfer && isSettlement}
            className={`flex-1 min-w-0 py-2 px-3 rounded-lg border border-b-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all duration-75 whitespace-nowrap touch-manipulation select-none ${
              isTransfer
                ? 'bg-slate-100 text-slate-300 border-slate-200 border-b-slate-200 cursor-not-allowed'
                : `active:scale-[0.94] active:translate-y-[1px] cursor-pointer ${
                    popState?.btn === 'settlement' ? 'animate-btn-pop' : ''
                  } ${
                    isSettlement
                      ? 'bg-indigo-600 text-white border-indigo-700 border-b-indigo-800 shadow-xs'
                      : 'bg-white text-indigo-700 border-indigo-200 border-b-indigo-300 hover:bg-indigo-50'
                  }`
            }`}
          >
            <Check
              className={`w-3.5 h-3.5 shrink-0 ${
                isTransfer
                  ? 'text-slate-300'
                  : isSettlement
                  ? 'text-white animate-icon-pop'
                  : 'text-indigo-300'
              }`}
            />
            <span>対象</span>
          </button>

          {/* 対象外（除外フラグ）ワンタップトグル（サイズ固定） */}
          <button
            key={popState?.btn === 'exclude' ? `e-${popState.seq}` : 'e'}
            type="button"
            onClick={() => {
              triggerPop('exclude');
              onUpdateRecord(record.id, {
                customFlag: isExcluded ? '未設定' : '除外',
              });
            }}
            aria-pressed={isExcluded}
            className={`flex-1 min-w-0 py-2 px-3 rounded-lg border border-b-2 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all duration-75 active:scale-[0.94] active:translate-y-[1px] cursor-pointer whitespace-nowrap touch-manipulation select-none ${
              popState?.btn === 'exclude' ? 'animate-btn-pop' : ''
            } ${
              isExcluded
                ? 'bg-slate-700 text-white border-slate-800 border-b-slate-900 shadow-xs'
                : 'bg-white text-slate-600 border-slate-300 border-b-slate-400/80 hover:bg-slate-50'
            }`}
          >
            <Ban
              className={`w-3.5 h-3.5 shrink-0 ${
                isExcluded ? 'text-white animate-icon-pop' : 'text-slate-400'
              }`}
            />
            <span>対象外</span>
          </button>

          {/* その他フラグ（清算済み・カスタムフラグ等のみ。対象/対象外とは重複表示しない） */}
          <select
            aria-label="その他のフラグを選択"
            value={isSettled || isOtherFlag ? record.customFlag : ''}
            onChange={(e) => {
              const val = e.target.value;
              onUpdateRecord(record.id, { customFlag: val || '未設定' });
            }}
            className={`max-w-[84px] py-2 px-1.5 rounded-lg border text-[11px] font-semibold focus:outline-none transition-colors cursor-pointer touch-manipulation ${
              isSettled
                ? 'bg-emerald-50 text-emerald-800 border-emerald-300 font-bold'
                : isOtherFlag
                ? 'bg-amber-50 text-amber-800 border-amber-300 font-bold'
                : 'bg-slate-50 text-slate-500 border-slate-200'
            }`}
          >
            <option value="">{isSettled || isOtherFlag ? '未設定に戻す' : '他…'}</option>
            {customFlags
              .filter(
                (f) => f !== '未設定' && f !== '清算対象' && f !== '精算対象' && f !== '除外'
              )
              .map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
          </select>
        </div>

        {/* 4段目: メモ & 編集アクション */}
        <div className="space-y-1">
          {record.memo && (
            <p className="text-[11px] text-slate-400 break-words">
              MFメモ: {record.memo}
            </p>
          )}
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              placeholder="メモを入力..."
              value={record.customMemo || ''}
              onChange={(e) => onUpdateRecord(record.id, { customMemo: e.target.value })}
              className="flex-1 min-w-0 text-sm px-2.5 py-1.5 bg-slate-50 focus:bg-white border border-slate-200 focus:border-indigo-500 rounded-lg focus:outline-none transition-colors"
            />
            {onSplitRecord && !isTransfer && Math.abs(record.amount) >= 2 && (
              <button
                type="button"
                onClick={() => onSplitRecord(record)}
                className="p-2 text-slate-400 hover:text-amber-700 bg-slate-50 hover:bg-amber-50 border border-slate-200 rounded-lg transition-colors cursor-pointer shrink-0 touch-manipulation"
                title="折半・分割"
                aria-label="明細を折半・分割"
              >
                <Scissors className="w-3.5 h-3.5" />
              </button>
            )}
            {onCreateRuleFromRecord && record.content && (
              <button
                type="button"
                onClick={() => onCreateRuleFromRecord(record)}
                className="p-2 text-slate-400 hover:text-indigo-600 bg-slate-50 hover:bg-indigo-50 border border-slate-200 rounded-lg transition-colors cursor-pointer shrink-0 touch-manipulation"
                title="この内容で自動ルール作成"
                aria-label="この内容で自動ルール作成"
              >
                <Sparkles className="w-3.5 h-3.5" />
              </button>
            )}
            {onEditRecord && (
              <button
                type="button"
                onClick={() => onEditRecord(record)}
                className="p-2 text-slate-400 hover:text-indigo-600 bg-slate-50 hover:bg-indigo-50 border border-slate-200 rounded-lg transition-colors cursor-pointer shrink-0 touch-manipulation"
                title="明細を編集・削除"
                aria-label="明細を編集"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }
);

interface DesktopRecordRowProps {
  record: MoneyForwardRecord;
  index: number;
  isSelected: boolean;
  isFocused: boolean;
  customFlags: string[];
  onFocusRow: (index: number) => void;
  onToggleSelect: (id: string) => void;
  onUpdateRecord: (id: string, updates: Partial<MoneyForwardRecord>) => void;
  onEditRecord?: (record: MoneyForwardRecord) => void;
  onSplitRecord?: (record: MoneyForwardRecord) => void;
  onCreateRuleFromRecord?: (record: MoneyForwardRecord) => void;
  setRowRef: (index: number, el: HTMLTableRowElement | null) => void;
}

/**
 * PC用テーブル行（React.memo で変更された1行だけ再描画し、ボタン操作を高速化）
 */
const DesktopRecordRow = React.memo<DesktopRecordRowProps>(
  ({
    record,
    index,
    isSelected,
    isFocused,
    customFlags,
    onFocusRow,
    onToggleSelect,
    onUpdateRecord,
    onEditRecord,
    onSplitRecord,
    onCreateRuleFromRecord,
    setRowRef,
  }) => {
    const [popState, setPopState] = useState<{
      btn: 'settlement' | 'exclude';
      seq: number;
    } | null>(null);

    const triggerPop = (btn: 'settlement' | 'exclude') => {
      setPopState((prev) => ({ btn, seq: (prev?.seq ?? 0) + 1 }));
    };

    const isExpense = record.amount < 0;
    const isTransfer = record.transfer;
    const isExcluded = record.customFlag === '除外';
    const isSettlement =
      record.customFlag === '清算対象' || record.customFlag === '精算対象';
    const isSettled =
      record.customFlag === '清算済み' || record.customFlag === '精算済み';
    const isOtherFlag =
      !isExcluded &&
      Boolean(record.customFlag) &&
      record.customFlag !== '未設定' &&
      !isSettlement &&
      !isSettled;

    return (
      <tr
        ref={(el) => setRowRef(index, el)}
        onClick={() => onFocusRow(index)}
        className={`transition-colors cursor-pointer ${
          isFocused
            ? 'bg-indigo-50/70 ring-1 ring-inset ring-indigo-400'
            : isSelected
            ? 'bg-indigo-50/30'
            : isExcluded
            ? 'bg-slate-50/70 hover:bg-slate-100/70'
            : 'hover:bg-slate-50/80'
        } ${isExcluded ? 'opacity-70' : ''}`}
      >
        {/* チェックボックス */}
        <td className="px-3 py-2 text-center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleSelect(record.id);
            }}
            className="text-slate-400 hover:text-slate-700 cursor-pointer inline-flex"
            title="選択 (Space)"
          >
            {isSelected ? (
              <CheckSquare className="w-4 h-4 text-indigo-600" />
            ) : (
              <Square className="w-4 h-4" />
            )}
          </button>
        </td>

        {/* 日付 */}
        <td className="px-3 py-2 font-mono text-slate-600 whitespace-nowrap">
          {record.date}
        </td>

        {/* 内容 */}
        <td className="px-3 py-2 font-medium max-w-xs truncate">
          <div className="flex items-center gap-1.5">
            {isTransfer && (
              <span className="text-[10px] px-1.5 py-0.2 bg-slate-200 text-slate-600 rounded shrink-0">
                振替
              </span>
            )}
            <span
              title={record.content}
              className={`truncate ${isExcluded ? 'text-slate-400 line-through' : 'text-slate-800'}`}
            >
              {record.content}
            </span>
          </div>
        </td>

        {/* 金額 */}
        <td
          className={`px-3 py-2 text-right font-mono font-semibold whitespace-nowrap ${
            isExcluded
              ? 'text-slate-400 line-through'
              : isExpense
              ? 'text-slate-800'
              : 'text-emerald-600'
          }`}
        >
          {record.amount > 0 ? `+¥${record.amount.toLocaleString()}` : `¥${record.amount.toLocaleString()}`}
        </td>

        {/* 金融機関 */}
        <td className="px-3 py-2 text-slate-500 whitespace-nowrap truncate max-w-[120px]">
          {record.institution}
        </td>

        {/* カテゴリ */}
        <td className="px-3 py-2 text-slate-500 whitespace-nowrap">
          <span className="inline-block px-2 py-0.5 rounded-md bg-slate-100 text-[11px] text-slate-700">
            {record.majorCategory}
          </span>
          {record.mediumCategory && record.mediumCategory !== '未分類' && (
            <span className="text-[11px] text-slate-400 ml-1">/ {record.mediumCategory}</span>
          )}
        </td>

        {/* フラグ（ワンクリック「対象」「対象外」ボタン＋その他・固定幅でサイズ変化なし） */}
        <td className="px-3 py-2 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
          <div className="inline-flex items-center gap-1">
            <button
              key={popState?.btn === 'settlement' ? `ds-${popState.seq}` : 'ds'}
              type="button"
              disabled={isTransfer}
              onClick={() => {
                if (isTransfer) return;
                triggerPop('settlement');
                onUpdateRecord(record.id, {
                  customFlag: isSettlement ? '未設定' : '清算対象',
                });
              }}
              aria-pressed={!isTransfer && isSettlement}
              title={isTransfer ? '振替レコードは清算対象にできません' : '清算対象にする (1 / s)'}
              className={`w-[68px] py-1 rounded-md border border-b-2 text-[11px] font-bold inline-flex items-center justify-center gap-1 transition-all duration-75 select-none ${
                isTransfer
                  ? 'bg-slate-100 text-slate-300 border-slate-200 border-b-slate-200 cursor-not-allowed'
                  : `active:scale-[0.94] active:translate-y-[1px] cursor-pointer ${
                      popState?.btn === 'settlement' ? 'animate-btn-pop' : ''
                    } ${
                      isSettlement
                        ? 'bg-indigo-600 text-white border-indigo-700 border-b-indigo-800 shadow-2xs'
                        : 'bg-white text-indigo-700 border-indigo-200 border-b-indigo-300 hover:bg-indigo-50'
                    }`
              }`}
            >
              <Check
                className={`w-3 h-3 shrink-0 ${
                  isTransfer
                    ? 'text-slate-300'
                    : isSettlement
                    ? 'text-white animate-icon-pop'
                    : 'text-indigo-300'
                }`}
              />
              <span>対象</span>
            </button>

            <button
              key={popState?.btn === 'exclude' ? `de-${popState.seq}` : 'de'}
              type="button"
              onClick={() => {
                triggerPop('exclude');
                onUpdateRecord(record.id, {
                  customFlag: isExcluded ? '未設定' : '除外',
                });
              }}
              aria-pressed={isExcluded}
              title="対象外（除外）にする (2 / x)"
              className={`w-[68px] py-1 rounded-md border border-b-2 text-[11px] font-bold inline-flex items-center justify-center gap-1 transition-all duration-75 active:scale-[0.94] active:translate-y-[1px] cursor-pointer select-none ${
                popState?.btn === 'exclude' ? 'animate-btn-pop' : ''
              } ${
                isExcluded
                  ? 'bg-slate-700 text-white border-slate-800 border-b-slate-900 shadow-2xs'
                  : 'bg-white text-slate-600 border-slate-300 border-b-slate-400/80 hover:bg-slate-50'
              }`}
            >
              <Ban
                className={`w-3 h-3 shrink-0 ${
                  isExcluded ? 'text-white animate-icon-pop' : 'text-slate-400'
                }`}
              />
              <span>対象外</span>
            </button>

            <select
              aria-label="その他のフラグを選択"
              value={isSettled || isOtherFlag ? record.customFlag : ''}
              onChange={(e) => {
                const val = e.target.value;
                onUpdateRecord(record.id, { customFlag: val || '未設定' });
              }}
              title="清算済みやその他フラグを選択"
              className={`max-w-[74px] py-1 px-1 rounded-md border text-[11px] font-semibold focus:outline-none transition-colors cursor-pointer ${
                isSettled
                  ? 'bg-emerald-50 text-emerald-800 border-emerald-300 font-bold'
                  : isOtherFlag
                  ? 'bg-amber-50 text-amber-800 border-amber-300 font-bold'
                  : 'bg-slate-50 text-slate-400 border-slate-200 hover:text-slate-600'
              }`}
            >
              <option value="">{isSettled || isOtherFlag ? '未設定に戻す' : '他…'}</option>
              {customFlags
                .filter(
                  (f) => f !== '未設定' && f !== '清算対象' && f !== '精算対象' && f !== '除外'
                )
                .map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
            </select>
          </div>
        </td>

        {/* メモ & 行操作 */}
        <td className="px-3 py-2" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center gap-1.5">
            <div className="space-y-1 flex-1 min-w-0">
              {record.memo && (
                <p className="text-[11px] text-slate-400 truncate max-w-xs" title={`MFメモ: ${record.memo}`}>
                  {record.memo}
                </p>
              )}
              <input
                type="text"
                placeholder="メモ... (Enterで編集)"
                value={record.customMemo || ''}
                onChange={(e) => onUpdateRecord(record.id, { customMemo: e.target.value })}
                className="w-full text-xs px-2 py-0.5 bg-slate-50 hover:bg-white focus:bg-white border border-transparent hover:border-slate-300 focus:border-indigo-500 rounded focus:outline-none transition-colors"
              />
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              {onSplitRecord && !isTransfer && Math.abs(record.amount) >= 2 && (
                <button
                  type="button"
                  onClick={() => onSplitRecord(record)}
                  className="p-1 text-slate-400 hover:text-amber-700 hover:bg-amber-50 rounded transition-colors cursor-pointer"
                  title="明細を折半・分割"
                  aria-label="明細を折半・分割"
                >
                  <Scissors className="w-3.5 h-3.5" />
                </button>
              )}
              {onCreateRuleFromRecord && record.content && (
                <button
                  type="button"
                  onClick={() => onCreateRuleFromRecord(record)}
                  className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded transition-colors cursor-pointer"
                  title="この内容で自動ルール作成"
                  aria-label="この内容で自動ルール作成"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                </button>
              )}
              {onEditRecord && (
                <button
                  type="button"
                  onClick={() => onEditRecord(record)}
                  className="p-1 text-slate-400 hover:text-indigo-600 hover:bg-indigo-50 rounded transition-colors cursor-pointer"
                  title="明細を編集・削除 (e)"
                  aria-label="明細を編集"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </td>
      </tr>
    );
  }
);

interface TransactionTableProps {
  records: MoneyForwardRecord[]; // 期間＋フィルタ適用済みのレコード
  allPeriodRecords: MoneyForwardRecord[]; // フィルタ選択肢用（大項目一覧の抽出など）
  filters: FilterOptions;
  onFiltersChange: (newFilters: FilterOptions) => void;
  customFlags: string[];
  onUpdateRecord: (id: string, updates: Partial<MoneyForwardRecord>) => void;
  onEditRecord?: (record: MoneyForwardRecord) => void;
  onSplitRecord?: (record: MoneyForwardRecord) => void;
  onCreateRuleFromRecord?: (record: MoneyForwardRecord) => void;
  onBatchUpdateFlag: (selectedIds: string[], newFlag: string) => void;
  onOpenShortcutHelp: () => void;
  onOpenAddRecord?: () => void;
  searchRef?: React.RefObject<HTMLInputElement | null>;
}

export const TransactionTable: React.FC<TransactionTableProps> = ({
  records,
  allPeriodRecords,
  filters,
  onFiltersChange,
  customFlags,
  onUpdateRecord,
  onEditRecord,
  onSplitRecord,
  onCreateRuleFromRecord,
  onBatchUpdateFlag,
  onOpenShortcutHelp,
  onOpenAddRecord,
  searchRef,
}) => {
  // ソート状態
  const [sortField, setSortField] = useState<'date' | 'amount' | 'content' | 'customFlag'>('date');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  // 選択状態
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // キーボードフォーカス中の行インデックス
  const [focusedIndex, setFocusedIndex] = useState<number>(0);

  // ページネーション
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(100);

  // モバイル用フィルタ折りたたみ開閉 & 画面幅判定
  const [isMobileFilterOpen, setIsMobileFilterOpen] = useState(false);
  const isMobile = useIsMobile();

  // 行の参照（スクロール追従用）
  const rowRefs = useRef<(HTMLTableRowElement | null)[]>([]);
  const setRowRef = useCallback((index: number, el: HTMLTableRowElement | null) => {
    rowRefs.current[index] = el;
  }, []);
  const handleFocusRow = useCallback((index: number) => {
    setFocusedIndex(index);
  }, []);
  const internalSearchRef = useRef<HTMLInputElement>(null);
  const actualSearchRef = searchRef || internalSearchRef;

  // 大項目のユニークリスト（期間内の全レコードから取得）
  const majorCategories = useMemo(() => {
    const set = new Set<string>();
    allPeriodRecords.forEach((r) => {
      if (r.majorCategory) set.add(r.majorCategory);
    });
    return Array.from(set).sort();
  }, [allPeriodRecords]);

  // ソート適用
  const sortedRecords = useMemo(() => {
    return [...records].sort((a, b) => {
      let compare = 0;
      if (sortField === 'date') {
        compare = normalizeDateString(a.date).localeCompare(normalizeDateString(b.date));
      } else if (sortField === 'amount') {
        compare = a.amount - b.amount;
      } else if (sortField === 'content') {
        compare = a.content.localeCompare(b.content);
      } else if (sortField === 'customFlag') {
        compare = (a.customFlag || '').localeCompare(b.customFlag || '');
      }
      return sortOrder === 'asc' ? compare : -compare;
    });
  }, [records, sortField, sortOrder]);

  // ページネーション計算
  const totalPages = Math.max(1, Math.ceil(sortedRecords.length / pageSize));
  const paginatedRecords = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedRecords.slice(start, start + pageSize);
  }, [sortedRecords, currentPage, pageSize]);

  // フォーカス行のスクロール追従
  useEffect(() => {
    if (focusedIndex >= 0 && rowRefs.current[focusedIndex]) {
      rowRefs.current[focusedIndex]?.scrollIntoView({
        block: 'nearest',
        behavior: 'smooth',
      });
    }
  }, [focusedIndex]);

  // ページ変更時やリスト減少時にページ番号・フォーカスインデックスを補正
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [currentPage, totalPages]);

  useEffect(() => {
    if (paginatedRecords.length > 0 && focusedIndex >= paginatedRecords.length) {
      setFocusedIndex(paginatedRecords.length - 1);
    }
  }, [paginatedRecords.length, focusedIndex]);

  // 期間変更・フィルタ・削除で非表示になった行を selectedIds から自動除外
  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const visibleIdSet = new Set(records.map((r) => r.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (visibleIdSet.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [records]);

  // 一括選択トグル
  const isAllSelected =
    paginatedRecords.length > 0 && paginatedRecords.every((r) => selectedIds.has(r.id));

  const handleToggleSelectAll = useCallback(() => {
    const next = new Set(selectedIds);
    if (isAllSelected) {
      paginatedRecords.forEach((r) => next.delete(r.id));
    } else {
      paginatedRecords.forEach((r) => next.add(r.id));
    }
    setSelectedIds(next);
  }, [isAllSelected, paginatedRecords, selectedIds]);

  const handleToggleSelectRow = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleSort = (field: 'date' | 'amount' | 'content' | 'customFlag') => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('desc');
    }
  };

  // キーボードナビゲーションハンドラ
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // モーダル表示中はテーブル操作のショートカットを無効化
      if (isAnyModalOpen()) return;

      const activeEl = document.activeElement;
      const isInputActive =
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'SELECT' ||
        activeEl?.tagName === 'TEXTAREA';

      // 検索バーや入力中で Escape を押した場合はフォーカスを解除
      if (e.key === 'Escape') {
        if (isInputActive && activeEl instanceof HTMLElement) {
          activeEl.blur();
        }
        return;
      }

      // 入力フォームにフォーカスがある時はテーブルショートカットを無視
      if (isInputActive) {
        return;
      }

      // '/' キーで検索バーにフォーカス
      if (e.key === '/') {
        e.preventDefault();
        actualSearchRef.current?.focus();
        actualSearchRef.current?.select();
        return;
      }

      // 'n' キーで新規明細追加
      if (e.key.toLowerCase() === 'n' && onOpenAddRecord) {
        e.preventDefault();
        onOpenAddRecord();
        return;
      }

      // 'e' キーでフォーカス行の明細編集モーダルを開く
      if (e.key.toLowerCase() === 'e' && onEditRecord && paginatedRecords[focusedIndex]) {
        e.preventDefault();
        onEditRecord(paginatedRecords[focusedIndex]);
        return;
      }

      // Cmd+A / Ctrl+A で全選択
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        handleToggleSelectAll();
        return;
      }

      if (paginatedRecords.length === 0) return;

      const currentRecord = paginatedRecords[focusedIndex];

      // 下へ移動 (↓)
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (e.shiftKey && currentRecord) {
          handleToggleSelectRow(currentRecord.id);
        }
        setFocusedIndex((prev) => Math.min(paginatedRecords.length - 1, prev + 1));
        return;
      }

      // 上へ移動 (↑)
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (e.shiftKey && currentRecord) {
          handleToggleSelectRow(currentRecord.id);
        }
        setFocusedIndex((prev) => Math.max(0, prev - 1));
        return;
      }

      // ページ送り (← / h または → / l)
      if (e.key === 'ArrowLeft' || e.key === 'h') {
        e.preventDefault();
        setCurrentPage((p) => Math.max(1, p - 1));
        return;
      }
      if (e.key === 'ArrowRight' || e.key === 'l') {
        e.preventDefault();
        setCurrentPage((p) => Math.min(totalPages, p + 1));
        return;
      }

      // Space で選択切り替え
      if (e.key === ' ') {
        e.preventDefault();
        if (currentRecord) {
          handleToggleSelectRow(currentRecord.id);
        }
        return;
      }

      // '1' または 's' で「清算対象」に設定
      if (e.key === '1' || e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (selectedIds.size > 0) {
          onBatchUpdateFlag(Array.from(selectedIds), '清算対象');
          setSelectedIds(new Set());
        } else if (currentRecord) {
          onUpdateRecord(currentRecord.id, { customFlag: '清算対象' });
        }
        return;
      }

      // '2' または 'x' で「対象外（除外）」に設定
      if (e.key === '2' || e.key.toLowerCase() === 'x') {
        e.preventDefault();
        if (selectedIds.size > 0) {
          onBatchUpdateFlag(Array.from(selectedIds), '除外');
          setSelectedIds(new Set());
        } else if (currentRecord) {
          onUpdateRecord(currentRecord.id, { customFlag: '除外' });
        }
        return;
      }

      // '3' で「清算済み」に設定
      if (e.key === '3') {
        e.preventDefault();
        if (selectedIds.size > 0) {
          onBatchUpdateFlag(Array.from(selectedIds), '清算済み');
          setSelectedIds(new Set());
        } else if (currentRecord) {
          onUpdateRecord(currentRecord.id, { customFlag: '清算済み' });
        }
        return;
      }

      // '0' または 'u' で「未設定」に戻す
      if (e.key === '0' || e.key.toLowerCase() === 'u') {
        e.preventDefault();
        if (selectedIds.size > 0) {
          onBatchUpdateFlag(Array.from(selectedIds), '未設定');
          setSelectedIds(new Set());
        } else if (currentRecord) {
          onUpdateRecord(currentRecord.id, { customFlag: '未設定' });
        }
        return;
      }

      // Enter でフォーカス行のメモ入力欄にフォーカス
      if (e.key === 'Enter') {
        e.preventDefault();
        const memoInput = rowRefs.current[focusedIndex]?.querySelector('input[type="text"]') as HTMLInputElement;
        if (memoInput) {
          memoInput.focus();
          memoInput.select();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    paginatedRecords,
    focusedIndex,
    selectedIds,
    totalPages,
    handleToggleSelectAll,
    handleToggleSelectRow,
    onBatchUpdateFlag,
    onUpdateRecord,
    onEditRecord,
    onOpenAddRecord,
    actualSearchRef,
  ]);

  const selectedCount = selectedIds.size;

  // 選択中のレコード合計金額（支出をプラス・返金等をマイナスにした実質純額）
  const selectedNetSum = useMemo(() => {
    if (selectedIds.size === 0) return 0;
    return records
      .filter((r) => selectedIds.has(r.id))
      .reduce((acc, r) => acc + (r.amount < 0 ? Math.abs(r.amount) : -r.amount), 0);
  }, [records, selectedIds]);

  // フラグ以外の条件（検索・大項目・支出のみ・振替）を適用した件数マップ（バッジ件数表示用）
  const flagCounts = useMemo(() => {
    const base = applyFiltersToRecords(allPeriodRecords, {
      ...filters,
      selectedFlag: 'ALL',
    });
    const counts: Record<string, number> = { ALL: base.length };
    base.forEach((r) => {
      const f = r.customFlag && r.customFlag !== '未設定' ? r.customFlag : '未設定';
      counts[f] = (counts[f] || 0) + 1;
    });
    return counts;
  }, [allPeriodRecords, filters]);

  // モバイルの折りたたみ内にある補助フィルタの適用件数
  const secondaryFilterCount =
    (filters.selectedMajorCategory !== 'ALL' ? 1 : 0) +
    (filters.onlyExpense ? 1 : 0) +
    (!filters.hideTransfers ? 1 : 0);

  const hasAnyFilter =
    filters.selectedFlag !== 'ALL' ||
    secondaryFilterCount > 0 ||
    filters.keyword.trim() !== '';

  const handleResetFilters = () => {
    onFiltersChange(DEFAULT_FILTERS);
    setCurrentPage(1);
  };

  const getFlagBadgeStyle = (flag: string, isActive: boolean): string => {
    if (flag === 'ALL') {
      return isActive
        ? 'bg-slate-800 text-white border-slate-700 shadow-2xs'
        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100';
    }
    if (flag === '清算対象' || flag === '精算対象') {
      return isActive
        ? 'bg-indigo-600 text-white border-indigo-700 shadow-2xs'
        : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50';
    }
    if (flag === '清算済み' || flag === '精算済み') {
      return isActive
        ? 'bg-emerald-600 text-white border-emerald-700 shadow-2xs'
        : 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50';
    }
    if (flag === '除外') {
      return isActive
        ? 'bg-slate-700 text-white border-slate-800 shadow-2xs'
        : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100';
    }
    if (flag === '未設定') {
      return isActive
        ? 'bg-slate-600 text-white border-slate-700 shadow-2xs'
        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100';
    }
    return isActive
      ? 'bg-amber-600 text-white border-amber-700 shadow-2xs'
      : 'bg-white text-amber-700 border-amber-200 hover:bg-amber-50';
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
      {/* フィルタ・検索バー */}
      <div className="p-3 sm:p-4 border-b border-slate-200 bg-slate-50/50 space-y-2.5 sm:space-y-3">
        {/* 上段: 検索入力 ＋ モバイル絞込トグル ＋ 追加・ショートカットボタン */}
        <div className="flex items-center gap-2 sm:gap-3">
          {/* 検索入力 */}
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              ref={actualSearchRef}
              type="text"
              placeholder="検索... (内容・メモ・金融機関)"
              value={filters.keyword}
              onChange={(e) => {
                onFiltersChange({ ...filters, keyword: e.target.value });
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-8 py-2 md:py-1.5 text-sm md:text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
            />
            {filters.keyword && (
              <button
                type="button"
                onClick={() => {
                  onFiltersChange({ ...filters, keyword: '' });
                  setCurrentPage(1);
                }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                aria-label="検索語をクリア"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* モバイル専用: 補助フィルタ開閉トグルボタン */}
          <button
            type="button"
            onClick={() => setIsMobileFilterOpen((prev) => !prev)}
            className={`md:hidden flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer shrink-0 ${
              isMobileFilterOpen || secondaryFilterCount > 0
                ? 'bg-indigo-50 text-indigo-700 border-indigo-300'
                : 'bg-white text-slate-600 border-slate-300'
            }`}
            aria-expanded={isMobileFilterOpen}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>詳細</span>
            {secondaryFilterCount > 0 && (
              <span className="px-1.5 py-0.2 text-[10px] bg-indigo-600 text-white rounded-full font-bold">
                {secondaryFilterCount}
              </span>
            )}
          </button>

          {/* 明細手動追加ボタン */}
          {onOpenAddRecord && (
            <button
              type="button"
              onClick={onOpenAddRecord}
              className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-2 md:py-1.5 text-xs font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 rounded-lg transition-colors cursor-pointer shrink-0 shadow-2xs"
              title="明細を手動追加 (n)"
            >
              <PlusCircle className="w-3.5 h-3.5 text-emerald-600" />
              <span className="sm:hidden">追加</span>
              <span className="hidden sm:inline">明細を追加</span>
              <kbd className="hidden md:inline px-1 py-0.2 text-[10px] bg-white border border-emerald-200 rounded text-emerald-600">n</kbd>
            </button>
          )}

          {/* キーボードショートカットヘルプボタン（PCのみ） */}
          <button
            type="button"
            onClick={onOpenShortcutHelp}
            className="hidden md:flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 bg-white hover:bg-slate-100 border border-slate-300 rounded-lg transition-colors cursor-pointer shrink-0"
            title="ショートカットヘルプ (?)"
          >
            <Keyboard className="w-3.5 h-3.5 text-slate-500" />
            <span>ショートカット</span>
            <kbd className="px-1 py-0.2 text-[10px] bg-slate-100 border rounded text-slate-500">?</kbd>
          </button>
        </div>

        {/* フラグフィルタ（常時表示のバッジUI・件数付きで選択中が一目でわかる） */}
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="フラグで絞り込み">
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-500 mr-0.5 shrink-0">
            <Tag className="w-3 h-3 text-slate-400" />
            フラグ:
          </span>
          {(['ALL', ...customFlags] as string[]).map((flag) => {
            const isActive = filters.selectedFlag === flag;
            const count = flagCounts[flag] || 0;
            const label = flag === 'ALL' ? 'すべて' : flag;
            return (
              <button
                key={flag}
                type="button"
                aria-pressed={isActive}
                onClick={() => {
                  const nextFlag = flag !== 'ALL' && isActive ? 'ALL' : flag;
                  onFiltersChange({ ...filters, selectedFlag: nextFlag });
                  setCurrentPage(1);
                }}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-semibold transition-all cursor-pointer touch-manipulation select-none ${getFlagBadgeStyle(
                  flag,
                  isActive
                )}`}
              >
                {isActive && <Check className="w-3 h-3 shrink-0" />}
                <span>{label}</span>
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.2 rounded-full ${
                    isActive ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-500'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* 補助フィルタ条件群（PCでは常時表示、モバイルでは折りたたみ展開時のみ表示） */}
        <div
          className={`${
            isMobileFilterOpen ? 'flex' : 'hidden'
          } md:flex flex-wrap items-center gap-2 sm:gap-2.5 pt-1 md:pt-0`}
        >
          {/* 大項目フィルタ */}
          <div className="flex items-center gap-1.5 flex-1 min-w-[140px] md:flex-none">
            <Filter className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <select
              value={filters.selectedMajorCategory}
              onChange={(e) => {
                onFiltersChange({ ...filters, selectedMajorCategory: e.target.value });
                setCurrentPage(1);
              }}
              className="w-full md:w-auto py-1.5 px-2.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 md:max-w-[160px]"
            >
              <option value="ALL">すべての大項目</option>
              {majorCategories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {/* 振替非表示トグル */}
          <button
            type="button"
            onClick={() => {
              onFiltersChange({ ...filters, hideTransfers: !filters.hideTransfers });
              setCurrentPage(1);
            }}
            className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              filters.hideTransfers
                ? 'bg-slate-100 text-slate-700 border-slate-300'
                : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <EyeOff className="w-3.5 h-3.5" />
            振替を非表示
          </button>

          {/* 支出のみトグル */}
          <button
            type="button"
            onClick={() => {
              onFiltersChange({ ...filters, onlyExpense: !filters.onlyExpense });
              setCurrentPage(1);
            }}
            className={`flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
              filters.onlyExpense
                ? 'bg-rose-50 text-rose-700 border-rose-200'
                : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50'
            }`}
          >
            支出のみ
          </button>

          {/* モバイル専用: 並び替えコントロール */}
          <div className="flex md:hidden items-center gap-1.5 w-full pt-1 border-t border-slate-200/70">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <span className="text-[11px] text-slate-500 shrink-0">並び順:</span>
            <select
              value={sortField}
              onChange={(e) => setSortField(e.target.value as 'date' | 'amount' | 'content' | 'customFlag')}
              className="flex-1 py-1.5 px-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none"
            >
              <option value="date">日付</option>
              <option value="amount">金額</option>
              <option value="content">内容</option>
              <option value="customFlag">フラグ</option>
            </select>
            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
              className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 rounded-lg text-slate-700 cursor-pointer"
            >
              {sortOrder === 'desc' ? '降順 ↓' : '昇順 ↑'}
            </button>
          </div>
        </div>

        {/* 適用中のフィルター一覧（今どんな条件で絞り込まれているかを常時明示・個別解除可能） */}
        {hasAnyFilter && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200/70 text-[11px]">
            <span className="font-semibold text-slate-500 mr-0.5 flex items-center gap-1">
              <Filter className="w-3 h-3 text-indigo-500" />
              適用中:
            </span>

            {filters.selectedFlag !== 'ALL' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold">
                <span>フラグ: {filters.selectedFlag}</span>
                <button
                  type="button"
                  onClick={() => {
                    onFiltersChange({ ...filters, selectedFlag: 'ALL' });
                    setCurrentPage(1);
                  }}
                  className="hover:text-indigo-950 cursor-pointer"
                  aria-label="フラグ絞り込みを解除"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {filters.selectedMajorCategory !== 'ALL' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200 font-semibold">
                <span>大項目: {filters.selectedMajorCategory}</span>
                <button
                  type="button"
                  onClick={() => {
                    onFiltersChange({ ...filters, selectedMajorCategory: 'ALL' });
                    setCurrentPage(1);
                  }}
                  className="hover:text-indigo-950 cursor-pointer"
                  aria-label="大項目絞り込みを解除"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {filters.keyword.trim() !== '' && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-300 font-semibold">
                <span>検索: "{filters.keyword.trim()}"</span>
                <button
                  type="button"
                  onClick={() => {
                    onFiltersChange({ ...filters, keyword: '' });
                    setCurrentPage(1);
                  }}
                  className="hover:text-slate-900 cursor-pointer"
                  aria-label="検索条件を解除"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {filters.onlyExpense && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 font-semibold">
                <span>支出のみ</span>
                <button
                  type="button"
                  onClick={() => {
                    onFiltersChange({ ...filters, onlyExpense: false });
                    setCurrentPage(1);
                  }}
                  className="hover:text-rose-900 cursor-pointer"
                  aria-label="支出のみ絞り込みを解除"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            {!filters.hideTransfers && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-semibold">
                <span>振替を表示中</span>
                <button
                  type="button"
                  onClick={() => {
                    onFiltersChange({ ...filters, hideTransfers: true });
                    setCurrentPage(1);
                  }}
                  className="hover:text-amber-950 cursor-pointer"
                  aria-label="振替を非表示に戻す"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}

            <button
              type="button"
              onClick={handleResetFilters}
              className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-indigo-600 hover:text-indigo-800 hover:bg-indigo-50 rounded-md transition-colors cursor-pointer"
            >
              <X className="w-3 h-3" />
              すべて解除
            </button>
          </div>
        )}

        {/* PC用 一括操作バー（常にスペースを確保してレイアウトシフト・ガタつきを防止） */}
        <div
          className={`hidden md:flex min-h-[42px] px-3 py-1.5 rounded-xl border flex-wrap items-center justify-between gap-3 transition-colors duration-150 ${
            selectedCount > 0
              ? 'bg-indigo-50 border-indigo-200 text-indigo-900 shadow-2xs'
              : 'bg-slate-100/50 border-dashed border-slate-200 text-slate-400'
          }`}
        >
          {selectedCount > 0 ? (
            <>
              <div className="flex items-center gap-2 text-xs font-semibold text-indigo-900">
                <Check className="w-4 h-4 text-indigo-600" />
                <span>
                  {selectedCount} 件を選択中
                  <span className="ml-1.5 font-mono text-indigo-700">
                    （合計 ¥{selectedNetSum.toLocaleString()}）
                  </span>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-indigo-700 font-medium">一括フラグ設定:</span>
                <button
                  type="button"
                  onClick={() => {
                    onBatchUpdateFlag(Array.from(selectedIds), '清算対象');
                    setSelectedIds(new Set());
                  }}
                  className="px-2.5 py-1 text-xs font-bold bg-indigo-600 hover:bg-indigo-700 text-white rounded-md transition-colors cursor-pointer shadow-2xs flex items-center gap-1"
                >
                  <span>清算対象</span>
                  <kbd className="text-[10px] opacity-75 font-mono">1 / s</kbd>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onBatchUpdateFlag(Array.from(selectedIds), '清算済み');
                    setSelectedIds(new Set());
                  }}
                  className="px-2.5 py-1 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-md transition-colors cursor-pointer shadow-2xs flex items-center gap-1"
                >
                  <span>清算済み</span>
                  <kbd className="text-[10px] opacity-75 font-mono">3</kbd>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onBatchUpdateFlag(Array.from(selectedIds), '除外');
                    setSelectedIds(new Set());
                  }}
                  className="px-2.5 py-1 text-xs font-medium bg-white text-slate-700 hover:bg-slate-200 border border-slate-300 rounded-md transition-colors cursor-pointer shadow-2xs flex items-center gap-1"
                >
                  <span>対象外</span>
                  <kbd className="text-[10px] opacity-75 font-mono">2 / x</kbd>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    onBatchUpdateFlag(Array.from(selectedIds), '未設定');
                    setSelectedIds(new Set());
                  }}
                  className="px-2.5 py-1 text-xs font-medium bg-white text-slate-500 hover:bg-slate-100 border border-slate-300 rounded-md transition-colors cursor-pointer shadow-2xs"
                >
                  未設定
                </button>
              </div>
            </>
          ) : (
            <div className="text-[11px] text-slate-400 flex items-center gap-1.5 select-none py-0.5">
              <span className="font-medium text-slate-500">一括操作:</span>
              <span>チェックボックスまたは <kbd className="px-1 py-0.5 bg-white border border-slate-200 rounded font-mono text-[10px] text-slate-600">Space</kbd> / <kbd className="px-1 py-0.5 bg-white border border-slate-200 rounded font-mono text-[10px] text-slate-600">Shift+↑/↓</kbd> で複数行を選択すると、ここに一括フラグ設定ボタンが表示されます</span>
            </div>
          )}
        </div>
      </div>

      {/* モバイル用 カードリスト表示 (md 未満のときのみマウント) */}
      {isMobile ? (
        <div>
          {/* モバイル用 全選択・件数ミニバー */}
          {paginatedRecords.length > 0 && (
            <div className="px-3 py-2 bg-slate-100/70 border-b border-slate-200 flex items-center justify-between text-xs text-slate-600">
              <button
                type="button"
                onClick={handleToggleSelectAll}
                className="inline-flex items-center gap-1.5 font-medium text-slate-700 cursor-pointer touch-manipulation"
              >
                {isAllSelected ? (
                  <CheckSquare className="w-4 h-4 text-indigo-600" />
                ) : (
                  <Square className="w-4 h-4 text-slate-400" />
                )}
                <span>{isAllSelected ? 'このページの選択を解除' : 'このページをすべて選択'}</span>
              </button>
              <span className="text-[11px] text-slate-500">
                {sortedRecords.length.toLocaleString()} 件
              </span>
            </div>
          )}

          {paginatedRecords.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">
              条件に一致する明細がありません
            </div>
          ) : (
            <div className="divide-y divide-slate-200/80">
              {paginatedRecords.map((record) => (
                <MobileRecordCard
                  key={record.id}
                  record={record}
                  isSelected={selectedIds.has(record.id)}
                  customFlags={customFlags}
                  onToggleSelect={handleToggleSelectRow}
                  onUpdateRecord={onUpdateRecord}
                  onEditRecord={onEditRecord}
                  onSplitRecord={onSplitRecord}
                  onCreateRuleFromRecord={onCreateRuleFromRecord}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        /* PC用 テーブル本体 (md 以上のときのみマウント) */
        <div className="overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="bg-slate-100/75 border-b border-slate-200 text-slate-600 font-semibold select-none">
              <th className="w-10 px-3 py-2.5 text-center">
                <button
                  type="button"
                  onClick={handleToggleSelectAll}
                  className="text-slate-500 hover:text-slate-800 cursor-pointer inline-flex"
                  title="全選択 (Cmd+A)"
                >
                  {isAllSelected ? (
                    <CheckSquare className="w-4 h-4 text-indigo-600" />
                  ) : (
                    <Square className="w-4 h-4" />
                  )}
                </button>
              </th>
              <th
                onClick={() => handleSort('date')}
                className="px-3 py-2.5 cursor-pointer hover:bg-slate-200/60 transition-colors whitespace-nowrap"
              >
                <div className="flex items-center gap-1">
                  日付 <ArrowUpDown className="w-3 h-3 text-slate-400" />
                </div>
              </th>
              <th
                onClick={() => handleSort('content')}
                className="px-3 py-2.5 cursor-pointer hover:bg-slate-200/60 transition-colors"
              >
                <div className="flex items-center gap-1">
                  内容 / 摘要 <ArrowUpDown className="w-3 h-3 text-slate-400" />
                </div>
              </th>
              <th
                onClick={() => handleSort('amount')}
                className="px-3 py-2.5 text-right cursor-pointer hover:bg-slate-200/60 transition-colors whitespace-nowrap"
              >
                <div className="flex items-center justify-end gap-1">
                  金額 (円) <ArrowUpDown className="w-3 h-3 text-slate-400" />
                </div>
              </th>
              <th className="px-3 py-2.5 whitespace-nowrap">金融機関</th>
              <th className="px-3 py-2.5 whitespace-nowrap">大項目 / 中項目</th>
              <th
                onClick={() => handleSort('customFlag')}
                className="px-3 py-2.5 cursor-pointer hover:bg-slate-200/60 transition-colors whitespace-nowrap"
              >
                <div className="flex items-center gap-1 text-indigo-700 font-bold">
                  フラグ <ArrowUpDown className="w-3 h-3 text-indigo-600" />
                </div>
              </th>
              <th className="px-3 py-2.5">メモ</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70">
            {paginatedRecords.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-12 text-center text-slate-400">
                  条件に一致する明細がありません
                </td>
              </tr>
            ) : (
              paginatedRecords.map((record, index) => (
                <DesktopRecordRow
                  key={record.id}
                  record={record}
                  index={index}
                  isSelected={selectedIds.has(record.id)}
                  isFocused={index === focusedIndex}
                  customFlags={customFlags}
                  onFocusRow={handleFocusRow}
                  onToggleSelect={handleToggleSelectRow}
                  onUpdateRecord={onUpdateRecord}
                  onEditRecord={onEditRecord}
                  onSplitRecord={onSplitRecord}
                  onCreateRuleFromRecord={onCreateRuleFromRecord}
                  setRowRef={setRowRef}
                />
              ))
            )}
          </tbody>
        </table>
        </div>
      )}

      {/* ページネーションフッター */}
      <div
        className={`p-3 sm:p-4 border-t border-slate-200 bg-slate-50/50 flex flex-wrap items-center justify-between gap-3 sm:gap-4 text-xs text-slate-500 ${
          selectedCount > 0 ? 'pb-28 md:pb-4' : ''
        }`}
      >
        <div className="flex items-center gap-3">
          <span>
            全 <span className="font-semibold text-slate-700">{sortedRecords.length}</span> 件中{' '}
            {sortedRecords.length > 0 ? (currentPage - 1) * pageSize + 1 : 0} -{' '}
            {Math.min(currentPage * pageSize, sortedRecords.length)} 件を表示
          </span>
          <span className="hidden md:inline text-[11px] text-slate-400">
            (選択中: {focusedIndex + 1}行目 / キーボード: <kbd className="font-mono font-bold">↑/↓</kbd> 移動, <kbd className="font-mono font-bold">1</kbd> 清算, <kbd className="font-mono font-bold">2</kbd> 除外, <kbd className="font-mono font-bold">Space</kbd> 選択)
          </span>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-4 w-full sm:w-auto">
          <div className="flex items-center gap-1.5">
            <span>表示件数:</span>
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value));
                setCurrentPage(1);
              }}
              className="py-1 px-2 bg-white border border-slate-300 rounded-md focus:outline-none"
            >
              <option value={50}>50件</option>
              <option value={100}>100件</option>
              <option value={200}>200件</option>
              <option value={500}>500件</option>
            </select>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              className="p-1.5 sm:p-1 rounded-md bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-white cursor-pointer"
              title="前のページ (h / ←)"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2 font-medium text-slate-700">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              disabled={currentPage >= totalPages}
              className="p-1.5 sm:p-1 rounded-md bg-white border border-slate-300 hover:bg-slate-100 disabled:opacity-40 disabled:hover:bg-white cursor-pointer"
              title="次のページ (l / →)"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* モバイル専用: 選択時の画面下部固定 一括操作バー */}
      {selectedCount > 0 && (
        <div className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-indigo-950 text-white px-3 pt-2.5 pb-3 shadow-2xl border-t border-indigo-800 space-y-2 animate-slideUp">
          <div className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-1.5 font-bold">
              <Check className="w-4 h-4 text-indigo-300" />
              <span>{selectedCount} 件選択中</span>
              <span className="font-mono text-indigo-200">
                （¥{selectedNetSum.toLocaleString()}）
              </span>
            </div>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] text-indigo-200 hover:text-white bg-white/10 rounded-md cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              解除
            </button>
          </div>
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => {
                onBatchUpdateFlag(Array.from(selectedIds), '清算対象');
                setSelectedIds(new Set());
              }}
              className="flex-1 px-3 py-2 text-xs font-bold bg-indigo-500 active:bg-indigo-600 text-white rounded-lg whitespace-nowrap cursor-pointer touch-manipulation"
            >
              清算対象
            </button>
            <button
              type="button"
              onClick={() => {
                onBatchUpdateFlag(Array.from(selectedIds), '除外');
                setSelectedIds(new Set());
              }}
              className="flex-1 px-3 py-2 text-xs font-bold bg-slate-600 active:bg-slate-700 text-white rounded-lg whitespace-nowrap cursor-pointer touch-manipulation"
            >
              対象外
            </button>
            <button
              type="button"
              onClick={() => {
                onBatchUpdateFlag(Array.from(selectedIds), '清算済み');
                setSelectedIds(new Set());
              }}
              className="px-3 py-2 text-xs font-bold bg-emerald-600 active:bg-emerald-700 text-white rounded-lg whitespace-nowrap shrink-0 cursor-pointer touch-manipulation"
            >
              清算済み
            </button>
            <button
              type="button"
              onClick={() => {
                onBatchUpdateFlag(Array.from(selectedIds), '未設定');
                setSelectedIds(new Set());
              }}
              className="px-3 py-2 text-xs font-medium bg-white/10 active:bg-white/20 text-indigo-100 rounded-lg whitespace-nowrap shrink-0 cursor-pointer touch-manipulation"
            >
              未設定
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
