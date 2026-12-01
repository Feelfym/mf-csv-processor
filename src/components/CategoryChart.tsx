import React, { useState, useMemo } from 'react';
import { MoneyForwardRecord, FilterOptions } from '../types';
import { applyFiltersToRecords } from '../utils/filterUtils';
import { normalizeYearMonth } from '../utils/dateUtils';
import {
  PieChart,
  Pie,
  Cell,
  ResponsiveContainer,
  Tooltip,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Legend,
} from 'recharts';
import {
  PieChart as PieIcon,
  BarChart3,
  TrendingUp,
  Filter,
  X,
  ArrowLeft,
  AlertCircle,
} from 'lucide-react';

interface CategoryChartProps {
  records: MoneyForwardRecord[];
  allPeriodRecords?: MoneyForwardRecord[]; // チャート全体の母集団（大項目・フラグ比率把握用）
  allRecords?: MoneyForwardRecord[]; // 全期間レコード（月次推移グラフ用）
  selectedPeriod?: string;
  onSelectPeriod?: (period: string) => void;
  filters: FilterOptions;
  onFiltersChange: (newFilters: FilterOptions) => void;
}

const COLORS = [
  '#3b82f6', // blue
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ec4899', // pink
  '#8b5cf6', // purple
  '#06b6d4', // cyan
  '#f97316', // orange
  '#64748b', // slate
  '#14b8a6', // teal
  '#6366f1', // indigo
];

export const CategoryChart: React.FC<CategoryChartProps> = React.memo(({
  records,
  allPeriodRecords,
  allRecords,
  selectedPeriod = 'ALL',
  onSelectPeriod,
  filters,
  onFiltersChange,
}) => {
  const [viewType, setViewType] = useState<'category' | 'flag' | 'monthly'>('category');

  const isFilteringCategory = filters.selectedMajorCategory !== 'ALL';
  const isFilteringFlag = filters.selectedFlag !== 'ALL';

  const baseRecords = allPeriodRecords || records;

  // 1. 大項目フィルター以外の全フィルター（フラグ、検索、支出のみ等）を適用したレコード
  const recordsFilteredExceptCategory = useMemo(() => {
    return applyFiltersToRecords(baseRecords, {
      ...filters,
      selectedMajorCategory: 'ALL',
    });
  }, [baseRecords, filters]);

  // 2. フラグフィルター以外の全フィルター（大項目、検索、支出のみ等）を適用したレコード
  const recordsFilteredExceptFlag = useMemo(() => {
    return applyFiltersToRecords(baseRecords, {
      ...filters,
      selectedFlag: 'ALL',
    });
  }, [baseRecords, filters]);

  // 大項目別ビューの集計
  // - 大項目が選択されている場合: 全フィルター適用済みレコード（records）を使い、「中項目別」の内訳を表示
  // - 大項目が未選択（ALL）の場合: 大項目以外のフィルター適用済みレコードを使い、「大項目別」の内訳を表示
  const categoryExpenses = useMemo(() => {
    const target = isFilteringCategory ? records : recordsFilteredExceptCategory;
    return target.filter((r) => !r.transfer && r.amount < 0);
  }, [isFilteringCategory, records, recordsFilteredExceptCategory]);

  const categoryData = useMemo(() => {
    const categoryMap: { [key: string]: number } = {};
    categoryExpenses.forEach((r) => {
      const key = isFilteringCategory
        ? (r.mediumCategory && r.mediumCategory !== '未分類'
            ? r.mediumCategory
            : r.majorCategory
            ? `${r.majorCategory}(その他)`
            : '未分類')
        : (r.majorCategory || '未分類');
      categoryMap[key] = (categoryMap[key] || 0) + Math.abs(r.amount);
    });

    return Object.entries(categoryMap)
      .map(([name, value]) => ({ name, value }))
      .sort((a, b) => b.value - a.value);
  }, [categoryExpenses, isFilteringCategory]);

  // フラグ別ビューの集計（大項目フィルター等を反映した全レコードからフラグ別の純額を算出、振替は清算対象に含めない）
  const flagData = useMemo(() => {
    const flagMap: { [key: string]: number } = {};
    recordsFilteredExceptFlag.forEach((r) => {
      const flag = r.customFlag || '未設定';
      if (r.transfer && (flag === '清算対象' || flag === '精算対象')) return;
      if (!flagMap[flag]) flagMap[flag] = 0;
      // 支出（amount < 0）はプラス加算、割引・返金（amount > 0）はマイナス減算
      flagMap[flag] += -r.amount;
    });

    return Object.entries(flagMap)
      .filter(([_, value]) => value > 0)
      .map(([name, value]) => ({ name, value: Math.max(0, value) }))
      .sort((a, b) => b.value - a.value);
  }, [recordsFilteredExceptFlag]);

  const totalExpense = useMemo(() => {
    return categoryData.reduce((sum, d) => sum + d.value, 0);
  }, [categoryData]);

  const totalFlagAmount = useMemo(() => {
    return flagData.reduce((sum, d) => sum + d.value, 0);
  }, [flagData]);

  // 月次推移ビューの集計（全期間または選択年のレコードに現在のテーブルフィルタを適用）
  const monthlyData = useMemo(() => {
    const source = allRecords && allRecords.length > 0 ? allRecords : baseRecords;
    const filtered = applyFiltersToRecords(source, filters);
    const targetYear = selectedPeriod.startsWith('YEAR:')
      ? selectedPeriod.replace('YEAR:', '')
      : null;

    const map = new Map<string, { expense: number; income: number; count: number }>();
    filtered.forEach((r) => {
      if (r.transfer) return;
      const ym = normalizeYearMonth(r.date);
      if (!ym) return;
      if (targetYear && !ym.startsWith(`${targetYear}-`)) return;

      const cur = map.get(ym) || { expense: 0, income: 0, count: 0 };
      if (r.amount < 0) {
        cur.expense += Math.abs(r.amount);
      } else if (r.amount > 0) {
        cur.income += r.amount;
      }
      cur.count += 1;
      map.set(ym, cur);
    });

    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, data]) => {
        const [y, m] = month.split('-');
        return {
          month,
          label: `${y.slice(2)}/${m}`,
          fullLabel: `${y}年${parseInt(m, 10)}月`,
          expense: data.expense,
          income: data.income,
          balance: data.income - data.expense,
          count: data.count,
        };
      });
  }, [allRecords, baseRecords, filters, selectedPeriod]);

  const hasIncomeInMonthly = useMemo(
    () => !filters.onlyExpense && monthlyData.some((d) => d.income > 0),
    [filters.onlyExpense, monthlyData]
  );

  const handleMonthClick = (month: string) => {
    if (!onSelectPeriod) return;
    const target = `MONTH:${month}`;
    onSelectPeriod(selectedPeriod === target ? 'ALL' : target);
  };

  // 大項目クリックハンドラ（トグル）
  const handleCategoryClick = (categoryName: string) => {
    if (isFilteringCategory) {
      // 中項目表示中の場合、クリックされた中項目名でキーワード検索、または大項目選択を解除
      // ここでは大項目解除を行う
      onFiltersChange({ ...filters, selectedMajorCategory: 'ALL' });
    } else {
      if (filters.selectedMajorCategory === categoryName) {
        onFiltersChange({ ...filters, selectedMajorCategory: 'ALL' });
      } else {
        onFiltersChange({ ...filters, selectedMajorCategory: categoryName });
      }
    }
  };

  // フラグクリックハンドラ（トグル）
  const handleFlagClick = (flagName: string) => {
    if (filters.selectedFlag === flagName) {
      onFiltersChange({ ...filters, selectedFlag: 'ALL' });
    } else {
      onFiltersChange({ ...filters, selectedFlag: flagName });
    }
  };

  // 支出が0件の場合のメッセージ表示
  const hasNoData =
    viewType === 'category'
      ? categoryExpenses.length === 0
      : viewType === 'flag'
      ? flagData.length === 0
      : monthlyData.length === 0;

  return (
    <div className="bg-white p-4 sm:p-5 rounded-2xl border border-slate-200/80 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-slate-800">
              {viewType === 'category'
                ? isFilteringCategory
                  ? `支出の内訳・分析（${filters.selectedMajorCategory} の中項目別）`
                  : '支出の内訳・分析（大項目別）'
                : viewType === 'flag'
                ? isFilteringCategory
                  ? `フラグ別内訳（${filters.selectedMajorCategory}）`
                  : 'フラグ別内訳'
                : selectedPeriod.startsWith('YEAR:')
                ? `月次収支推移（${selectedPeriod.replace('YEAR:', '')}年）`
                : '月次収支推移'}
            </h3>

            {/* 大項目選択中に「すべての大項目に戻る」ボタン */}
            {viewType === 'category' && isFilteringCategory && (
              <button
                type="button"
                onClick={() => onFiltersChange({ ...filters, selectedMajorCategory: 'ALL' })}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-semibold text-indigo-700 bg-indigo-50 hover:bg-indigo-100 rounded-md border border-indigo-200 transition-colors cursor-pointer"
                title="大項目一覧に戻る"
              >
                <ArrowLeft className="w-3 h-3" />
                すべての大項目を表示
              </button>
            )}

            {/* 選択中フィルターバッジ */}
            {(isFilteringCategory || isFilteringFlag) && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-100 text-indigo-800 animate-fadeIn">
                <Filter className="w-3 h-3" />
                {isFilteringCategory ? `大項目: ${filters.selectedMajorCategory}` : ''}
                {isFilteringCategory && isFilteringFlag ? ' / ' : ''}
                {isFilteringFlag ? `フラグ: ${filters.selectedFlag}` : ''}
                <button
                  type="button"
                  onClick={() =>
                    onFiltersChange({
                      ...filters,
                      selectedMajorCategory: 'ALL',
                      selectedFlag: 'ALL',
                    })
                  }
                  className="ml-1 hover:text-indigo-950 cursor-pointer"
                  title="絞り込み解除"
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-0.5">
            {viewType === 'monthly'
              ? '月をクリックすると対象期間をその月に切り替えます（現在の絞込条件も反映）'
              : isFilteringCategory && viewType === 'category'
              ? `${filters.selectedMajorCategory} の中項目別の詳細内訳を表示しています`
              : '項目をクリックすると、そのカテゴリやフラグでテーブルを即座に絞り込みます'}
          </p>
        </div>

        <div className="flex items-center bg-slate-100 p-1 rounded-lg">
          <button
            type="button"
            onClick={() => setViewType('category')}
            className={`flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-all cursor-pointer ${
              viewType === 'category'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <PieIcon className="w-3.5 h-3.5" />
            {isFilteringCategory ? '中項目別' : '大項目別'}
          </button>
          <button
            type="button"
            onClick={() => setViewType('flag')}
            className={`flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-all cursor-pointer ${
              viewType === 'flag'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <BarChart3 className="w-3.5 h-3.5" />
            フラグ別
          </button>
          <button
            type="button"
            onClick={() => setViewType('monthly')}
            className={`flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-all cursor-pointer ${
              viewType === 'monthly'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-500 hover:text-slate-800'
            }`}
          >
            <TrendingUp className="w-3.5 h-3.5" />
            月次推移
          </button>
        </div>
      </div>

      {hasNoData ? (
        <div className="py-12 flex flex-col items-center justify-center text-slate-400 space-y-2">
          <AlertCircle className="w-8 h-8 text-slate-300" />
          <p className="text-xs">条件に一致するデータがありません</p>
          <p className="text-[11px] text-slate-400">フィルター条件を変更するか解除してください</p>
        </div>
      ) : viewType === 'monthly' ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-8 h-60">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={monthlyData}
                margin={{ top: 10, right: 16, left: 4, bottom: 5 }}
                onClick={(e) => {
                  const payload = e?.activePayload?.[0]?.payload;
                  if (payload?.month) {
                    handleMonthClick(payload.month);
                  }
                }}
                className="cursor-pointer"
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis
                  tick={{ fontSize: 11 }}
                  width={56}
                  tickFormatter={(v) =>
                    Math.abs(v) >= 10000 ? `${Math.round(v / 10000)}万` : `¥${v}`
                  }
                />
                <Tooltip
                  labelFormatter={(_, payload) => payload?.[0]?.payload?.fullLabel || ''}
                  formatter={(value: any, name: any) => [
                    `¥${Number(value || 0).toLocaleString()}`,
                    name === 'expense' ? '支出' : '収入',
                  ]}
                />
                {hasIncomeInMonthly && (
                  <Legend
                    formatter={(value) => (value === 'expense' ? '支出' : '収入')}
                    wrapperStyle={{ fontSize: '11px' }}
                  />
                )}
                {hasIncomeInMonthly && (
                  <Bar
                    dataKey="income"
                    name="income"
                    fill="#10b981"
                    radius={[4, 4, 0, 0]}
                    isAnimationActive={false}
                  />
                )}
                <Bar
                  dataKey="expense"
                  name="expense"
                  fill="#f43f5e"
                  radius={[4, 4, 0, 0]}
                  isAnimationActive={false}
                >
                  {monthlyData.map((entry) => {
                    const isSelectedMonth = selectedPeriod === `MONTH:${entry.month}`;
                    return (
                      <Cell
                        key={`m-${entry.month}`}
                        fill={isSelectedMonth ? '#4f46e5' : '#f43f5e'}
                        opacity={
                          selectedPeriod.startsWith('MONTH:') && !isSelectedMonth ? 0.55 : 1
                        }
                      />
                    );
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="lg:col-span-4 space-y-1.5 max-h-60 overflow-y-auto pr-1">
            {[...monthlyData].reverse().map((item) => {
              const isSelectedMonth = selectedPeriod === `MONTH:${item.month}`;
              return (
                <div
                  key={item.month}
                  onClick={() => handleMonthClick(item.month)}
                  className={`flex items-center justify-between text-xs p-2 rounded-lg transition-all cursor-pointer border ${
                    isSelectedMonth
                      ? 'bg-indigo-50 border-indigo-300 text-indigo-950 font-semibold shadow-2xs'
                      : 'hover:bg-slate-50 border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono font-semibold text-slate-700">
                      {item.fullLabel}
                    </span>
                    {isSelectedMonth && (
                      <span className="text-[10px] px-1.5 py-0.2 bg-indigo-600 text-white rounded font-bold">
                        選択中
                      </span>
                    )}
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono font-bold text-slate-800">
                      支出 ¥{item.expense.toLocaleString()}
                    </div>
                    {hasIncomeInMonthly && (
                      <div
                        className={`text-[10px] font-mono ${
                          item.balance >= 0 ? 'text-emerald-600' : 'text-rose-600'
                        }`}
                      >
                        収支 {item.balance >= 0 ? '+' : '-'}¥
                        {Math.abs(item.balance).toLocaleString()}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-12 gap-6 items-center">
          {/* チャート */}
          <div className="md:col-span-6 h-56 flex items-center justify-center">
            <ResponsiveContainer width="100%" height="100%">
              {viewType === 'category' ? (
                <PieChart>
                  <Pie
                    data={categoryData}
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={80}
                    paddingAngle={2}
                    dataKey="value"
                    isAnimationActive={false}
                    onClick={(entry) => handleCategoryClick(entry.name)}
                    className="cursor-pointer"
                  >
                    {categoryData.map((entry, index) => {
                      const isSelected = !isFilteringCategory && filters.selectedMajorCategory === entry.name;
                      return (
                        <Cell
                          key={`cell-${index}`}
                          fill={COLORS[index % COLORS.length]}
                          stroke={isSelected ? '#6366f1' : 'none'}
                          strokeWidth={isSelected ? 3 : 0}
                          className="transition-all cursor-pointer hover:opacity-80"
                        />
                      );
                    })}
                  </Pie>
                  <Tooltip
                    formatter={(value: any) => [`¥${Number(value || 0).toLocaleString()}`, '支出']}
                  />
                </PieChart>
              ) : (
                <BarChart
                  data={flagData}
                  layout="vertical"
                  margin={{ top: 5, right: 30, left: 40, bottom: 5 }}
                  onClick={(e) => {
                    if (e && e.activePayload && e.activePayload[0]) {
                      handleFlagClick(e.activePayload[0].payload.name);
                    }
                  }}
                  className="cursor-pointer"
                >
                  <XAxis type="number" hide />
                  <YAxis dataKey="name" type="category" width={70} tick={{ fontSize: 12 }} />
                  <Tooltip
                    formatter={(value: any) => [`¥${Number(value || 0).toLocaleString()}`, '金額']}
                  />
                  <Bar dataKey="value" fill="#6366f1" radius={[0, 4, 4, 0]} isAnimationActive={false}>
                    {flagData.map((entry, index) => {
                      const isSelected = filters.selectedFlag === entry.name;
                      return (
                        <Cell
                          key={`bar-${index}`}
                          fill={COLORS[index % COLORS.length]}
                          opacity={isFilteringFlag && !isSelected ? 0.35 : 1}
                          stroke={isSelected ? '#1e1b4b' : 'none'}
                          strokeWidth={isSelected ? 2 : 0}
                          className="cursor-pointer hover:opacity-80 transition-all"
                        />
                      );
                    })}
                  </Bar>
                </BarChart>
              )}
            </ResponsiveContainer>
          </div>

          {/* リスト・凡例 */}
          <div className="md:col-span-6 space-y-1.5 max-h-56 overflow-y-auto pr-2">
            {(viewType === 'category' ? categoryData : flagData).map((item, idx) => {
              const denominator = viewType === 'category' ? totalExpense : totalFlagAmount;
              const percentage = denominator > 0 ? ((item.value / denominator) * 100).toFixed(1) : '0';
              const isSelected =
                viewType === 'category'
                  ? !isFilteringCategory && filters.selectedMajorCategory === item.name
                  : filters.selectedFlag === item.name;

              return (
                <div
                  key={item.name}
                  onClick={() =>
                    viewType === 'category' ? handleCategoryClick(item.name) : handleFlagClick(item.name)
                  }
                  className={`flex items-center justify-between text-xs p-1.5 rounded-lg transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-50 border border-indigo-300 font-semibold text-indigo-950 shadow-2xs'
                      : 'hover:bg-slate-50 border border-transparent'
                  }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <div
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: COLORS[idx % COLORS.length] }}
                    />
                    <span className="truncate">{item.name}</span>
                    {isSelected && (
                      <span className="text-[10px] px-1.5 py-0.2 bg-indigo-600 text-white rounded font-bold">
                        絞込中
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-semibold">¥{item.value.toLocaleString()}</span>
                    <span className="text-slate-400 w-10 text-right">{percentage}%</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});
