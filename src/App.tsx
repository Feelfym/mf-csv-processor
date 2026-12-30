import React, { useState, useEffect, useMemo, useRef, useCallback, useDeferredValue } from 'react';
import { MoneyForwardRecord, AppSettings, AutoRule, FilterOptions } from './types';
import {
  loadSettings,
  saveSettings,
  normalizeSettings,
  loadRules,
  saveRules,
  loadStoredData,
  saveStoredData,
  clearStoredData,
} from './utils/storage';
import { applyRulesToRecords } from './utils/rulesEngine';
import {
  exportRecordsToCsv,
  decodeCsvBuffer,
  parseMoneyForwardCsv,
  mergeAndDeduplicateRecords,
} from './utils/csvParser';
import { saveToGoogleSheetsViaGas } from './utils/gasApi';
import {
  filterRecordsByPeriod,
  getAvailablePeriods,
  getPreviousMonthPeriod,
  normalizeDateString,
} from './utils/dateUtils';
import { applyFiltersToRecords, DEFAULT_FILTERS } from './utils/filterUtils';

import { Header } from './components/Header';
import { FileUploader } from './components/FileUploader';
import { PeriodSelector } from './components/PeriodSelector';
import { SummaryCards } from './components/SummaryCards';
import { CategoryChart } from './components/CategoryChart';
import { TransactionTable } from './components/TransactionTable';
import { SettingsModal } from './components/SettingsModal';
import { RuleModal } from './components/RuleModal';
import { ShortcutHelpModal } from './components/ShortcutHelpModal';
import { ImportModal } from './components/ImportModal';
import { NotebookLmExportModal } from './components/NotebookLmExportModal';
import { AddRecordModal } from './components/AddRecordModal';
import { SplitRecordModal } from './components/SplitRecordModal';
import { CheckCircle, AlertTriangle, X } from 'lucide-react';
import { isAnyModalOpen } from './hooks/useModal';
import { useTheme } from './hooks/useTheme';
import {
  isFirebaseConfigured,
  signInWithGoogle,
  signOutGoogle,
  subscribeAuthState,
  FirebaseUser,
} from './utils/firebase';
import {
  fetchCloudMeta,
  subscribeCloudMeta,
  loadCloudData,
  saveCloudData,
  clearCloudSyncCache,
  getDeviceId,
} from './utils/cloudSync';

const LAST_CLOUD_SYNC_KEY = 'mf_processor_last_cloud_sync_at';

const getLastCloudSyncAt = (): number => {
  try {
    return Number(localStorage.getItem(LAST_CLOUD_SYNC_KEY) || '0') || 0;
  } catch {
    return 0;
  }
};

const setLastCloudSyncAt = (ts: number): void => {
  try {
    localStorage.setItem(LAST_CLOUD_SYNC_KEY, String(ts));
  } catch {
    // ignore
  }
};

/** CSV追加取り込み時にファイル名が延々と連結されないよう要約する */
const buildMergedFileName = (current: string | null, incoming: string): string => {
  const incomingClean = incoming.trim();
  if (!current || current === incomingClean) return incomingClean;
  const multiMatch = current.match(/^(.+?)\s+ほか(\d+)件$/);
  if (multiMatch) {
    return `${incomingClean} ほか${parseInt(multiMatch[2], 10) + 1}件`;
  }
  const parts = current.split(/\s+\+\s+/).filter(Boolean);
  return `${incomingClean} ほか${parts.length}件`;
};

/** 履歴の最大保持数 */
const MAX_HISTORY = 50;
/** この時間内の同一キー操作（メモ入力など）は1つの履歴にまとめる */
const COALESCE_MS = 1500;

interface HistoryEntry {
  records: MoneyForwardRecord[];
  fileName: string | null;
  label: string;
  coalesceKey?: string;
  time: number;
}

interface ToastAction {
  label: string;
  onClick: () => void;
}

export function App() {
  // 外観テーマ（ライト / ダーク / システム連動）
  const { themeMode, setThemeMode, cycleTheme } = useTheme();

  // 設定 & ルール
  const [settings, setSettings] = useState<AppSettings>(loadSettings);
  const [rules, setRules] = useState<AutoRule[]>(loadRules);

  // 明細データ
  const [records, setRecords] = useState<MoneyForwardRecord[]>([]);
  const [fileName, setFileName] = useState<string | null>(null);

  // 取り込み確認モーダル用の一時データ
  const [pendingImport, setPendingImport] = useState<{
    rawRecords: MoneyForwardRecord[];
    fileName: string;
  } | null>(null);

  // 期間フィルタ ('ALL' | 'YEAR:2026' | 'MONTH:2026-08')
  const [selectedPeriod, setSelectedPeriod] = useState<string>('ALL');

  // テーブル内フィルタ（キーワード検索、フラグ、大項目、振替非表示、支出のみ）
  const [filters, setFilters] = useState<FilterOptions>(DEFAULT_FILTERS);

  // モーダル開閉
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isRulesOpen, setIsRulesOpen] = useState(false);
  const [ruleDraft, setRuleDraft] = useState<Partial<Omit<AutoRule, 'id'>> | null>(null);
  const [isShortcutHelpOpen, setIsShortcutHelpOpen] = useState(false);
  const [isNotebookLmModalOpen, setIsNotebookLmModalOpen] = useState(false);
  const [isAddRecordOpen, setIsAddRecordOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState<MoneyForwardRecord | null>(null);
  const [splittingRecord, setSplittingRecord] = useState<MoneyForwardRecord | null>(null);

  // 通信状態・ブラウザ保存エラー状態・クラウド同期状態
  const [isSaving, setIsSaving] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [cloudUser, setCloudUser] = useState<FirebaseUser | null>(null);
  const [cloudReadyUid, setCloudReadyUid] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle');
  const [syncError, setSyncError] = useState<string | null>(null);

  const cloudUserRef = useRef<FirebaseUser | null>(null);
  cloudUserRef.current = cloudUser;
  const rulesRef = useRef(rules);
  rulesRef.current = rules;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const selectedPeriodRef = useRef(selectedPeriod);
  selectedPeriodRef.current = selectedPeriod;
  const isCloudReadyRef = useRef(false);
  const skipNextCloudPushRef = useRef(false);
  const lastCloudCheckAtRef = useRef(0);
  const cloudSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isPullingFromCloudRef = useRef(false);
  const pendingPullTimestampRef = useRef(0);

  // 初回マウントフラグ（初回ロード時の上書き保存防止）
  const isInitialMount = useRef(true);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const hiddenFileInputRef = useRef<HTMLInputElement>(null);

  // トースト通知
  const [toast, setToast] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
    action?: ToastAction;
  } | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ===== 操作履歴（元に戻す / やり直し） =====
  // 明細は常にイミュータブルに更新しているため、配列参照を積むだけで済む（メモリ負荷は小さい）
  const recordsRef = useRef(records);
  recordsRef.current = records;
  const fileNameRef = useRef(fileName);
  fileNameRef.current = fileName;
  const undoStackRef = useRef<HistoryEntry[]>([]);
  const redoStackRef = useRef<HistoryEntry[]>([]);
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false });

  const syncHistoryState = useCallback(
    () =>
      setHistoryState({
        canUndo: undoStackRef.current.length > 0,
        canRedo: redoStackRef.current.length > 0,
      }),
    []
  );

  /**
   * 履歴に積みながら明細を更新する
   * @param coalesceKey 同じキーの連続操作（メモ入力など）を1つの履歴にまとめる
   */
  const commitRecords = useCallback(
    (
      next: MoneyForwardRecord[] | ((prev: MoneyForwardRecord[]) => MoneyForwardRecord[]),
      label: string,
      options: { coalesceKey?: string; fileName?: string | null } = {}
    ) => {
      const prev = recordsRef.current;
      const nextRecords = typeof next === 'function' ? next(prev) : next;
      if (nextRecords === prev && options.fileName === undefined) return;

      const now = Date.now();
      const last = undoStackRef.current[undoStackRef.current.length - 1];
      const canCoalesce =
        options.coalesceKey !== undefined &&
        last !== undefined &&
        last.coalesceKey === options.coalesceKey &&
        now - last.time < COALESCE_MS &&
        redoStackRef.current.length === 0;

      if (canCoalesce && last) {
        last.time = now;
      } else {
        undoStackRef.current.push({
          records: prev,
          fileName: fileNameRef.current,
          label,
          coalesceKey: options.coalesceKey,
          time: now,
        });
        if (undoStackRef.current.length > MAX_HISTORY) undoStackRef.current.shift();
      }
      redoStackRef.current = [];

      recordsRef.current = nextRecords;
      setRecords(nextRecords);
      if (options.fileName !== undefined) {
        fileNameRef.current = options.fileName;
        setFileName(options.fileName);
      }
      syncHistoryState();
    },
    [syncHistoryState]
  );

  const restoreSnapshot = (entry: HistoryEntry) => {
    recordsRef.current = entry.records;
    fileNameRef.current = entry.fileName;
    setRecords(entry.records);
    setFileName(entry.fileName);
  };

  const handleUndo = () => {
    const entry = undoStackRef.current.pop();
    if (!entry) {
      showToast('info', '元に戻せる操作はありません');
      return;
    }
    redoStackRef.current.push({
      records: recordsRef.current,
      fileName: fileNameRef.current,
      label: entry.label,
      time: Date.now(),
    });
    restoreSnapshot(entry);
    syncHistoryState();
    showToast('info', `「${entry.label}」を元に戻しました`, { label: 'やり直す', onClick: handleRedo });
  };

  const handleRedo = () => {
    const entry = redoStackRef.current.pop();
    if (!entry) {
      showToast('info', 'やり直せる操作はありません');
      return;
    }
    undoStackRef.current.push({
      records: recordsRef.current,
      fileName: fileNameRef.current,
      label: entry.label,
      time: Date.now(),
    });
    restoreSnapshot(entry);
    syncHistoryState();
    showToast('info', `「${entry.label}」をやり直しました`, { label: '元に戻す', onClick: handleUndo });
  };

  /** 履歴に積んだ操作のトーストに付ける「元に戻す」ボタン */
  const undoAction: ToastAction = { label: '元に戻す', onClick: () => handleUndo() };

  // 初回ロード（設定・ルール・前回作業データの復元）
  useEffect(() => {
    setSettings(loadSettings());
    setRules(loadRules());

    const savedSession = loadStoredData();
    if (savedSession && savedSession.records && savedSession.records.length > 0) {
      recordsRef.current = savedSession.records;
      fileNameRef.current = savedSession.fileName;
      setRecords(savedSession.records);
      setFileName(savedSession.fileName);
      if (savedSession.selectedPeriod) {
        selectedPeriodRef.current = savedSession.selectedPeriod;
        setSelectedPeriod(savedSession.selectedPeriod);
      }
      // 旧バージョンで保存されていた巨大な rawCsvContent が残っている場合はスリム化して再保存
      if ('rawCsvContent' in savedSession && (savedSession as { rawCsvContent?: string }).rawCsvContent) {
        saveStoredData({
          records: savedSession.records,
          fileName: savedSession.fileName,
          selectedPeriod: savedSession.selectedPeriod,
        });
      }
      showToast('info', `前回の作業データ（${savedSession.records.length} 件）をブラウザから復元しました`);
    }
  }, []);

  // データ変更時にローカルストレージへデバウンス自動保存（タップ時のメインスレッド詰まりを防止）
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{
    records: MoneyForwardRecord[];
    fileName: string | null;
    selectedPeriod: string;
  } | null>(null);

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (!pending) return;
    pendingSaveRef.current = null;

    if (pending.records.length > 0) {
      const result = saveStoredData(pending);
      if (!result.ok) {
        setStorageError(result.message);
        showToast('error', result.message);
      } else {
        setStorageError(null);
      }
    } else {
      clearStoredData();
      setStorageError(null);
    }
  }, []);

  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }

    pendingSaveRef.current = { records, fileName, selectedPeriod };
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(flushPendingSave, 350);

    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    };
  }, [records, fileName, selectedPeriod, flushPendingSave]);

  // ===== Firebase クラウド同期 =====
  const applyLoadedCloudData = useCallback(
    (
      loaded: Awaited<ReturnType<typeof loadCloudData>>,
      options: { preserveView?: boolean } = {}
    ) => {
      if (!loaded) return;
      const hadRecords = recordsRef.current.length > 0;
      skipNextCloudPushRef.current = true;
      // 他端末の最新データを取り込んだ後は古いローカルUndo履歴で上書きしないようリセット
      undoStackRef.current = [];
      redoStackRef.current = [];
      syncHistoryState();

      recordsRef.current = loaded.records;
      fileNameRef.current = loaded.fileName;
      rulesRef.current = loaded.rules;
      const normalizedSettings = loaded.settings
        ? normalizeSettings(loaded.settings)
        : settingsRef.current;
      settingsRef.current = normalizedSettings;

      setRecords(loaded.records);
      setFileName(loaded.fileName);
      if (loaded.rules) {
        setRules(loaded.rules);
        saveRules(loaded.rules);
      }
      if (loaded.settings) {
        setSettings(normalizedSettings);
        saveSettings(normalizedSettings);
      }
      if (!options.preserveView || !hadRecords) {
        const nextPeriod = loaded.selectedPeriod || 'ALL';
        selectedPeriodRef.current = nextPeriod;
        setSelectedPeriod(nextPeriod);
      }
      setLastCloudSyncAt(loaded.updatedAt);
    },
    [syncHistoryState]
  );

  const pushToCloud = useCallback(
    async (uid: string, forceAll = false) => {
      setSyncStatus('syncing');
      setSyncError(null);
      try {
        const res = await saveCloudData(
          uid,
          {
            records: recordsRef.current,
            rules: rulesRef.current,
            settings: settingsRef.current,
            fileName: fileNameRef.current,
            selectedPeriod: selectedPeriodRef.current,
          },
          { forceAll }
        );
        setLastCloudSyncAt(res.updatedAt);
        setSyncStatus('synced');
      } catch (err: any) {
        console.error('Cloud sync save failed:', err);
        setSyncStatus('error');
        setSyncError(err?.message || 'クラウド同期に失敗しました');
      }
    },
    []
  );

  // Firebase Auth のログイン状態を監視し、ログイン時に初回同期を実行
  useEffect(() => {
    if (!isFirebaseConfigured) return;

    const unsubscribe = subscribeAuthState(async (user) => {
      setCloudUser(user);
      cloudUserRef.current = user;

      if (!user) {
        isCloudReadyRef.current = false;
        setCloudReadyUid(null);
        setSyncStatus('idle');
        setSyncError(null);
        clearCloudSyncCache();
        return;
      }

      isCloudReadyRef.current = false;
      setCloudReadyUid(null);
      setSyncStatus('syncing');
      setSyncError(null);

      try {
        const cloudMeta = await fetchCloudMeta(user.uid);
        const localRecords =
          recordsRef.current.length > 0
            ? recordsRef.current
            : loadStoredData()?.records || [];
        const lastSyncAt = getLastCloudSyncAt();
        const myDeviceId = getDeviceId();

        if (!cloudMeta || cloudMeta.recordCount === 0) {
          // クラウドが空：ローカルにデータがあれば初回アップロード
          if (localRecords.length > 0) {
            await pushToCloud(user.uid, true);
            showToast('success', `ローカルの ${localRecords.length} 件をクラウドへ初回同期しました`);
          } else {
            setSyncStatus('synced');
          }
        } else if (localRecords.length === 0) {
          // ローカルが空 & クラウドあり（2台目ログインなど）：自動でダウンロード
          const loaded = await loadCloudData(user.uid);
          if (loaded) {
            applyLoadedCloudData(loaded);
            showToast('success', `クラウドから ${loaded.records.length} 件のデータを同期しました`);
          }
          setSyncStatus('synced');
        } else if (cloudMeta.updatedAt > lastSyncAt) {
          // クラウド側に新しいデータがある
          const shouldDownload =
            lastSyncAt > 0 && cloudMeta.deviceId !== myDeviceId
              ? true
              : confirm(
                  `クラウド上にデータ（${cloudMeta.recordCount} 件）が見つかりました。\n\n` +
                    `「OK」: クラウドのデータで現在の端末（${localRecords.length} 件）を上書き\n` +
                    `「キャンセル」: 現在の端末のデータでクラウドを上書き`
                );

          if (shouldDownload) {
            const loaded = await loadCloudData(user.uid);
            if (loaded) {
              applyLoadedCloudData(loaded);
              showToast('success', `クラウドから最新データ（${loaded.records.length} 件）を同期しました`);
            }
            setSyncStatus('synced');
          } else {
            await pushToCloud(user.uid, true);
            showToast('success', `この端末のデータ（${localRecords.length} 件）でクラウドを更新しました`);
          }
        } else {
          // すでに同期済み（同一端末リロード等）：差分比較キャッシュだけ読み込んでおく
          const loaded = await loadCloudData(user.uid);
          if (loaded && loaded.updatedAt > lastSyncAt) {
            applyLoadedCloudData(loaded);
          }
          setSyncStatus('synced');
        }

        isCloudReadyRef.current = true;
        setCloudReadyUid(user.uid);
        lastCloudCheckAtRef.current = Date.now();
      } catch (err: any) {
        console.error('Initial cloud sync failed:', err);
        setSyncStatus('error');
        setSyncError(err?.message || 'クラウドとの接続に失敗しました');
        showToast('error', `クラウド同期エラー: ${err?.message || '接続に失敗しました'}`);
      }
    });

    return () => unsubscribe();
  }, [applyLoadedCloudData, pushToCloud]);

  // リアルタイム同期：meta/state の更新を監視し、別端末からの変更を即時反映
  useEffect(() => {
    if (!isFirebaseConfigured || !cloudReadyUid) return;

    let cancelled = false;

    const pullLatestFromCloud = async (uid: string) => {
      if (isPullingFromCloudRef.current) return;
      isPullingFromCloudRef.current = true;
      setSyncStatus('syncing');
      setSyncError(null);

      try {
        while (!cancelled) {
          const targetTs = pendingPullTimestampRef.current;
          const loaded = await loadCloudData(uid);
          if (cancelled) return;
          if (loaded) {
            applyLoadedCloudData(loaded, { preserveView: true });
            showToast('info', `別端末の変更（${loaded.records.length} 件）をリアルタイム同期しました`);
          }
          // ダウンロード中にさらに新しい更新が来ていればもう一度だけ取り込む
          if (
            pendingPullTimestampRef.current <= targetTs ||
            (loaded && pendingPullTimestampRef.current <= loaded.updatedAt)
          ) {
            break;
          }
        }
        if (!cancelled) {
          setSyncStatus('synced');
        }
      } catch (err: any) {
        if (!cancelled) {
          console.error('Realtime cloud pull failed:', err);
          setSyncStatus('error');
          setSyncError(err?.message || 'リアルタイム同期に失敗しました');
        }
      } finally {
        isPullingFromCloudRef.current = false;
      }
    };

    const unsubscribe = subscribeCloudMeta(
      cloudReadyUid,
      (meta) => {
        if (cancelled) return;
        if (!meta || meta.deviceId === getDeviceId()) return;
        if (meta.updatedAt <= getLastCloudSyncAt()) return;
        // この端末で送信待ちの編集がある場合は上書き衝突を避ける
        if (cloudSaveTimerRef.current) return;

        pendingPullTimestampRef.current = Math.max(
          pendingPullTimestampRef.current,
          meta.updatedAt
        );
        pullLatestFromCloud(cloudReadyUid);
      },
      (err) => {
        console.warn('Realtime cloud meta subscription error:', err);
      }
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [cloudReadyUid, applyLoadedCloudData]);

  // ログイン中のデータ変更を 1.5 秒デバウンスで自動差分保存
  // ※ selectedPeriod の閲覧切替だけでは書き込み・他端末通知を発生させない
  useEffect(() => {
    const user = cloudUserRef.current;
    if (!user || !isCloudReadyRef.current) return;

    if (skipNextCloudPushRef.current) {
      skipNextCloudPushRef.current = false;
      return;
    }

    if (cloudSaveTimerRef.current) clearTimeout(cloudSaveTimerRef.current);
    cloudSaveTimerRef.current = setTimeout(() => {
      cloudSaveTimerRef.current = null;
      const currentUser = cloudUserRef.current;
      if (currentUser && isCloudReadyRef.current) {
        pushToCloud(currentUser.uid, false);
      }
    }, 1500);

    return () => {
      if (cloudSaveTimerRef.current) {
        clearTimeout(cloudSaveTimerRef.current);
        cloudSaveTimerRef.current = null;
      }
    };
  }, [records, rules, settings, fileName, pushToCloud]);

  // タブ復帰時に別端末からの更新がないか軽量チェック（1 Read）＋ 非表示時に未送信分を即時保存
  useEffect(() => {
    if (!isFirebaseConfigured) return;

    const handleVisibilityCloud = async () => {
      const user = cloudUserRef.current;
      if (!user || !isCloudReadyRef.current) return;

      if (document.visibilityState === 'hidden') {
        if (cloudSaveTimerRef.current) {
          clearTimeout(cloudSaveTimerRef.current);
          cloudSaveTimerRef.current = null;
          pushToCloud(user.uid, false);
        }
        return;
      }

      if (document.visibilityState === 'visible') {
        if (isPullingFromCloudRef.current || cloudSaveTimerRef.current) return;
        if (Date.now() - lastCloudCheckAtRef.current < 10000) return;
        lastCloudCheckAtRef.current = Date.now();
        try {
          const meta = await fetchCloudMeta(user.uid);
          if (
            meta &&
            meta.updatedAt > getLastCloudSyncAt() &&
            meta.deviceId !== getDeviceId() &&
            !isPullingFromCloudRef.current
          ) {
            isPullingFromCloudRef.current = true;
            setSyncStatus('syncing');
            try {
              const loaded = await loadCloudData(user.uid);
              if (loaded) {
                applyLoadedCloudData(loaded, { preserveView: true });
                showToast('info', `別端末の変更（${loaded.records.length} 件）を自動同期しました`);
              }
              setSyncStatus('synced');
            } finally {
              isPullingFromCloudRef.current = false;
            }
          }
        } catch (err) {
          console.warn('Background cloud check failed:', err);
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityCloud);
    return () => document.removeEventListener('visibilitychange', handleVisibilityCloud);
  }, [applyLoadedCloudData, pushToCloud]);

  const handleGoogleLogin = async () => {
    try {
      await signInWithGoogle();
    } catch (err: any) {
      if (err?.code === 'auth/popup-closed-by-user') return;
      showToast('error', `Googleログインに失敗しました: ${err?.message || err}`);
    }
  };

  const handleGoogleLogout = async () => {
    try {
      if (cloudSaveTimerRef.current && cloudUserRef.current) {
        clearTimeout(cloudSaveTimerRef.current);
        cloudSaveTimerRef.current = null;
        await pushToCloud(cloudUserRef.current.uid, false);
      }
      await signOutGoogle();
      showToast('info', 'ログアウトしました（この端末のデータはそのまま残ります）');
    } catch (err: any) {
      showToast('error', `ログアウトに失敗しました: ${err?.message || err}`);
    }
  };

  const handleManualSync = async () => {
    const user = cloudUserRef.current;
    if (!user) return;
    setSyncStatus('syncing');
    setSyncError(null);
    try {
      // 未送信のローカル変更がある場合は優先してクラウドへ反映する
      if (cloudSaveTimerRef.current) {
        clearTimeout(cloudSaveTimerRef.current);
        cloudSaveTimerRef.current = null;
        await pushToCloud(user.uid, false);
        showToast('success', 'この端末の変更をクラウドへ同期しました');
        return;
      }

      const meta = await fetchCloudMeta(user.uid);
      if (meta && meta.updatedAt > getLastCloudSyncAt() && meta.deviceId !== getDeviceId()) {
        const loaded = await loadCloudData(user.uid);
        if (loaded) {
          applyLoadedCloudData(loaded, { preserveView: true });
          showToast('success', `クラウドの最新データ（${loaded.records.length} 件）を取得しました`);
        }
        setSyncStatus('synced');
      } else {
        await pushToCloud(user.uid, false);
        showToast('success', 'クラウドと同期しました');
      }
    } catch (err: any) {
      setSyncStatus('error');
      setSyncError(err?.message || '同期に失敗しました');
      showToast('error', `同期に失敗しました: ${err?.message || err}`);
    }
  };

  // タブを閉じる・バックグラウンド移行時に未保存分を即時フラッシュ
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') flushPendingSave();
    };
    window.addEventListener('pagehide', flushPendingSave);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('pagehide', flushPendingSave);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [flushPendingSave]);

  // グローバルショートカット ([ / ] で月移動, ? でヘルプ, Cmd+Z で元に戻す)
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      // モーダル表示中はモーダル側（ESC等）に任せる
      if (isAnyModalOpen()) return;

      const activeEl = document.activeElement as HTMLElement | null;

      // 元に戻す / やり直し（テキスト入力中はブラウザ標準の入力Undoを優先）
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        const key = e.key.toLowerCase();
        const isTextEditing =
          activeEl?.tagName === 'TEXTAREA' ||
          (activeEl instanceof HTMLInputElement &&
            !['checkbox', 'radio', 'button', 'file'].includes(activeEl.type));
        if (!isTextEditing && (key === 'z' || key === 'y')) {
          e.preventDefault();
          if (key === 'y' || e.shiftKey) {
            handleRedo();
          } else {
            handleUndo();
          }
          return;
        }
      }

      const isInputActive =
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'SELECT' ||
        activeEl?.tagName === 'TEXTAREA';

      if (isInputActive) return;

      // ? でヘルプ
      if (e.key === '?') {
        e.preventDefault();
        setIsShortcutHelpOpen((prev) => !prev);
        return;
      }

      // [ / ] で前月 / 翌月 切り替え
      if (records.length > 0) {
        const periodOptions = getAvailablePeriods(records);
        const monthOptions = periodOptions.filter((opt) => opt.value.startsWith('MONTH:'));
        if (monthOptions.length > 1) {
          const currentIndex = monthOptions.findIndex((opt) => opt.value === selectedPeriod);
          if (e.key === '[') {
            e.preventDefault();
            if (currentIndex < monthOptions.length - 1) {
              setSelectedPeriod(monthOptions[currentIndex + 1].value);
            } else if (currentIndex === -1) {
              setSelectedPeriod(monthOptions[0].value);
            }
          } else if (e.key === ']') {
            e.preventDefault();
            if (currentIndex > 0) {
              setSelectedPeriod(monthOptions[currentIndex - 1].value);
            }
          }
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [records, selectedPeriod]);

  const dismissToast = () => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
  };

  const showToast = (
    type: 'success' | 'error' | 'info',
    message: string,
    action?: ToastAction
  ) => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ type, message, action });
    const duration = type === 'error' ? 4500 : action ? 3000 : 2000;
    toastTimerRef.current = setTimeout(() => setToast(null), duration);
  };

  // CSVファイル解析ハンドラ（FileUploader または Headerの追加ボタンから）
  const handleDataLoaded = (
    loadedRecords: MoneyForwardRecord[],
    uploadedFileName: string,
    _rawCsv?: string
  ) => {
    setPendingImport({
      rawRecords: loadedRecords,
      fileName: uploadedFileName,
    });
  };

  // 取り込みモーダルで確定した時の処理
  const handleConfirmImport = (
    selectedRecords: MoneyForwardRecord[],
    mode: 'replace' | 'append'
  ) => {
    if (!pendingImport) return;

    if (mode === 'replace' || records.length === 0) {
      // 1. 新規置き換えモード
      const { updatedRecords, modifiedCount } = applyRulesToRecords(selectedRecords, rules, false);
      commitRecords(updatedRecords, 'CSVの読み込み', { fileName: pendingImport.fileName });
      setSelectedPeriod('ALL');
      setFilters(DEFAULT_FILTERS);

      if (modifiedCount > 0) {
        showToast('success', `${selectedRecords.length} 件を読込、${modifiedCount} 件に自動フラグを付与しました`, undoAction);
      } else {
        showToast('success', `${selectedRecords.length} 件の明細を読み込みました`, undoAction);
      }
    } else {
      // 2. 既存データに追加モード（重複排除付き）
      const { updatedRecords: incomingWithRules } = applyRulesToRecords(selectedRecords, rules, false);
      const { mergedRecords, addedCount, duplicateCount } = mergeAndDeduplicateRecords(
        records,
        incomingWithRules
      );

      commitRecords(mergedRecords, 'CSVの追加取り込み', {
        fileName: buildMergedFileName(fileName, pendingImport.fileName),
      });

      showToast(
        'success',
        `${addedCount} 件の明細を新たに追加しました${
          duplicateCount > 0 ? ` (${duplicateCount} 件の重複を自動スキップ)` : ''
        }`,
        undoAction
      );
    }

    setPendingImport(null);
  };

  // 全データ一括バックアップからの完全復元ハンドラ
  const handleRestoreFullBackup = (backupData: {
    records: MoneyForwardRecord[];
    rules: AutoRule[];
    settings: AppSettings;
    fileName: string | null;
    selectedPeriod: string;
  }) => {
    const normalizedSettings = normalizeSettings(backupData.settings);
    const safePeriod =
      backupData.selectedPeriod &&
      /^(ALL|YEAR:\d{4}|MONTH:\d{4}-(0[1-9]|1[0-2]))$/.test(backupData.selectedPeriod)
        ? backupData.selectedPeriod
        : 'ALL';

    commitRecords(backupData.records, 'バックアップからの復元', { fileName: backupData.fileName });
    setRules(backupData.rules);
    setSettings(normalizedSettings);
    setSelectedPeriod(safePeriod);
    setFilters(DEFAULT_FILTERS);

    // ストレージにも即時反映
    const saveResult = saveStoredData({
      records: backupData.records,
      fileName: backupData.fileName,
      selectedPeriod: safePeriod,
    });
    saveRules(backupData.rules);
    saveSettings(normalizedSettings);

    if (!saveResult.ok) {
      setStorageError(saveResult.message);
      showToast('error', `画面には復元しましたが、${saveResult.message}`);
    } else {
      setStorageError(null);
      showToast('success', `全データ（${backupData.records.length} 件の明細 + ルール + 設定）を完全復元しました！（ルール・設定は元に戻せません）`, undoAction);
    }
  };

  // 1. 期間で絞り込まれたレコード
  const periodFilteredRecords = useMemo(() => {
    return filterRecordsByPeriod(records, selectedPeriod);
  }, [records, selectedPeriod]);

  // 2. 期間 ＋ テーブル側フィルタ（検索・フラグ・大項目・支出のみ等）適用後の最終レコード
  const fullyFilteredRecords = useMemo(() => {
    return applyFiltersToRecords(periodFilteredRecords, filters);
  }, [periodFilteredRecords, filters]);

  // サマリー・グラフ用の遅延値（ボタン操作のUI応答を最優先にし、重いグラフ再計算を後追いにする）
  const deferredFilteredRecords = useDeferredValue(fullyFilteredRecords);
  const deferredPeriodRecords = useDeferredValue(periodFilteredRecords);
  const deferredAllRecords = useDeferredValue(records);

  // 前月比比較用のレコード（月選択中のみ前月データを同じフィルタ条件で集計）
  const previousMonthInfo = useMemo(() => {
    const prevPeriod = getPreviousMonthPeriod(selectedPeriod);
    if (!prevPeriod) return { records: [] as MoneyForwardRecord[], label: null as string | null };
    const prevRaw = filterRecordsByPeriod(records, prevPeriod);
    if (prevRaw.length === 0) return { records: [] as MoneyForwardRecord[], label: null as string | null };
    const filtered = applyFiltersToRecords(prevRaw, filters);
    const [, ym] = prevPeriod.split(':');
    const [, m] = ym.split('-');
    return { records: filtered, label: `${parseInt(m, 10)}月` };
  }, [records, selectedPeriod, filters]);
  const deferredPreviousMonthRecords = useDeferredValue(previousMonthInfo.records);

  // 現在の期間ラベル
  const currentPeriodLabel = useMemo(() => {
    const periodOptions = getAvailablePeriods(records);
    const found = periodOptions.find((p) => p.value === selectedPeriod);
    return found ? found.label : '全期間';
  }, [records, selectedPeriod]);

  // 明細の手動追加
  const handleAddRecord = (newRecordData: Omit<MoneyForwardRecord, 'id'>) => {
    const newRecord: MoneyForwardRecord = {
      ...newRecordData,
      id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    };

    // 自動ルール判定（独自フラグが未設定の場合のみルールを適用）
    let recordToAdd = newRecord;
    if (recordToAdd.customFlag === '未設定' && rules.length > 0) {
      const { updatedRecords } = applyRulesToRecords([recordToAdd], rules, false);
      recordToAdd = updatedRecords[0];
    }

    commitRecords(
      (prev) =>
        [recordToAdd, ...prev].sort((a, b) =>
          normalizeDateString(b.date).localeCompare(normalizeDateString(a.date))
        ),
      `明細「${recordToAdd.content}」の追加`,
      fileName ? {} : { fileName: 'manual_entry.csv' }
    );

    const sign = recordToAdd.amount < 0 ? '-' : '+';
    showToast(
      'success',
      `明細「${recordToAdd.content}」（${sign}¥${Math.abs(recordToAdd.amount).toLocaleString()}）を追加しました`,
      undoAction
    );
  };

  // 明細の全項目編集（編集モーダルから）
  const handleSaveEditedRecord = useCallback(
    (id: string, updates: Partial<MoneyForwardRecord>) => {
      const target = recordsRef.current.find((r) => r.id === id);
      if (!target) return;

      commitRecords(
        (prev) =>
          prev
            .map((r) => (r.id === id ? { ...r, ...updates } : r))
            .sort((a, b) =>
              normalizeDateString(b.date).localeCompare(normalizeDateString(a.date))
            ),
        `明細「${updates.content || target.content}」の編集`
      );
      showToast('success', `明細「${updates.content || target.content}」を更新しました`, undoAction);
    },
    [commitRecords]
  );

  // 明細の個別削除
  const handleDeleteRecord = useCallback(
    (id: string) => {
      const target = recordsRef.current.find((r) => r.id === id);
      if (!target) return;

      commitRecords(
        (prev) => prev.filter((r) => r.id !== id),
        `明細「${target.content}」の削除`
      );
      showToast('info', `明細「${target.content}」を削除しました`, undoAction);
    },
    [commitRecords]
  );

  // 明細の折半・分割
  const handleSplitRecord = useCallback(
    (originalId: string, parts: [MoneyForwardRecord, MoneyForwardRecord]) => {
      const target = recordsRef.current.find((r) => r.id === originalId);
      if (!target) return;

      commitRecords(
        (prev) => {
          const idx = prev.findIndex((r) => r.id === originalId);
          if (idx === -1) return prev;
          return [...prev.slice(0, idx), parts[0], parts[1], ...prev.slice(idx + 1)];
        },
        `明細「${target.content}」の分割`
      );

      showToast(
        'success',
        `「${target.content}」を ¥${Math.abs(parts[0].amount).toLocaleString()} / ¥${Math.abs(parts[1].amount).toLocaleString()} に分割しました`,
        undoAction
      );
    },
    [commitRecords]
  );

  // 明細行からワンクリックで自動ルール作成モーダルを開く
  const handleCreateRuleFromRecord = useCallback((record: MoneyForwardRecord) => {
    const preferredFlag =
      record.customFlag && record.customFlag !== '未設定'
        ? record.customFlag
        : settingsRef.current.customFlags.includes('清算対象')
        ? '清算対象'
        : settingsRef.current.customFlags[1] || '清算対象';

    setRuleDraft({
      targetField: 'content',
      matchType: 'contains',
      keyword: record.content,
      applyFlag: preferredFlag,
    });
    setIsRulesOpen(true);
  }, []);

  // 明細の個別更新（参照を安定化してカード/行の不要な再レンダリングを防止）
  const handleUpdateRecord = useCallback(
    (id: string, updates: Partial<MoneyForwardRecord>) => {
      const target = recordsRef.current.find((r) => r.id === id);
      if (
        target?.transfer &&
        (updates.customFlag === '清算対象' || updates.customFlag === '精算対象')
      ) {
        showToast('info', '振替レコードは清算対象に設定できません');
        return;
      }

      const label =
        'customMemo' in updates
          ? 'メモの編集'
          : 'customFlag' in updates
          ? 'フラグの変更'
          : '明細の編集';
      commitRecords(
        (prev) => prev.map((r) => (r.id === id ? { ...r, ...updates } : r)),
        label,
        // メモは1文字ごとに更新されるため、同じ行の連続入力は1つの履歴にまとめる
        'customMemo' in updates ? { coalesceKey: `memo:${id}` } : {}
      );
    },
    [commitRecords]
  );

  // 一括フラグ更新（振替レコードは清算対象に設定しない）
  const handleBatchUpdateFlag = (selectedIds: string[], newFlag: string) => {
    const idSet = new Set(selectedIds);
    const isSettlementFlag = newFlag === '清算対象' || newFlag === '精算対象';
    let skippedTransfers = 0;
    let updatedCount = 0;

    commitRecords(
      (prev) =>
        prev.map((r) => {
          if (!idSet.has(r.id)) return r;
          if (isSettlementFlag && r.transfer) {
            skippedTransfers++;
            return r;
          }
          updatedCount++;
          return { ...r, customFlag: newFlag };
        }),
      `${selectedIds.length} 件のフラグ変更`
    );

    const label = newFlag === '除外' ? '対象外（除外）' : newFlag;
    if (updatedCount === 0 && skippedTransfers > 0) {
      showToast('info', '振替レコードは清算対象に設定できません');
    } else if (skippedTransfers > 0) {
      showToast(
        'success',
        `${updatedCount} 件を「${label}」に変更しました（振替 ${skippedTransfers} 件はスキップ）`,
        undoAction
      );
    } else {
      showToast('success', `${updatedCount} 件を「${label}」に変更しました`, undoAction);
    }
  };

  // 選択中/表示中の「清算対象」を一括で「清算済み」に変更
  const handleMarkAsSettled = (_count?: number, sum?: number) => {
    const targetRecords = fullyFilteredRecords.filter(
      (r) => !r.transfer && (r.customFlag === '清算対象' || r.customFlag === '精算対象')
    );

    if (targetRecords.length === 0) {
      showToast('info', '清算対象の明細がありません');
      return;
    }

    const targetIds = new Set(targetRecords.map((r) => r.id));
    const totalAmount =
      sum ??
      targetRecords.reduce(
        (acc, r) => acc + (r.amount < 0 ? Math.abs(r.amount) : -r.amount),
        0
      );

    const periodText = selectedPeriod !== 'ALL' ? `${currentPeriodLabel}の` : '表示中の';
    if (
      !confirm(
        `【清算完了の確認】\n\n・対象件数: ${targetRecords.length} 件\n・対象金額（実質純額）: ¥${totalAmount.toLocaleString()}\n\n${periodText}「清算対象」データをすべて「清算済み」に変更しますか？\n※当月分の清算を完了とし、次回集計から除外します。`
      )
    ) {
      return;
    }

    commitRecords(
      (prev) => prev.map((r) => (targetIds.has(r.id) ? { ...r, customFlag: '清算済み' } : r)),
      `${targetRecords.length} 件の清算済み変更`
    );

    showToast('success', `${targetRecords.length} 件の明細を「清算済み」に変更しました！`, undoAction);
  };

  // 選択中の期間（月/年）を一括削除
  const handleDeletePeriod = (period: string, label: string, count: number) => {
    if (!confirm(`【確認】\n${label} のデータ（${count} 件）を一括削除してもよろしいですか？\n※削除後に Cmd+Z（Ctrl+Z）で元に戻せます。`)) {
      return;
    }

    let remainingRecords: MoneyForwardRecord[] = [];
    if (period.startsWith('MONTH:')) {
      const targetMonth = period.replace('MONTH:', '');
      remainingRecords = records.filter((r) => {
        const match = r.date.match(/^(\d{4})[/-](\d{1,2})/);
        if (!match) return true;
        const ym = `${match[1]}-${match[2].padStart(2, '0')}`;
        return ym !== targetMonth;
      });
    } else if (period.startsWith('YEAR:')) {
      const targetYear = period.replace('YEAR:', '');
      remainingRecords = records.filter((r) => {
        const match = r.date.match(/^(\d{4})/);
        if (!match) return true;
        return match[1] !== targetYear;
      });
    }

    commitRecords(remainingRecords, `${label} のデータ削除`);
    setSelectedPeriod('ALL');
    showToast(
      'info',
      `${label} のデータ（${count} 件）を削除しました（残り: ${remainingRecords.length} 件）`,
      undoAction
    );
  };

  // ルール適用（モーダルから）
  const handleApplyRules = (rulesToApply: AutoRule[], overwriteExisting: boolean) => {
    const { updatedRecords, modifiedCount } = applyRulesToRecords(
      records,
      rulesToApply,
      overwriteExisting
    );
    commitRecords(updatedRecords, 'ルールの適用');
    showToast('success', `${modifiedCount} 件の明細にルールを適用しました`, undoAction);
  };

  // 設定保存
  const handleSaveSettings = (newSettings: AppSettings) => {
    setSettings(newSettings);
    const saved = saveSettings(newSettings);
    if (saved) {
      showToast('success', '設定を保存しました');
    } else {
      showToast('error', 'ブラウザ容量不足のため設定の保存に失敗しました');
    }
  };

  // ルール保存
  const handleSaveRules = (newRules: AutoRule[]) => {
    setRules(newRules);
    if (!saveRules(newRules)) {
      showToast('error', 'ブラウザ容量不足のためルールの保存に失敗しました');
    }
  };

  // CSVエクスポート（現在絞り込まれている状態を出力）
  const handleExportCsv = () => {
    if (fullyFilteredRecords.length === 0) return;
    const periodSuffix = selectedPeriod !== 'ALL' ? `_${selectedPeriod.replace(':', '_')}` : '';
    const baseName = fileName
      ? fileName
          .replace(/\s+ほか\d+件$/, '')
          .split(/\s+\+\s+/)[0]
          .replace(/\.csv$/i, '')
          .trim()
      : '';
    const outName = baseName
      ? `${baseName}${periodSuffix}_processed.csv`
      : `mf_processed${periodSuffix}_${new Date().toISOString().slice(0, 10)}.csv`;
    exportRecordsToCsv(fullyFilteredRecords, outName);
    showToast('success', `${fullyFilteredRecords.length} 件のCSVファイルをダウンロードしました`);
  };

  // Googleスプレッドシートへ保存
  const handleSaveToGas = async () => {
    if (!settings.gasWebAppUrl) {
      setIsSettingsOpen(true);
      showToast('error', '右上の設定アイコンからGAS WebアプリURLを登録してください');
      return;
    }

    if (fullyFilteredRecords.length === 0) {
      showToast('error', '保存するデータがありません');
      return;
    }

    setIsSaving(true);
    try {
      const result = await saveToGoogleSheetsViaGas({
        gasWebAppUrl: settings.gasWebAppUrl,
        googleDriveFolderId: settings.googleDriveFolderId,
        records: fullyFilteredRecords,
        fileName: fileName || undefined,
      });

      if (result.success) {
        showToast('success', `スプレッドシートに ${result.count ?? fullyFilteredRecords.length} 件のデータを保存しました！`);
      } else {
        showToast('error', result.message || '保存に失敗しました');
      }
    } catch (err: any) {
      showToast('error', `エラー: ${err.message || err}`);
    } finally {
      setIsSaving(false);
    }
  };

  // リセット
  const handleReset = () => {
    if (confirm('現在の編集内容をクリアして最初からやり直しますか？\n※クリア後に Cmd+Z（Ctrl+Z）で元に戻せます。')) {
      commitRecords([], 'データのクリア', { fileName: null });
      setSelectedPeriod('ALL');
      setFilters(DEFAULT_FILTERS);
      clearStoredData();
      showToast('info', '作業データをクリアしました', undoAction);
    }
  };

  // ヘッダーからの追加ファイル選択ハンドラ（複数CSV一括対応）
  const handleHeaderFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    if (files.length === 0) return;
    try {
      let merged: MoneyForwardRecord[] = [];
      let lastDecoded = '';

      for (const file of files) {
        const buffer = await file.arrayBuffer();
        const decoded = decodeCsvBuffer(buffer);
        lastDecoded = decoded;
        const parsed = parseMoneyForwardCsv(decoded);
        if (merged.length === 0) {
          merged = parsed;
        } else if (parsed.length > 0) {
          merged = mergeAndDeduplicateRecords(merged, parsed).mergedRecords;
        }
      }

      if (merged.length === 0) {
        showToast('error', 'CSVから明細データを取得できませんでした');
        return;
      }

      const displayFileName =
        files.length === 1 ? files[0].name : `${files[0].name} ほか${files.length - 1}件`;
      handleDataLoaded(merged, displayFileName, lastDecoded);
    } catch (err: any) {
      showToast('error', `CSVの読み込みに失敗しました: ${err.message}`);
    } finally {
      if (hiddenFileInputRef.current) hiddenFileInputRef.current.value = '';
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* 隠しファイル入力（ヘッダーからのCSV追加取込用・複数ファイル対応） */}
      <input
        ref={hiddenFileInputRef}
        type="file"
        accept=".csv,text/csv"
        multiple
        onChange={handleHeaderFileInputChange}
        className="hidden"
      />

      {/* ヘッダー */}
      <Header
        fileName={fileName}
        recordCount={records.length}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenRules={() => setIsRulesOpen(true)}
        onExportCsv={handleExportCsv}
        onSaveToGas={handleSaveToGas}
        onReset={handleReset}
        onOpenImportCsv={() => hiddenFileInputRef.current?.click()}
        onOpenNotebookLmExport={() => setIsNotebookLmModalOpen(true)}
        onOpenAddRecord={() => setIsAddRecordOpen(true)}
        isSaving={isSaving}
        hasGasUrl={Boolean(settings.gasWebAppUrl)}
        storageError={storageError}
        onUndo={handleUndo}
        onRedo={handleRedo}
        canUndo={historyState.canUndo}
        canRedo={historyState.canRedo}
        isCloudEnabled={isFirebaseConfigured}
        cloudUser={
          cloudUser
            ? {
                displayName: cloudUser.displayName,
                email: cloudUser.email,
                photoURL: cloudUser.photoURL,
              }
            : null
        }
        syncStatus={syncStatus}
        syncError={syncError}
        onGoogleLogin={handleGoogleLogin}
        onGoogleLogout={handleGoogleLogout}
        onManualSync={handleManualSync}
        themeMode={themeMode}
        onSetThemeMode={setThemeMode}
        onCycleTheme={cycleTheme}
      />

      {/* ブラウザ保存失敗時の警告バナー */}
      {storageError && (
        <div className="bg-rose-50 border-b border-rose-200 px-4 py-2.5">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-rose-800">
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{storageError}</span>
            </div>
            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className="px-3 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-lg transition-colors cursor-pointer shrink-0"
            >
              バックアップ画面を開く
            </button>
          </div>
        </div>
      )}

      {/* メインコンテンツ */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 py-4 sm:py-6 space-y-4 sm:space-y-6">
        {records.length === 0 ? (
          <FileUploader
            onDataLoaded={handleDataLoaded}
            onRestoreBackup={handleRestoreFullBackup}
            isCloudEnabled={isFirebaseConfigured}
            isLoggedIn={Boolean(cloudUser)}
            onGoogleLogin={handleGoogleLogin}
          />
        ) : (
          <div className="space-y-6 animate-fadeIn">
            {/* 年月・期間セレクター */}
            <PeriodSelector
              records={records}
              selectedPeriod={selectedPeriod}
              onSelectPeriod={setSelectedPeriod}
              filteredCount={fullyFilteredRecords.length}
              onDeletePeriod={handleDeletePeriod}
            />

            {/* サマリーカード（現在のフィルタ状態に連動・前月比表示対応） */}
            <SummaryCards
              records={deferredFilteredRecords}
              previousRecords={deferredPreviousMonthRecords}
              previousPeriodLabel={previousMonthInfo.label}
              customFlags={settings.customFlags}
              onMarkAsSettled={handleMarkAsSettled}
            />

            {/* カテゴリ・フラグ・月次推移分析チャート */}
            <CategoryChart
              records={deferredFilteredRecords}
              allPeriodRecords={deferredPeriodRecords}
              allRecords={deferredAllRecords}
              selectedPeriod={selectedPeriod}
              onSelectPeriod={setSelectedPeriod}
              filters={filters}
              onFiltersChange={setFilters}
            />

            {/* メイン明細テーブル */}
            <TransactionTable
              records={fullyFilteredRecords}
              allPeriodRecords={periodFilteredRecords}
              filters={filters}
              onFiltersChange={setFilters}
              customFlags={settings.customFlags}
              onUpdateRecord={handleUpdateRecord}
              onEditRecord={setEditingRecord}
              onSplitRecord={setSplittingRecord}
              onCreateRuleFromRecord={handleCreateRuleFromRecord}
              onBatchUpdateFlag={handleBatchUpdateFlag}
              onOpenShortcutHelp={() => setIsShortcutHelpOpen(true)}
              onOpenAddRecord={() => {
                setEditingRecord(null);
                setIsAddRecordOpen(true);
              }}
              searchRef={searchInputRef}
            />
          </div>
        )}
      </main>

      {/* モーダル群 */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onSaveSettings={handleSaveSettings}
        currentRecords={records}
        currentRules={rules}
        currentFileName={fileName}
        currentSelectedPeriod={selectedPeriod}
        onRestoreFullBackup={handleRestoreFullBackup}
      />

      <RuleModal
        isOpen={isRulesOpen}
        onClose={() => {
          setIsRulesOpen(false);
          setRuleDraft(null);
        }}
        rules={rules}
        records={records}
        initialDraft={ruleDraft}
        customFlags={settings.customFlags}
        onSaveRules={handleSaveRules}
        onApplyRules={handleApplyRules}
      />

      <ShortcutHelpModal
        isOpen={isShortcutHelpOpen}
        onClose={() => setIsShortcutHelpOpen(false)}
      />

      {/* CSV取り込み設定モーダル（月選択 & 重複排除追加） */}
      {pendingImport && (
        <ImportModal
          isOpen={Boolean(pendingImport)}
          onClose={() => setPendingImport(null)}
          rawRecords={pendingImport.rawRecords}
          fileName={pendingImport.fileName}
          existingCount={records.length}
          onConfirmImport={handleConfirmImport}
        />
      )}

      {/* NotebookLM用レポート搬出モーダル */}
      {isNotebookLmModalOpen && (
        <NotebookLmExportModal
          isOpen={isNotebookLmModalOpen}
          onClose={() => setIsNotebookLmModalOpen(false)}
          records={fullyFilteredRecords}
          periodLabel={currentPeriodLabel}
          customFlags={settings.customFlags}
          notebookLmUrl={settings.notebookLmUrl}
          onOpenSettings={() => {
            setIsNotebookLmModalOpen(false);
            setIsSettingsOpen(true);
          }}
          onMarkAsSettled={handleMarkAsSettled}
        />
      )}

      {/* 明細手動追加 / 編集モーダル */}
      <AddRecordModal
        isOpen={isAddRecordOpen || Boolean(editingRecord)}
        onClose={() => {
          setIsAddRecordOpen(false);
          setEditingRecord(null);
        }}
        onAddRecord={handleAddRecord}
        editingRecord={editingRecord}
        onUpdateFullRecord={handleSaveEditedRecord}
        onDeleteRecord={handleDeleteRecord}
        customFlags={settings.customFlags}
        existingRecords={records}
        currentPeriod={selectedPeriod}
      />

      {/* 明細折半・分割モーダル */}
      <SplitRecordModal
        isOpen={Boolean(splittingRecord)}
        onClose={() => setSplittingRecord(null)}
        record={splittingRecord}
        customFlags={settings.customFlags}
        onSplitRecord={handleSplitRecord}
      />

      {/* トースト通知（スマホは下部ボタンを隠さないようヘッダー直下、PCは右下に表示） */}
      {toast && (
        <div className="fixed top-16 left-3 right-3 sm:top-auto sm:left-auto sm:bottom-6 sm:right-6 z-50 animate-slideUp">
          <div
            className={`flex items-center justify-between sm:justify-start gap-2 px-3.5 py-2.5 rounded-xl shadow-lg text-xs font-medium border ${
              toast.type === 'success'
                ? 'bg-emerald-900/95 text-white border-emerald-800'
                : toast.type === 'error'
                ? 'bg-rose-900/95 text-white border-rose-800'
                : 'bg-slate-900/95 text-white border-slate-800'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {toast.type === 'success' ? (
                <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : toast.type === 'error' ? (
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              ) : null}
              <span className="leading-snug">{toast.message}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {toast.action && (
                <button
                  type="button"
                  onClick={() => {
                    const action = toast.action;
                    dismissToast();
                    action?.onClick();
                  }}
                  className="px-2.5 py-1 rounded-lg bg-white/15 hover:bg-white/25 font-bold text-white transition-colors cursor-pointer whitespace-nowrap"
                >
                  {toast.action.label}
                </button>
              )}
              <button
                type="button"
                onClick={dismissToast}
                className="p-1 text-white/60 hover:text-white rounded-md hover:bg-white/10 transition-colors cursor-pointer"
                aria-label="通知を閉じる"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
