import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  User
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  onSnapshot,
  serverTimestamp,
  Unsubscribe
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write'
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email
        })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration (client is offline).');
    }
  }
}

void testConnection();

export interface ChapterProgressEntry {
  status: 'unstudied' | 'unknown' | 'known';
  studied: string | null;
  revDate: string | null;
  stars: number;
  acc: number | null;
}

export interface DailyScoreEntry {
  score: number | null;
  goal: number;
}

export interface MockEntry {
  id: string;
  name: string;
  date: string;
  goal: number;
  score: number | null;
  leakTag: string;
}

export interface AppStateLike {
  simDate: string;
  activeView: string;
  learnMode?: string;
  studyPath?: string;
  testsPerWeek?: number;
  baselineConfigured?: boolean;
  prefsLockedUntil?: string;
  chapters: Array<{
    id: number;
    status: 'unstudied' | 'unknown' | 'known';
    studied: string | null;
    revDate: string | null;
    stars: number;
    acc: number | null;
  }>;
  dailyScores: Array<{ date: string; score: number | null; goal: number }>;
  mocks: MockEntry[];
  chapterNotes: Record<string, string>;
  actualMinsByDate: Record<string, number>;
  floorDoneByDate: Record<string, Record<string, boolean>>;
  execLogByDate: Record<
    string,
    Array<{ time: string; chapter: string; action: string; acc: number | null; note: string }>
  >;
  gcalConfig: Record<string, unknown>;
  gcalTaskOverrides: Record<string, unknown>;
  autoThink: boolean;
  apiModel: string;
  lastAiResponse: string;
}

export interface SyncCallbacks {
  onAuthReady: (user: { uid: string; email: string; displayName: string } | null) => void;
  onSyncStatus: (status: 'SYNCED' | 'SYNCING' | 'LOCAL_ONLY' | 'ERROR', detail?: string) => void;
  onRemoteState: (remoteData: Record<string, unknown> | null, exists: boolean) => void;
  getCurrentAppState: () => AppStateLike;
}

const VALID_VIEWS = new Set(['term', 'floor', 'sched', 'matrix', 'mocks', 'ai']);
const VALID_LEARN_MODES = new Set(['offense', 'balanced', 'taper']);
const VALID_STUDY_PATHS = new Set(['high_weightage', 'basics_first']);

function clampStr(val: unknown, maxLen: number, fallback = ''): string {
  if (typeof val !== 'string') return fallback;
  return val.slice(0, maxLen);
}

function sanitizeWorkspacePayload(state: AppStateLike, uid: string) {
  const simDate =
    typeof state.simDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(state.simDate)
      ? state.simDate
      : '2026-12-01';
  const activeView = VALID_VIEWS.has(state.activeView) ? state.activeView : 'term';
  const learnMode =
    state.learnMode && VALID_LEARN_MODES.has(state.learnMode) ? state.learnMode : 'offense';
  const studyPath =
    state.studyPath && VALID_STUDY_PATHS.has(state.studyPath) ? state.studyPath : 'high_weightage';
  const rawFreq = Number(state.testsPerWeek);
  const testsPerWeek = Number.isFinite(rawFreq)
    ? Math.max(0, Math.min(7, Math.round(rawFreq)))
    : 2;
  const baselineConfigured = Boolean(state.baselineConfigured);
  const rawLock = typeof state.prefsLockedUntil === 'string' ? state.prefsLockedUntil.trim() : '';
  const prefsLockedUntil = /^\d{4}-\d{2}-\d{2}$/.test(rawLock) && simDate < rawLock ? rawLock : '';

  // Store only modified/non-default chapter progress (or up to 84 entries)
  const chapterProgress: Record<string, ChapterProgressEntry> = {};
  if (Array.isArray(state.chapters)) {
    for (const ch of state.chapters.slice(0, 84)) {
      if (
        ch.status !== 'unstudied' ||
        ch.acc !== null ||
        ch.stars > 0 ||
        ch.studied !== null ||
        ch.revDate !== null
      ) {
        chapterProgress[String(ch.id)] = {
          status:
            ch.status === 'known' || ch.status === 'unknown' ? ch.status : 'unstudied',
          studied: ch.studied ? clampStr(ch.studied, 10) : null,
          revDate: ch.revDate ? clampStr(ch.revDate, 10) : null,
          stars: Math.max(0, Math.min(5, Number(ch.stars) || 0)),
          acc:
            ch.acc === null || ch.acc === undefined || Number.isNaN(Number(ch.acc))
              ? null
              : Math.max(0, Math.min(100, Number(ch.acc)))
        };
      }
    }
  }

  const dailyScores: Record<string, DailyScoreEntry> = {};
  if (Array.isArray(state.dailyScores)) {
    for (const ds of state.dailyScores.slice(0, 120)) {
      if (ds && typeof ds.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(ds.date)) {
        dailyScores[ds.date] = {
          score:
            ds.score === null || ds.score === undefined || Number.isNaN(Number(ds.score))
              ? null
              : Math.max(0, Math.min(300, Number(ds.score))),
          goal: Math.max(0, Math.min(300, Number(ds.goal) || 0))
        };
      }
    }
  }

  const mocks: Record<string, MockEntry> = {};
  if (Array.isArray(state.mocks)) {
    for (const m of state.mocks.slice(0, 30)) {
      if (m && typeof m.id === 'string' && m.id.trim()) {
        const cleanId = clampStr(m.id.replace(/[^a-zA-Z0-9_-]/g, '_'), 32);
        if (!cleanId) continue;
        mocks[cleanId] = {
          id: cleanId,
          name: clampStr(m.name || 'CUSTOM MOCK', 40, 'CUSTOM MOCK'),
          date: /^\d{4}-\d{2}-\d{2}$/.test(String(m.date || '')) ? clampStr(m.date, 10) : simDate,
          goal: Math.max(0, Math.min(300, Number(m.goal) || 0)),
          score:
            m.score === null || m.score === undefined || Number.isNaN(Number(m.score))
              ? null
              : Math.max(0, Math.min(300, Number(m.score))),
          leakTag: clampStr(m.leakTag, 64)
        };
      }
    }
  }

  const chapterNotes: Record<string, string> = {};
  if (state.chapterNotes && typeof state.chapterNotes === 'object') {
    for (const [k, v] of Object.entries(state.chapterNotes).slice(0, 84)) {
      if (typeof v === 'string' && v.trim()) {
        chapterNotes[clampStr(k, 16)] = clampStr(v, 500);
      }
    }
  }

  const actualMinsByDate: Record<string, number> = {};
  if (state.actualMinsByDate && typeof state.actualMinsByDate === 'object') {
    for (const [k, v] of Object.entries(state.actualMinsByDate).slice(0, 120)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        actualMinsByDate[clampStr(k, 10)] = Math.min(1440, Math.round(v));
      }
    }
  }

  const floorDoneByDate: Record<string, Record<string, boolean>> = {};
  if (state.floorDoneByDate && typeof state.floorDoneByDate === 'object') {
    for (const [k, v] of Object.entries(state.floorDoneByDate).slice(0, 120)) {
      if (v && typeof v === 'object') {
        const inner: Record<string, boolean> = {};
        for (const [ik, iv] of Object.entries(v).slice(0, 40)) {
          if (iv) inner[clampStr(ik, 64)] = true;
        }
        floorDoneByDate[clampStr(k, 10)] = inner;
      }
    }
  }

  const execLogByDate: Record<
    string,
    Array<{ time: string; chapter: string; action: string; acc: number | null; note: string }>
  > = {};
  if (state.execLogByDate && typeof state.execLogByDate === 'object') {
    for (const [k, v] of Object.entries(state.execLogByDate).slice(0, 120)) {
      if (Array.isArray(v)) {
        execLogByDate[clampStr(k, 10)] = v.slice(0, 50).map((item) => ({
          time: clampStr(item?.time, 16),
          chapter: clampStr(item?.chapter, 80),
          action: clampStr(item?.action, 32),
          acc:
            item?.acc === null || item?.acc === undefined || Number.isNaN(Number(item.acc))
              ? null
              : Math.max(0, Math.min(100, Number(item.acc))),
          note: clampStr(item?.note, 300)
        }));
      }
    }
  }

  const gcalTaskOverrides: Record<string, unknown> = {};
  if (state.gcalTaskOverrides && typeof state.gcalTaskOverrides === 'object') {
    for (const [k, v] of Object.entries(state.gcalTaskOverrides).slice(0, 250)) {
      gcalTaskOverrides[clampStr(k, 64)] = v;
    }
  }

  return {
    ownerId: uid,
    simDate,
    activeView,
    learnMode,
    studyPath,
    testsPerWeek,
    baselineConfigured,
    prefsLockedUntil,
    autoThink: Boolean(state.autoThink),
    apiModel: clampStr(state.apiModel || 'gemini-3-flash-preview', 64, 'gemini-3-flash-preview'),
    lastAiResponse: clampStr(state.lastAiResponse || '', 4000, ''),
    schemaVersion: 4,
    chapterProgress,
    dailyScores,
    mocks,
    chapterNotes,
    actualMinsByDate,
    floorDoneByDate,
    execLogByDate,
    gcalConfig:
      state.gcalConfig && typeof state.gcalConfig === 'object' ? state.gcalConfig : {},
    gcalTaskOverrides
  };
}

class SuperSyncManager {
  private callbacks: SyncCallbacks | null = null;
  private currentUser: User | null = null;
  private unsubWorkspace: Unsubscribe | null = null;
  private workspaceExists = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private isApplyingRemote = false;
  private pendingWrite = false;

  public init(callbacks: SyncCallbacks) {
    this.callbacks = callbacks;

    onAuthStateChanged(auth, async (user) => {
      this.currentUser = user;
      if (this.unsubWorkspace) {
        this.unsubWorkspace();
        this.unsubWorkspace = null;
      }
      this.workspaceExists = false;

      if (!user) {
        this.callbacks?.onAuthReady(null);
        this.callbacks?.onSyncStatus('LOCAL_ONLY');
        return;
      }

      const userInfo = {
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || user.email || 'Operator'
      };
      this.callbacks?.onAuthReady(userInfo);
      this.callbacks?.onSyncStatus('SYNCING', userInfo.email);

      try {
        await this.ensureUserProfile(user);
        this.attachWorkspaceListener(user);
      } catch (err) {
        console.error('SuperSync setup error:', err);
        this.callbacks?.onSyncStatus('ERROR', err instanceof Error ? err.message : String(err));
      }
    });
  }

  private async ensureUserProfile(user: User): Promise<void> {
    const profilePath = `users/${user.uid}`;
    const profileRef = doc(db, 'users', user.uid);
    try {
      const snap = await getDoc(profileRef);
      if (!snap.exists()) {
        await setDoc(profileRef, {
          uid: user.uid,
          email: (user.email || 'user@enigma0.local').slice(0, 254),
          displayName: (user.displayName || user.email || 'Operator').slice(0, 120),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
      } else {
        const existing = snap.data();
        const nextEmail = (user.email || existing.email || '').slice(0, 254);
        const nextName = (user.displayName || existing.displayName || '').slice(0, 120);
        if (existing.email !== nextEmail || existing.displayName !== nextName) {
          await updateDoc(profileRef, {
            email: nextEmail,
            displayName: nextName,
            updatedAt: serverTimestamp()
          });
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, profilePath);
    }
  }

  private attachWorkspaceListener(user: User): void {
    const wsPath = `users/${user.uid}/workspaces/primary`;
    const wsRef = doc(db, 'users', user.uid, 'workspaces', 'primary');
    let firstSnapshot = true;

    this.unsubWorkspace = onSnapshot(
      wsRef,
      async (snapshot) => {
        if (snapshot.metadata.hasPendingWrites) {
          return;
        }
        if (snapshot.exists()) {
          this.workspaceExists = true;
          this.isApplyingRemote = true;
          try {
            this.callbacks?.onRemoteState(snapshot.data() as Record<string, unknown>, true);
          } finally {
            this.isApplyingRemote = false;
          }
          this.callbacks?.onSyncStatus('SYNCED', user.email || user.uid);
        } else {
          this.workspaceExists = false;
          if (firstSnapshot) {
            firstSnapshot = false;
            this.callbacks?.onRemoteState(null, false);
            // Push initial clean/current local state to establish cloud workspace
            const current = this.callbacks?.getCurrentAppState();
            if (current) {
              await this.writeWorkspaceNow(current);
            }
          }
        }
        firstSnapshot = false;
      },
      (error) => {
        this.callbacks?.onSyncStatus('ERROR', error.message);
        handleFirestoreError(error, OperationType.GET, wsPath);
      }
    );
  }

  public async signIn(): Promise<void> {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    await signInWithPopup(auth, provider);
  }

  public async signOutUser(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      if (this.pendingWrite && this.callbacks) {
        await this.writeWorkspaceNow(this.callbacks.getCurrentAppState());
      }
    }
    await signOut(auth);
  }

  public scheduleSave(state: AppStateLike, immediate = false): void {
    if (this.isApplyingRemote || !this.currentUser) return;
    this.pendingWrite = true;
    this.callbacks?.onSyncStatus('SYNCING', this.currentUser.email || '');

    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }

    if (immediate) {
      void this.writeWorkspaceNow(state);
    } else {
      this.saveTimer = setTimeout(() => {
        void this.writeWorkspaceNow(state);
      }, 350);
    }
  }

  public async writeWorkspaceNow(state: AppStateLike): Promise<void> {
    const user = this.currentUser;
    if (!user) return;
    this.pendingWrite = false;
    const wsPath = `users/${user.uid}/workspaces/primary`;
    const wsRef = doc(db, 'users', user.uid, 'workspaces', 'primary');
    const payload = sanitizeWorkspacePayload(state, user.uid);

    try {
      if (!this.workspaceExists) {
        const snap = await getDoc(wsRef);
        this.workspaceExists = snap.exists();
      }

      if (!this.workspaceExists) {
        await setDoc(wsRef, {
          ...payload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        this.workspaceExists = true;
      } else {
        await updateDoc(wsRef, {
          ...payload,
          updatedAt: serverTimestamp()
        });
      }
      this.callbacks?.onSyncStatus('SYNCED', user.email || user.uid);
    } catch (error) {
      this.callbacks?.onSyncStatus('ERROR', error instanceof Error ? error.message : String(error));
      handleFirestoreError(error, OperationType.WRITE, wsPath);
    }
  }

  public getUid(): string | null {
    return this.currentUser?.uid || null;
  }
}

export const superSync = new SuperSyncManager();
(window as unknown as { EnigmaSuperSync: SuperSyncManager }).EnigmaSuperSync = superSync;
window.dispatchEvent(new CustomEvent('enigma-supersync-ready'));
