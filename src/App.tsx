/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Plus,
  Search,
  SlidersHorizontal,
  FileText,
  Image as ImageIcon,
  Cloud,
  CloudOff,
  Lock,
  LogIn,
  CalendarDays,
  RotateCcw,
  Trash2,
  Check,
} from 'lucide-react';
import { Note, Group, Schedule, ScreenType, NotificationSettings, TodoItem, TodoStatus } from './types';
import { ScheduleDraft } from './components/calendar/ScheduleFormModal';
import { PREMIUM_IMAGES } from './data';
import SplashView from './components/SplashView';
import MemoryIcon from './components/MemoryIcon';
import Sidebar from './components/Sidebar';
import NoteDetail from './components/NoteDetail';
import NoteEditor from './components/NoteEditor';
import SearchView from './components/SearchView';
import TodoListView from './components/TodoListView';
import BookmarkView from './features/bookmarks/BookmarkView';
import CalendarView from './components/CalendarView';
import SettingsModal from './components/SettingsModal';
import SchedulePopupModal from './components/SchedulePopupModal';
import { ArchiveView } from './archiveStore/views/ArchiveView.jsx';
import MobileAppShell from './mobile/MobileAppShell';
import { MobileTab } from './mobile/MobileBottomNav';
import MobileNoteEditorScreen from './mobile/screens/MobileNoteEditorScreen';
import './archiveStore/styles.css';
import {
  cloudSyncDiagnostic,
  cloudSyncErrorMessage,
  deleteNote as deleteNoteRow,
  deleteSchedule as deleteScheduleRow,
  deleteTodo as deleteTodoRow,
  loadMemoCloudState,
  loginArchiveAccount,
  logoutArchiveAccount,
  resetArchivePassword,
  saveUserSettings,
  subscribeArchiveAccount,
  upsertGroups,
  upsertNote,
  upsertSchedule,
  upsertTodo,
  uploadMemoImage,
  uploadMemoProfileImage,
} from './services/archiveIntegration';
import { isSupabaseConfigured } from './supabase/client';
import { resolveNoteTitle } from './utils/autoTitle';
import { stripMarkdown } from './utils/markdown';
import { toLocalDateString } from './utils/date';
import { isStandaloneDisplay } from './utils/displayMode';
import { useSchedulePopup } from './hooks/useSchedulePopup';
import { useNotification } from './hooks/useNotification';
import { getTodosForDate, migrateLegacyChecklistItems } from './utils/todos';
import {
  getActiveSchedules,
  getTrashedSchedules,
  moveScheduleToTrash,
  permanentlyDeleteSchedule,
  restoreNote,
  restoreSchedule,
} from './utils/trash';

const LEGACY_SAMPLE_NOTE_IDS = new Set([
  'note-1',
  'note-2',
  'note-3',
  'note-4',
  'note-5',
  'note-6',
  'note-7',
  'note-8',
  'note-9',
  'note-10',
]);

const LEGACY_SAMPLE_GROUP_IDS = new Set(['work', 'personal', 'travel']);

const SPLASH_SESSION_KEY = 'memory_splash_shown';

const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  browserPermission: false,
  dailyDigest: { enabled: false, time: '08:00' },
  weeklyDigest: { enabled: false, dayOfWeek: 1, time: '08:00' },
};

// Mobile has no sidebar, so a screen only stays reachable if it lives inside the
// tabbed shell that owns the bottom nav. Anything mapped here lands on its tab.
const SCREEN_TO_MOBILE_TAB: Partial<Record<ScreenType, MobileTab>> = {
  DASHBOARD: 'NOTES',
  CALENDAR: 'CALENDAR',
  TODOS: 'TODOS',
  BOOKMARKS: 'BOOKMARKS',
  ARCHIVE: 'FILES',
  SEARCH: 'SEARCH',
};

function getInitialScreen(): ScreenType {
  if (typeof window === 'undefined') return 'SPLASH';
  // Installed PWAs already receive a platform launch screen. Avoid following it
  // with the in-app splash, while preserving the splash for regular browser tabs.
  if (isStandaloneDisplay(window)) return 'CALENDAR';
  if (window.sessionStorage.getItem(SPLASH_SESSION_KEY) === '1') return 'CALENDAR';
  window.sessionStorage.setItem(SPLASH_SESSION_KEY, '1');
  return 'SPLASH';
}

export default function App() {
  // --- Screen State Control ---
  const [screen, setScreen] = useState<ScreenType>(getInitialScreen);

  // --- Settings & Theme States ---
  const [profileImage, setProfileImage] = useState<string>(PREMIUM_IMAGES.userProfile);
  const [darkMode, setDarkMode] = useState<boolean>(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const handleToggleDarkMode = (enabled: boolean) => {
    setDarkMode(enabled);
    if (archiveUser) saveUserSettings(archiveUser.uid, { darkMode: enabled, profileImage, notificationSettings }).catch((error) => reportSaveError(error, '설정 저장에 실패했습니다.'));
  };
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [archiveUser, setArchiveUser] = useState<{ uid: string; email: string | null } | null>(null);
  const [archiveStatus, setArchiveStatus] = useState('');
  const [authLoading, setAuthLoading] = useState(isSupabaseConfigured);
  const [loginEmail, setLoginEmail] = useState(() => localStorage.getItem('archive_store_remembered_email') || '');
  const [loginPassword, setLoginPassword] = useState('');
  const [loginStatus, setLoginStatus] = useState('');
  const [resetMode, setResetMode] = useState(false);
  const [cloudReady, setCloudReady] = useState(false);
  const [cloudLoadFailed, setCloudLoadFailed] = useState(false);

  // Capture PWA installation prompt
  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e);
    };
    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    };
  }, []);

  const handleInstallApp = async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    console.log(`User response to install prompt: ${outcome}`);
    setDeferredPrompt(null);
  };

  // --- Core State: Supabase is the source of truth after login ---
  const [notes, setNotes] = useState<Note[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [todos, setTodos] = useState<TodoItem[]>([]);
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>(DEFAULT_NOTIFICATION_SETTINGS);
  const activeSchedules = useMemo(() => getActiveSchedules(schedules), [schedules]);
  const trashedSchedules = useMemo(() => getTrashedSchedules(schedules), [schedules]);
  const schedulePopup = useSchedulePopup(activeSchedules, Boolean(archiveUser && cloudReady && screen !== 'SPLASH'));
  const notifications = useNotification(activeSchedules, notificationSettings, Boolean(archiveUser && cloudReady));

  // --- Navigation & Filter Controls ---
  const [activeGroupId, setActiveGroupId] = useState<string>('all');
  const [selectedNoteId, setSelectedNoteId] = useState<string>('note-1');
  const [editingNote, setEditingNote] = useState<Note | null>(null);
  const [noteEditorDirty, setNoteEditorDirty] = useState(false);
  const [dashboardSearchQuery, setDashboardSearchQuery] = useState('');
  const [dashboardSortMode, setDashboardSortMode] = useState<'date-desc' | 'date-asc' | 'group'>('date-desc');
  const [showDashboardSortMenu, setShowDashboardSortMenu] = useState(false);
  const [prefilledDate, setPrefilledDate] = useState<string | null>(null);
  const [createScheduleRequested, setCreateScheduleRequested] = useState(false);
  const draftNoteIdRef = useRef<string | null>(null);

  // Loads one user's cloud state into local state. Called on every auth change and
  // again by the "다시 시도" retry button after a failed load — a failed load must
  // never be indistinguishable from an empty account, so callers gate the main UI on
  // cloudLoadFailed instead of silently falling through to a blank dashboard.
  const loadCloudState = async (user: { uid: string; email: string | null }) => {
    setCloudReady(false);
    setCloudLoadFailed(false);
    setAuthLoading(true);

    try {
      const cloudState = await loadMemoCloudState(user.uid);
      const loadedNotes = Array.isArray(cloudState?.notes)
        ? cloudState.notes.filter((note) => !LEGACY_SAMPLE_NOTE_IDS.has(note.id))
        : [];
      const nextGroups = Array.isArray(cloudState?.groups)
        ? cloudState.groups.filter((group) => !LEGACY_SAMPLE_GROUP_IDS.has(group.id))
        : [];
      const nextSchedules = Array.isArray(cloudState?.schedules) ? cloudState.schedules : [];
      const loadedTodos = Array.isArray(cloudState?.todos) ? cloudState.todos : [];
      const migratedTodoState = migrateLegacyChecklistItems(loadedNotes, loadedTodos);

      setNotes(migratedTodoState.notes);
      setTodos(migratedTodoState.todos);
      setGroups(nextGroups);
      setSchedules(nextSchedules);
      setNotificationSettings(cloudState?.notificationSettings || DEFAULT_NOTIFICATION_SETTINGS);
      setProfileImage(typeof cloudState?.profileImage === 'string' ? cloudState.profileImage : PREMIUM_IMAGES.userProfile);
      setDarkMode(typeof cloudState?.darkMode === 'boolean' ? cloudState.darkMode : false);
      setArchiveStatus('자료실 계정과 동기화되었습니다.');

      // One-time legacy checklist -> todo migration needs to be flushed back to its
      // own rows. Each write below targets exactly one note/todo, so a failure here
      // (e.g. a flaky connection) can only leave that single row stale for next login
      // — it can never touch, let alone wipe, unrelated data.
      const loadedTodoIds = new Set(loadedTodos.map((todo) => todo.id));
      const newlyMigratedTodos = migratedTodoState.todos.filter((todo) => !loadedTodoIds.has(todo.id));
      const notesWithClearedChecklist = migratedTodoState.notes.filter((note, index) => (loadedNotes[index]?.checklist?.length ?? 0) > 0);
      await Promise.all([
        ...newlyMigratedTodos.map((todo) => upsertTodo(user.uid, todo)),
        ...notesWithClearedChecklist.map((note) => upsertNote(user.uid, note)),
      ]);
    } catch (error) {
      console.error('[MEMOry cloud sync]', cloudSyncDiagnostic(error));
      setArchiveStatus(cloudSyncErrorMessage(error));
      setCloudLoadFailed(true);
    } finally {
      setCloudReady(true);
      setAuthLoading(false);
    }
  };

  useEffect(() => {
    return subscribeArchiveAccount(async (user) => {
      setArchiveUser(user ? { uid: user.uid, email: user.email } : null);

      if (!user) {
        setCloudReady(false);
        setCloudLoadFailed(false);
        setAuthLoading(false);
        return;
      }

      await loadCloudState(user);
    });
  }, []);

  const handleRetryCloudSync = () => {
    if (archiveUser) loadCloudState(archiveUser);
  };

  // --- Computed Note Filters for Middle Pane ---
  const filteredDashboardNotes = useMemo(() => {
    return notes
      .filter(note => {
        // Starred folder
        if (activeGroupId === 'starred') {
          return note.isFavorite && !note.isDeleted;
        }
        // Trash folder
        if (activeGroupId === 'trash') {
          return note.isDeleted;
        }
        // Specific group folder
        if (activeGroupId !== 'all') {
          return note.groupId === activeGroupId && !note.isDeleted;
        }
        // Default: Active notes in 'all' view
        return !note.isDeleted;
      })
      .filter(note => {
        // Quick search from dashboard top-bar
        if (!dashboardSearchQuery.trim()) return true;
        const q = dashboardSearchQuery.toLowerCase();
        return (
          note.title.toLowerCase().includes(q) ||
          stripMarkdown(note.content).toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        // dateString is day-only (e.g. "2026-08-05"), so same-day notes tie here.
        // Fall back to the creation timestamp embedded in the id (note-<Date.now()>)
        // to keep same-day notes in a stable, direction-aware order.
        const timeA = new Date(a.dateString).getTime() || 0;
        const timeB = new Date(b.dateString).getTime() || 0;
        const createdA = Number(a.id.split('-').pop()) || 0;
        const createdB = Number(b.id.split('-').pop()) || 0;
        if (dashboardSortMode === 'group') {
          // Group priority = position in the groups list (settings > 폴더 우선순위).
          const priorityA = groups.findIndex(g => g.id === a.groupId);
          const priorityB = groups.findIndex(g => g.id === b.groupId);
          const groupCompare = (priorityA === -1 ? Infinity : priorityA) - (priorityB === -1 ? Infinity : priorityB);
          if (groupCompare !== 0) return groupCompare;
          return (timeB - timeA) || (createdB - createdA);
        }
        return dashboardSortMode === 'date-asc'
          ? (timeA - timeB) || (createdA - createdB)
          : (timeB - timeA) || (createdB - createdA);
      });
  }, [notes, activeGroupId, dashboardSearchQuery, dashboardSortMode, groups]);

  // Active note detail binding
  const selectedNote = useMemo(() => {
    const found = filteredDashboardNotes.find(n => n.id === selectedNoteId);
    if (found) return found;
    // Fallback to first filtered note
    return filteredDashboardNotes[0] || null;
  }, [notes, selectedNoteId, filteredDashboardNotes]);

  // --- State Action Handlers ---
  const reportSaveError = (error: unknown, fallback: string) =>
    setArchiveStatus(error instanceof Error ? error.message : fallback);

  const handleAddFolder = (name: string) => {
    const newGroup: Group = {
      id: 'group-' + Date.now(),
      name: name,
      icon: 'Folder'
    };
    const next = [...groups, newGroup];
    setGroups(next);
    setActiveGroupId(newGroup.id);
    if (archiveUser) upsertGroups(archiveUser.uid, next).catch((error) => reportSaveError(error, '폴더 저장에 실패했습니다.'));
  };

  const handleRenameFolder = (groupId: string, newName: string) => {
    const next = groups.map(group => (
      group.id === groupId ? { ...group, name: newName } : group
    ));
    setGroups(next);
    if (archiveUser) upsertGroups(archiveUser.uid, next).catch((error) => reportSaveError(error, '폴더 저장에 실패했습니다.'));
  };

  // Group display order doubles as priority: index 0 is the highest priority.
  const handleReorderGroup = (groupId: string, direction: 'up' | 'down') => {
    const index = groups.findIndex(group => group.id === groupId);
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (index === -1 || targetIndex < 0 || targetIndex >= groups.length) return;
    const next = [...groups];
    [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
    setGroups(next);
    if (archiveUser) upsertGroups(archiveUser.uid, next).catch((error) => reportSaveError(error, '폴더 순서 저장에 실패했습니다.'));
  };

  const handleToggleFavorite = (noteId: string) => {
    const target = notes.find(note => note.id === noteId);
    if (!target) return;
    const next = { ...target, isFavorite: !target.isFavorite };
    setNotes(prev => prev.map(note => note.id === noteId ? next : note));
    if (archiveUser) upsertNote(archiveUser.uid, next).catch((error) => reportSaveError(error, '메모 저장에 실패했습니다.'));
  };

  const handleSetTodoStatus = (todoId: string, status: TodoStatus) => {
    const target = todos.find(todo => todo.id === todoId);
    if (!target) return;
    const next = { ...target, status, updatedAt: new Date().toISOString() };
    setTodos(prev => prev.map(todo => todo.id === todoId ? next : todo));
    if (archiveUser) upsertTodo(archiveUser.uid, next).catch((error) => reportSaveError(error, 'TO-DO 저장에 실패했습니다.'));
  };

  const handleAddTodo = (text: string, targetDateString: string) => {
    const trimmedText = text.trim();
    if (!trimmedText) return;
    const now = new Date().toISOString();
    const newTodo: TodoItem = {
      id: `todo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      text: trimmedText,
      status: 'todo',
      createdDateString: toLocalDateString(),
      targetDateString,
      createdAt: now,
      updatedAt: now,
    };
    setTodos(prev => [newTodo, ...prev]);
    if (archiveUser) upsertTodo(archiveUser.uid, newTodo).catch((error) => reportSaveError(error, 'TO-DO 저장에 실패했습니다.'));
  };

  const handleUpdateTodo = (todoId: string, fields: Pick<TodoItem, 'text' | 'targetDateString'>) => {
    const text = fields.text.trim();
    if (!text) return;
    const target = todos.find(todo => todo.id === todoId);
    if (!target) return;
    const next = {
      ...target,
      text,
      targetDateString: fields.targetDateString,
      updatedAt: new Date().toISOString(),
    };
    setTodos(prev => prev.map(todo => todo.id === todoId ? next : todo));
    if (archiveUser) upsertTodo(archiveUser.uid, next).catch((error) => reportSaveError(error, 'TO-DO 저장에 실패했습니다.'));
  };

  const handleDeleteTodo = (todoId: string) => {
    setTodos(prev => prev.filter(todo => todo.id !== todoId));
    if (archiveUser) deleteTodoRow(archiveUser.uid, todoId).catch((error) => reportSaveError(error, 'TO-DO 삭제에 실패했습니다.'));
  };

  const handleDeleteNote = (noteId: string) => {
    const target = notes.find(note => note.id === noteId);
    if (!target) return;

    if (target.isDeleted) {
      // Already in trash: perm-delete it.
      setNotes(prev => prev.filter(note => note.id !== noteId));
      if (archiveUser) deleteNoteRow(archiveUser.uid, noteId).catch((error) => reportSaveError(error, '메모 삭제에 실패했습니다.'));
    } else {
      // Soft delete.
      const next = { ...target, isDeleted: true };
      setNotes(prev => prev.map(note => note.id === noteId ? next : note));
      if (archiveUser) upsertNote(archiveUser.uid, next).catch((error) => reportSaveError(error, '메모 삭제에 실패했습니다.'));
    }

    // Select another note after deletion
    const remaining = filteredDashboardNotes.filter(n => n.id !== noteId);
    if (remaining.length > 0) {
      setSelectedNoteId(remaining[0].id);
    }
  };

  const handleRestoreNote = (noteId: string) => {
    const next = restoreNote(notes, noteId);
    setNotes(next);
    const restored = next.find(note => note.id === noteId);
    if (archiveUser && restored) upsertNote(archiveUser.uid, restored).catch((error) => reportSaveError(error, '메모 복원에 실패했습니다.'));
  };

  // --- Schedule CRUD handlers (mirrors the note handlers above) ---
  const formatTimestamp = () =>
    new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric' })
    + ' ' + new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });

  const handleAddSchedule = (draft: ScheduleDraft) => {
    const timestamp = formatTimestamp();
    const newSchedule: Schedule = {
      id: 'schedule-' + Date.now(),
      title: draft.title,
      dateString: draft.dateString,
      allDay: draft.allDay,
      startTime: draft.allDay ? undefined : draft.startTime,
      endTime: draft.allDay ? undefined : draft.endTime,
      priority: draft.priority,
      memo: draft.memo || undefined,
      recurrence: draft.recurrence
        ? {
            frequency: 'weekly',
            weekdays: [...draft.recurrence.weekdays],
            ...(draft.recurrence.untilDateString
              ? { untilDateString: draft.recurrence.untilDateString }
              : {}),
          }
        : undefined,
      reminder: draft.reminder ? { ...draft.reminder } : undefined,
      isDeleted: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    setSchedules(prev => [...prev, newSchedule]);
    if (archiveUser) upsertSchedule(archiveUser.uid, newSchedule).catch((error) => reportSaveError(error, '일정 저장에 실패했습니다.'));
  };

  const handleUpdateSchedule = (scheduleId: string, draft: ScheduleDraft) => {
    const current = schedules.find(schedule => schedule.id === scheduleId);
    if (!current) return;
    const next: Schedule = {
      ...current,
      title: draft.title,
      dateString: draft.dateString,
      allDay: draft.allDay,
      startTime: draft.allDay ? undefined : draft.startTime,
      endTime: draft.allDay ? undefined : draft.endTime,
      priority: draft.priority,
      memo: draft.memo || undefined,
      recurrence: draft.recurrence
        ? {
            frequency: 'weekly',
            weekdays: [...draft.recurrence.weekdays],
            ...(draft.recurrence.untilDateString
              ? { untilDateString: draft.recurrence.untilDateString }
              : {}),
          }
        : undefined,
      reminder: draft.reminder ? { ...draft.reminder } : undefined,
      updatedAt: formatTimestamp(),
    };
    setSchedules(prev => prev.map(schedule => schedule.id === scheduleId ? next : schedule));
    if (archiveUser) upsertSchedule(archiveUser.uid, next).catch((error) => reportSaveError(error, '일정 저장에 실패했습니다.'));
  };

  const handleDeleteSchedule = (scheduleId: string) => {
    const next = moveScheduleToTrash(schedules, scheduleId, formatTimestamp());
    setSchedules(next);
    const updated = next.find(schedule => schedule.id === scheduleId);
    if (archiveUser && updated) upsertSchedule(archiveUser.uid, updated).catch((error) => reportSaveError(error, '일정 삭제에 실패했습니다.'));
  };

  const handleRestoreSchedule = (scheduleId: string) => {
    const next = restoreSchedule(schedules, scheduleId, formatTimestamp());
    setSchedules(next);
    const updated = next.find(schedule => schedule.id === scheduleId);
    if (archiveUser && updated) upsertSchedule(archiveUser.uid, updated).catch((error) => reportSaveError(error, '일정 복원에 실패했습니다.'));
  };

  const handlePermanentlyDeleteSchedule = (scheduleId: string) => {
    if (!confirm('이 일정을 영구 삭제하시겠습니까?')) return;
    setSchedules(prev => permanentlyDeleteSchedule(prev, scheduleId));
    if (archiveUser) deleteScheduleRow(archiveUser.uid, scheduleId).catch((error) => reportSaveError(error, '일정 삭제에 실패했습니다.'));
  };

  const handleStartAddNote = (withDate?: string) => {
    draftNoteIdRef.current = null;
    setEditingNote(null);
    setPrefilledDate(withDate || null);
    setScreen('EDITOR');
  };

  const handleSidebarAddNote = () => {
    if (
      screen === 'EDITOR'
      && noteEditorDirty
      && !confirm('현재 메모를 작성 중입니다. 새 메모 작성을 시작할까요?\n취소를 선택하면 현재 작성 화면을 유지합니다.')
    ) return;
    setNoteEditorDirty(false);
    handleStartAddNote();
  };

  const handleStartEditNote = (note: Note) => {
    draftNoteIdRef.current = null;
    setEditingNote(note);
    setScreen('EDITOR');
  };

  const handleAutoSaveNote = (editedFields: Partial<Note>) => {
    if (editingNote) {
      const next = { ...editingNote, ...editedFields } as Note;
      setNotes(prev => prev.map(note => note.id === editingNote.id ? next : note));
      if (archiveUser) upsertNote(archiveUser.uid, next).catch((error) => reportSaveError(error, '메모 저장에 실패했습니다.'));
      return;
    }

    const draftNoteId = draftNoteIdRef.current;
    if (draftNoteId) {
      const current = notes.find(note => note.id === draftNoteId);
      if (!current) return;
      const next = { ...current, ...editedFields } as Note;
      setNotes(prev => prev.map(note => note.id === draftNoteId ? next : note));
      if (archiveUser) upsertNote(archiveUser.uid, next).catch((error) => reportSaveError(error, '메모 저장에 실패했습니다.'));
      return;
    }

    const dateStr = prefilledDate || toLocalDateString();
    const newNote: Note = {
      id: 'note-' + Date.now(),
      title: editedFields.title || '제목 없는 메모',
      content: editedFields.content || '',
      groupId: editedFields.groupId || 'personal',
      createdAt: editedFields.updatedAt || '',
      updatedAt: editedFields.updatedAt || '',
      dateString: dateStr,
      isFavorite: false,
      isDeleted: false,
      images: editedFields.images || [],
      checklist: editedFields.checklist || []
    };

    draftNoteIdRef.current = newNote.id;
    setEditingNote(newNote);
    setNotes(prev => [newNote, ...prev]);
    setSelectedNoteId(newNote.id);
    if (archiveUser) upsertNote(archiveUser.uid, newNote).catch((error) => reportSaveError(error, '메모 저장에 실패했습니다.'));
  };

  const handleSaveNote = (editedFields: Partial<Note>) => {
    const savedGroupId = editedFields.groupId || editingNote?.groupId || 'personal';
    const savedFields = {
      ...editedFields,
      groupId: savedGroupId,
      title: resolveNoteTitle({
        groupId: savedGroupId,
        groups,
        title: editedFields.title,
      }),
    };

    let savedNote: Note;
    if (editingNote) {
      // Editing Mode
      savedNote = { ...editingNote, ...savedFields } as Note;
      setNotes(prev => prev.map(note => note.id === editingNote.id ? savedNote : note));
      setSelectedNoteId(editingNote.id);
    } else {
      // Creating Mode
      const dateStr = prefilledDate || toLocalDateString(); // Pre-filled or current local date
      savedNote = {
        id: 'note-' + Date.now(),
        title: savedFields.title || '제목 없는 메모',
        content: savedFields.content || '',
        groupId: savedFields.groupId || 'personal',
        createdAt: savedFields.updatedAt || '',
        updatedAt: savedFields.updatedAt || '',
        dateString: dateStr,
        isFavorite: false,
        isDeleted: false,
        images: savedFields.images || [],
        checklist: savedFields.checklist || []
      };
      setNotes(prev => [savedNote, ...prev]);
      setSelectedNoteId(savedNote.id);
    }
    if (archiveUser) upsertNote(archiveUser.uid, savedNote).catch((error) => reportSaveError(error, '메모 저장에 실패했습니다.'));
    draftNoteIdRef.current = null;
    setPrefilledDate(null);
    setScreen('DASHBOARD');
  };

  // Switch to Search screen and automatically inject search keywords
  const handleLaunchSearch = () => {
    setScreen('SEARCH');
  };

  // Splash complete
  const handleSplashComplete = () => {
    setScreen('CALENDAR');
  };

  const handleUnifiedLogin = async (event: React.FormEvent) => {
    event.preventDefault();
    setLoginStatus(resetMode ? '비밀번호 재설정 메일을 보내는 중입니다.' : '통합 계정에 로그인하는 중입니다.');

    try {
      if (resetMode) {
        await resetArchivePassword(loginEmail);
        setLoginStatus('비밀번호 재설정 메일을 보냈습니다.');
        setResetMode(false);
        return;
      }

      await loginArchiveAccount(loginEmail, loginPassword);
      localStorage.setItem('archive_store_remember_email', 'true');
      localStorage.setItem('archive_store_remembered_email', loginEmail.trim());
      setLoginPassword('');
      setLoginStatus('');
    } catch (error) {
      setLoginStatus(error instanceof Error ? error.message : '로그인에 실패했습니다.');
    }
  };

  const renderUnifiedAuth = () => (
    <main className="relative w-full viewport-height bg-background text-on-surface flex items-center justify-center overflow-hidden px-4">
      <div
        className="absolute inset-0 opacity-[0.035] pointer-events-none"
        style={{
          backgroundImage: 'radial-gradient(#0D1B3D 0.5px, transparent 0.5px)',
          backgroundSize: '24px 24px'
        }}
      />
      <section className="relative z-10 w-full max-w-[440px] bg-surface-container-lowest border border-outline-variant/40 rounded-xl shadow-soft p-6 md:p-8">
        <div className="mb-6">
          <h1 className="sr-only">MEMOry</h1>
          <img
            src="/brand/memory-logo-horizontal.svg"
            alt="MEMOry"
            className="h-auto w-52 max-w-full dark:rounded-xl dark:bg-white dark:p-2"
          />
          <p className="mt-3 text-xs font-semibold text-on-surface-variant">메모장과 자료실 통합 계정</p>
        </div>

        {authLoading ? (
          <div className="h-48 flex flex-col items-center justify-center gap-3 text-on-surface-variant">
            <div className="w-9 h-9 rounded-full border-2 border-primary/20 border-t-primary animate-spin" />
            <p className="text-sm font-semibold">계정 상태를 확인하는 중입니다.</p>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={handleUnifiedLogin}>
            {!isSupabaseConfigured && (
              <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs font-semibold text-red-700">
                Supabase 환경변수가 설정되지 않아 통합 로그인을 사용할 수 없습니다.
              </div>
            )}
            <label className="block text-xs font-bold text-on-surface-variant">
              이메일
              <input
                value={loginEmail}
                onChange={(event) => setLoginEmail(event.target.value)}
                className="mt-1 w-full h-11 px-3 rounded-lg border border-outline-variant bg-white text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                type="email"
                autoComplete="email"
              />
            </label>
            {!resetMode && (
              <label className="block text-xs font-bold text-on-surface-variant">
                비밀번호
                <input
                  value={loginPassword}
                  onChange={(event) => setLoginPassword(event.target.value)}
                  className="mt-1 w-full h-11 px-3 rounded-lg border border-outline-variant bg-white text-on-surface focus:outline-none focus:ring-2 focus:ring-primary"
                  type="password"
                  autoComplete="current-password"
                />
              </label>
            )}
            {loginStatus && <p className="text-xs font-semibold text-primary">{loginStatus}</p>}
            <button
              type="submit"
              disabled={!isSupabaseConfigured || !loginEmail.trim() || (!resetMode && !loginPassword)}
              className="w-full h-11 rounded-lg bg-primary text-white font-bold flex items-center justify-center gap-2 disabled:opacity-40"
            >
              {resetMode ? <MemoryIcon name="lock" className="w-4 h-4" /> : <LogIn className="w-4 h-4" />}
              <span>{resetMode ? '재설정 메일 보내기' : '통합 계정으로 시작'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setResetMode((value) => !value);
                setLoginStatus('');
              }}
              className="w-full h-10 rounded-lg text-primary font-bold hover:bg-primary/5"
            >
              {resetMode ? '로그인으로 돌아가기' : '비밀번호 재설정'}
            </button>
          </form>
        )}
      </section>
    </main>
  );

  // Shown instead of the (otherwise indistinguishable-from-empty) main app when the
  // initial cloud load fails — an unstable mobile connection must never look like a
  // wiped account.
  const renderCloudSyncError = () => (
    <main className="relative w-full viewport-height bg-background text-on-surface flex items-center justify-center overflow-hidden px-4">
      <section className="relative z-10 w-full max-w-[440px] bg-surface-container-lowest border border-outline-variant/40 rounded-xl shadow-soft p-6 md:p-8 text-center">
        <div className="w-12 h-12 rounded-xl bg-error/10 text-error flex items-center justify-center shadow-soft mx-auto mb-4">
          <CloudOff className="w-6 h-6" />
        </div>
        <h1 className="text-lg font-bold text-on-background mb-2">데이터를 불러오지 못했습니다</h1>
        <p className="text-sm text-on-surface-variant mb-1">{archiveStatus || '연결이 불안정해 자료실과 동기화하지 못했습니다.'}</p>
        <p className="text-xs text-on-surface-variant mb-6">저장된 메모·일정·TO-DO는 안전합니다 — 지금 화면이 비어 보이는 건 초기화가 아니라 동기화 실패입니다.</p>
        <button
          type="button"
          onClick={handleRetryCloudSync}
          className="w-full h-11 rounded-lg bg-primary text-white font-bold flex items-center justify-center gap-2"
        >
          <MemoryIcon name="repeat" className="w-4 h-4" />
          <span>다시 시도</span>
        </button>
      </section>
    </main>
  );

  // Screens shared by desktop and mobile layouts (rendered without the desktop sidebar on mobile)
  const renderOverlayScreen = () => (
    <>
      {screen === 'BOOKMARKS' && archiveUser && <BookmarkView key={archiveUser.uid} userId={archiveUser.uid} />}
      {screen === 'EDITOR' && (
        <NoteEditor
          note={editingNote}
          groups={groups}
          onSave={handleSaveNote}
          onAutoSave={handleAutoSaveNote}
          onUploadImage={archiveUser ? (file) => uploadMemoImage(archiveUser.uid, file) : undefined}
          onCancel={() => {
            setNoteEditorDirty(false);
            draftNoteIdRef.current = null;
            setPrefilledDate(null);
            setScreen('DASHBOARD');
          }}
          onDirtyChange={setNoteEditorDirty}
        />
      )}

      {screen === 'SEARCH' && (
        <SearchView
          notes={notes}
          groups={groups}
          onSelectNote={(id) => {
            setSelectedNoteId(id);
            setScreen('DASHBOARD');
          }}
          onAddNote={() => handleStartAddNote()}
        />
      )}

      {screen === 'CALENDAR' && (
        <CalendarView
          initialViewMode="agenda"
          createScheduleRequested={createScheduleRequested}
          onCreateScheduleRequestHandled={() => setCreateScheduleRequested(false)}
          notes={notes}
          schedules={activeSchedules}
          todos={todos}
          groups={groups}
          onAddNote={handleStartAddNote}
          onSelectNote={(id) => {
            setSelectedNoteId(id);
            setScreen('DASHBOARD');
          }}
          onAddSchedule={handleAddSchedule}
          onUpdateSchedule={handleUpdateSchedule}
          onDeleteSchedule={handleDeleteSchedule}
        />
      )}

      {screen === 'ARCHIVE' && (
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar bg-background">
          <ArchiveView integratedUser={archiveUser} onIntegratedLogout={logoutArchiveAccount} />
        </div>
      )}

      {screen === 'TODOS' && (
        <TodoListView
          todos={todos}
          onAddItem={handleAddTodo}
          onUpdateItem={handleUpdateTodo}
          onDeleteItem={handleDeleteTodo}
          onSetItemStatus={handleSetTodoStatus}
        />
      )}
    </>
  );

  // --- Render Router ---
  return (
    <div className={`flex w-full viewport-height bg-background text-on-surface font-sans overflow-hidden ${darkMode ? 'dark' : ''}`}>
      
      {/* 1. Splash Screen Mode */}
      {screen === 'SPLASH' && (
        <SplashView onComplete={handleSplashComplete} />
      )}

      {screen !== 'SPLASH' && (!archiveUser || authLoading) && renderUnifiedAuth()}

      {screen !== 'SPLASH' && archiveUser && !authLoading && cloudLoadFailed && renderCloudSyncError()}

      {/* Main app layouts */}
      {screen !== 'SPLASH' && archiveUser && !authLoading && !cloudLoadFailed && (
        <>
        {/* Desktop / tablet layout (768px and up) */}
        <div className="hidden md:flex md:flex-col lg:flex-row viewport-height w-full overflow-hidden">

          {/* Left Sidebar Pane */}
          <Sidebar
            currentScreen={screen}
            setScreen={setScreen}
            groups={groups}
            activeGroupId={activeGroupId}
            setActiveGroupId={setActiveGroupId}
            onAddGroup={handleAddFolder}
            onAddSchedule={() => {
              setScreen('CALENDAR');
              setCreateScheduleRequested(true);
            }}
            onAddNote={handleSidebarAddNote}
            totalNotesCount={notes.filter(n => !n.isDeleted).length}
            profileImage={profileImage}
            onOpenArchive={() => setScreen('ARCHIVE')}
            onOpenSettings={() => setShowSettingsModal(true)}
            darkMode={darkMode}
            onToggleDarkMode={handleToggleDarkMode}
            onLogout={logoutArchiveAccount}
          />

          {/* Right Screens dynamic layout */}
          <div className="flex-1 flex flex-col min-h-0 bg-background relative">

            {renderOverlayScreen()}

            {/* Main Dashboard Screen (List & Reading Pane Split) */}
            {screen === 'DASHBOARD' && (
              <div className="flex-1 flex flex-col h-full min-h-0 overflow-hidden">
                
                {/* Dashboard Header Bar */}
                <header className="sticky top-0 w-full flex flex-col sm:flex-row justify-between gap-3 sm:items-center px-4 md:px-8 py-3 sm:h-16 z-20 bg-background/90 backdrop-blur-md border-b border-grid-line shrink-0">
                  <div className="flex items-center gap-4 flex-1 w-full sm:max-w-xl">
                    <div className="relative w-full">
                      <MemoryIcon name="search" className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-outline-variant group-focus-within:text-primary transition-colors" />
                      <input 
                        type="text" 
                        placeholder="메모, 일정을 즉시 검색해 보세요..."
                        className="w-full h-11 pl-12 pr-4 bg-surface rounded-xl border-none focus:outline-none focus:ring-2 focus:ring-primary transition-all font-medium text-sm text-on-surface placeholder:text-outline"
                        value={dashboardSearchQuery}
                        onChange={(e) => setDashboardSearchQuery(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button 
                      onClick={handleLaunchSearch}
                      className="hover:bg-surface rounded-full p-2.5 transition-all text-on-surface-variant cursor-pointer"
                      title="상세 태그 검색 이동"
                    >
                      <MemoryIcon name="search" className="w-5 h-5 text-primary" />
                    </button>
                    <div className="h-8 w-[1px] bg-outline-variant/60 mx-2" />
                    
                    <button 
                      onClick={() => handleStartAddNote()}
                      className="flex items-center gap-2 bg-primary text-white px-4 sm:px-5 py-2.5 rounded-xl shadow-soft hover:brightness-110 active:scale-95 transition-all font-semibold text-sm cursor-pointer"
                    >
                      <MemoryIcon name="new_memo" className="w-4.5 h-4.5" />
                      <span>추가</span>
                    </button>
                  </div>
                </header>

                {/* Dashboard 2-Pane Content */}
                <div className="flex flex-col xl:flex-row flex-1 min-h-0 overflow-hidden">
                  
                  {/* Note List Pane (Middle) */}
                  <section className="w-full xl:w-[360px] max-h-[42vh] xl:max-h-none min-h-0 border-b xl:border-b-0 xl:border-r border-grid-line flex flex-col bg-surface-bright shrink-0">
                    <div className="p-4 flex items-center justify-between shrink-0">
                      <h2 className="font-sans text-lg font-bold text-on-surface px-2">
                        {activeGroupId === 'all' && '최근 메모'}
                        {activeGroupId === 'starred' && '중요 메모'}
                        {activeGroupId === 'trash' && '휴지통'}
                        {activeGroupId !== 'all' && activeGroupId !== 'starred' && activeGroupId !== 'trash' && (groups.find(g => g.id === activeGroupId)?.name + ' 폴더')}
                      </h2>
                      
                      <div className="relative">
                        <button
                          onClick={() => setShowDashboardSortMenu(!showDashboardSortMenu)}
                          className="p-2 rounded-full hover:bg-surface-container text-on-surface-variant transition-colors cursor-pointer"
                          title="정렬 방식 선택"
                        >
                          <MemoryIcon name="sort" className="w-4 h-4" />
                        </button>

                        {showDashboardSortMenu && (
                          <div className="absolute right-0 mt-2 bg-surface-container-lowest border border-outline-variant rounded-xl shadow-xl w-40 py-2 z-30 animate-fade-in-scale">
                            {([
                              { mode: 'date-desc', label: '최신순' },
                              { mode: 'date-asc', label: '오래된순' },
                              { mode: 'group', label: '그룹별' },
                            ] as const).map(({ mode, label }) => (
                              <button
                                key={mode}
                                onClick={() => {
                                  setDashboardSortMode(mode);
                                  setShowDashboardSortMenu(false);
                                }}
                                className="w-full flex items-center justify-between gap-2 px-4 py-2 text-xs font-bold text-on-surface hover:bg-surface transition-colors"
                              >
                                {label}
                                {dashboardSortMode === mode && <Check className="w-3.5 h-3.5 text-primary" />}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Scrollable Cards list */}
                    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar px-4 space-y-3 pb-24">
                      {activeGroupId === 'trash' && trashedSchedules.map((schedule) => (
                        <div key={schedule.id} className="p-4 rounded-xl shadow-soft border border-outline-variant/30 bg-surface-container-lowest flex flex-col gap-3">
                          <div className="flex items-start gap-3">
                            <MemoryIcon name="calendar" className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                            <div className="min-w-0 flex-1">
                              <p className="text-[10px] font-bold text-primary uppercase tracking-wider">일정</p>
                              <h3 className="font-sans text-sm font-bold text-on-surface truncate">{schedule.title}</h3>
                              <p className="text-xs text-text-secondary mt-1">{schedule.dateString}{!schedule.allDay && schedule.startTime ? ` · ${schedule.startTime}` : ' · 종일'}</p>
                            </div>
                          </div>
                          <div className="flex justify-end gap-2">
                            <button type="button" onClick={() => handleRestoreSchedule(schedule.id)} className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary/10 text-primary text-xs font-bold hover:bg-primary hover:text-white transition-colors">
                              <MemoryIcon name="repeat" className="w-3.5 h-3.5" /> 복원
                            </button>
                            <button type="button" onClick={() => handlePermanentlyDeleteSchedule(schedule.id)} className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-error/10 text-error text-xs font-bold hover:bg-error hover:text-white transition-colors">
                              <MemoryIcon name="delete" className="w-3.5 h-3.5" accentColor="currentColor" /> 영구 삭제
                            </button>
                          </div>
                        </div>
                      ))}
                      {filteredDashboardNotes.length === 0 && (activeGroupId !== 'trash' || trashedSchedules.length === 0) ? (
                        <div className="text-center py-20 opacity-40 select-none">
                          <MemoryIcon name="memo" className="w-10 h-10 text-outline mx-auto mb-2" />
                          <p className="text-xs font-semibold text-on-surface-variant">표시할 메모가 없습니다</p>
                          <p className="text-[10px] text-outline mt-1">오른쪽 위의 추가 버튼을 눌러 메모를 작성하세요.</p>
                        </div>
                      ) : (
                        filteredDashboardNotes.map((note) => {
                          const isActive = selectedNote?.id === note.id;
                          const noteCategory = groups.find(g => g.id === note.groupId)?.name || '개인';
                          return (
                            <div 
                              key={note.id}
                              onClick={() => setSelectedNoteId(note.id)}
                              className={`p-4 rounded-xl shadow-soft transition-all border cursor-pointer flex flex-col gap-2 relative ${
                                isActive 
                                  ? 'bg-surface-container-lowest border-primary ring-2 ring-primary shadow-md' 
                                  : 'bg-surface-container-lowest border-outline-variant/30 hover:border-outline hover:bg-surface-container-lowest'
                              }`}
                            >
                              <div className="flex justify-between items-start">
                                <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-md uppercase tracking-wider ${
                                  isActive ? 'bg-primary/10 text-primary' : 'bg-surface-container-high text-on-surface-variant'
                                }`}>
                                  {noteCategory}
                                </span>
                                <span className="text-[10px] text-outline font-semibold">
                                  {note.createdAt.split(' ').pop()} {/* Show only time for card compactness */}
                                </span>
                              </div>

                              <h3 className={`font-sans text-sm font-bold tracking-tight truncate ${
                                isActive ? 'text-primary' : 'text-on-surface'
                              }`}>
                                {note.title}
                              </h3>

                              <p className="text-xs text-text-secondary line-clamp-2 leading-relaxed">
                                {stripMarkdown(note.content)}
                              </p>

                              {note.images && note.images.length > 0 && (
                                <span className="inline-flex items-center gap-1 text-[9px] text-primary font-bold bg-primary/5 px-2 py-0.5 rounded w-max mt-1">
                                  <MemoryIcon name="image" className="w-3 h-3" />
                                  이미지 {note.images.length}장 첨부
                                </span>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>
                  </section>

                  {/* Note Reading Pane (Right) */}
                  <NoteDetail 
                    note={selectedNote}
                    groups={groups}
                    todos={selectedNote ? getTodosForDate(todos, selectedNote.dateString) : []}
                    onEdit={() => selectedNote && handleStartEditNote(selectedNote)}
                    onDelete={handleDeleteNote}
                    onRestore={handleRestoreNote}
                    onToggleFavorite={handleToggleFavorite}
                    onUpdateTodo={handleUpdateTodo}
                    onDeleteTodo={handleDeleteTodo}
                    onSetTodoStatus={handleSetTodoStatus}
                  />

                </div>

                {/* Floating edit action for the selected active note */}
                {selectedNote && !selectedNote.isDeleted && (
                  <button
                    type="button"
                    onClick={() => handleStartEditNote(selectedNote)}
                    className="fixed bottom-6 right-6 sm:bottom-8 sm:right-8 w-14 h-14 bg-primary text-white rounded-xl shadow-2xl flex items-center justify-center hover:scale-105 active:scale-95 transition-transform z-30 cursor-pointer"
                    title="선택한 메모 수정"
                    aria-label="선택한 메모 수정"
                  >
                    <MemoryIcon name="edit" className="w-8 h-8 text-white" />
                  </button>
                )}

              </div>
            )}

          </div>

        </div>

        {/* Mobile layout (below 768px) */}
        <div className="flex md:hidden viewport-height min-w-0 w-full max-w-full overflow-hidden bg-background">
          {/* Kept mounted (hidden via CSS, not unmounted) so tab/detail state survives a round trip to EDITOR.
              Shown for every screen the bottom nav can reach — hiding it on CALENDAR would strand the user,
              since the desktop sidebar is hidden below md and nothing else offers navigation. */}
          <div className={SCREEN_TO_MOBILE_TAB[screen] ? 'flex-1 flex flex-col min-h-0 min-w-0 max-w-full overflow-hidden' : 'hidden'}>
            <MobileAppShell
              initialTab={SCREEN_TO_MOBILE_TAB[screen] ?? 'CALENDAR'}
              notes={notes}
              groups={groups}
              schedules={activeSchedules}
              todos={todos}
              selectedNote={selectedNote}
              onSelectNote={setSelectedNoteId}
              onAddNote={() => handleStartAddNote()}
              onEditNote={handleStartEditNote}
              onAddSchedule={handleAddSchedule}
              onUpdateSchedule={handleUpdateSchedule}
              onDeleteSchedule={handleDeleteSchedule}
              onAddTodo={handleAddTodo}
              onUpdateTodo={handleUpdateTodo}
              onDeleteTodo={handleDeleteTodo}
              onSetTodoStatus={handleSetTodoStatus}
              userId={archiveUser.uid}
              profileImage={profileImage}
              onOpenSettings={() => setShowSettingsModal(true)}
            />
          </div>

          {screen === 'EDITOR' && (
            <MobileNoteEditorScreen
              note={editingNote}
              groups={groups}
              onAutoSave={handleAutoSaveNote}
              onUploadImage={archiveUser ? (file) => uploadMemoImage(archiveUser.uid, file) : undefined}
              onBack={() => {
                draftNoteIdRef.current = null;
                setPrefilledDate(null);
                setScreen('DASHBOARD');
              }}
            />
          )}

          {/* Only screens without a bottom-nav tab (SEARCH) fall through to the shared overlay */}
          {!SCREEN_TO_MOBILE_TAB[screen] && screen !== 'EDITOR' && (
            <div className="flex-1 flex flex-col min-h-0">
              {renderOverlayScreen()}
            </div>
          )}
        </div>
        </>
      )}

      {/* Ambient paper texture layer across the entire app */}
      {screen !== 'SPLASH' && (
        <div className="fixed inset-0 pointer-events-none opacity-[0.02] mix-blend-multiply bg-[url('https://www.transparenttextures.com/patterns/natural-paper.png')] z-50" />
      )}

      {/* Settings Panel Modal popover */}
      {showSettingsModal && (
        <SettingsModal 
          onClose={() => setShowSettingsModal(false)}
          profileImage={profileImage}
          onUpdateProfileImage={async (file) => {
            if (!archiveUser) throw new Error('로그인 후 프로필 이미지를 저장할 수 있습니다.');
            const imageUrl = await uploadMemoProfileImage(archiveUser.uid, file);
            setProfileImage(imageUrl);
            await saveUserSettings(archiveUser.uid, { darkMode, profileImage: imageUrl, notificationSettings });
            setArchiveStatus('프로필 이미지가 자료실 Storage에 저장되었습니다.');
          }}
          groups={groups}
          onRenameGroup={handleRenameFolder}
          onReorderGroup={handleReorderGroup}
          archiveUserEmail={archiveUser?.email || ''}
          archiveStatus={archiveStatus}
          notificationSettings={notificationSettings}
          onNotificationSettingsChange={(next) => {
            setNotificationSettings(next);
            if (archiveUser) saveUserSettings(archiveUser.uid, { darkMode, profileImage, notificationSettings: next }).catch((error) => reportSaveError(error, '설정 저장에 실패했습니다.'));
          }}
          onRequestNotificationPermission={notifications.requestPermission}
          notificationsSupported={notifications.supported}
          supabaseConfigured={isSupabaseConfigured}
          onArchiveLogin={async (email, password) => {
            setArchiveStatus('자료실 계정에 로그인하는 중입니다.');
            try {
              await loginArchiveAccount(email, password);
              setArchiveStatus('자료실 계정에 로그인했습니다.');
            } catch (error) {
              setArchiveStatus(error instanceof Error ? error.message : '로그인에 실패했습니다.');
            }
          }}
          onArchiveLogout={async () => {
            await logoutArchiveAccount();
            setArchiveStatus('자료실 계정에서 로그아웃했습니다.');
          }}
          onArchivePasswordReset={async (email) => {
            await resetArchivePassword(email);
            setArchiveStatus('비밀번호 재설정 메일을 보냈습니다.');
          }}
          isInstallable={!!deferredPrompt}
          onInstall={handleInstallApp}
          darkMode={darkMode}
          onToggleDarkMode={handleToggleDarkMode}
        />
      )}

      {schedulePopup.open && (
        <SchedulePopupModal data={schedulePopup.data} onClose={schedulePopup.close} />
      )}
    </div>
  );
}
