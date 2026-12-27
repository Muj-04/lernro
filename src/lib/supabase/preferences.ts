import { sb, userId } from './dbShared';

// ── User Preferences ─────────────────────────────────────────────────────────

export interface DbUserPreferences {
  theme?: string;
  font_size?: string;
  font_family?: string;
  view_mode?: string;
  default_zoom?: number;
  default_bg?: string;
  notif_room_join?: boolean;
}

export async function loadUserPreferences(): Promise<DbUserPreferences | null> {
  const uid = await userId(); if (!uid) return null;
  const { data } = await sb()
    .from('user_preferences')
    .select('*')
    .eq('user_id', uid)
    .maybeSingle();
  return data ?? null;
}

export async function saveUserPreferences(prefs: Partial<DbUserPreferences>): Promise<void> {
  const uid = await userId(); if (!uid) return;
  await sb().from('user_preferences').upsert(
    { user_id: uid, ...prefs, updated_at: new Date().toISOString() },
    { onConflict: 'user_id' },
  );
}

export async function saveDocumentOrder(orderedIds: string[]): Promise<void> {
  const uid = await userId(); if (!uid) return;
  await sb().from('user_preferences').upsert(
    { user_id: uid, document_order: orderedIds, updated_at: new Date().toISOString() },
    { onConflict: 'user_id' },
  );
}

export async function loadDocumentOrder(): Promise<string[] | null> {
  const uid = await userId(); if (!uid) return null;
  const { data } = await sb()
    .from('user_preferences')
    .select('document_order')
    .eq('user_id', uid)
    .maybeSingle();
  const order = data?.document_order;
  return Array.isArray(order) ? (order as string[]) : null;
}

// ── User Settings (language / study goal / privacy) ───────────────────────────

export interface UserAppSettings {
  language: 'en' | 'ar';
  dailyStudyGoalHours: number;
  communityVisibility: 'everyone' | 'friends' | 'only_me';
}

const DEFAULT_SETTINGS: UserAppSettings = { language: 'en', dailyStudyGoalHours: 2, communityVisibility: 'everyone' };

/**
 * The saved settings, or null when they could not be read. null is not the
 * same as "nothing saved yet": a screen that lets the person save must not
 * show the defaults in that case, or saving would write them over the real
 * choice (a private profile would become visible to everyone).
 */
export async function readUserSettings(): Promise<UserAppSettings | null> {
  const uid = await userId().catch(() => null);
  if (!uid) return null;
  const { data, error } = await sb().from('user_settings').select('*').eq('user_id', uid).maybeSingle();
  if (error) { console.error('[DB] readUserSettings error:', error.message); return null; }
  return {
    language: (data?.language ?? DEFAULT_SETTINGS.language) as 'en' | 'ar',
    dailyStudyGoalHours: data?.daily_study_goal_hours ?? DEFAULT_SETTINGS.dailyStudyGoalHours,
    communityVisibility: (data?.community_visibility ?? DEFAULT_SETTINGS.communityVisibility) as 'everyone' | 'friends' | 'only_me',
  };
}

/** The saved settings, or the defaults when there are none or they could not be read. For display only. */
export async function getUserSettings(): Promise<UserAppSettings> {
  return (await readUserSettings()) ?? { ...DEFAULT_SETTINGS };
}

/** True when the settings were stored. */
export async function saveUserSettings(settings: Partial<UserAppSettings>): Promise<boolean> {
  const uid = await userId().catch(() => null); if (!uid) return false;
  const update: Record<string, unknown> = { user_id: uid, updated_at: new Date().toISOString() };
  if (settings.language !== undefined) update.language = settings.language;
  if (settings.dailyStudyGoalHours !== undefined) update.daily_study_goal_hours = settings.dailyStudyGoalHours;
  if (settings.communityVisibility !== undefined) update.community_visibility = settings.communityVisibility;
  const { error } = await sb().from('user_settings').upsert(update, { onConflict: 'user_id' });
  if (error) console.error('[DB] saveUserSettings error:', error.message);
  return !error;
}

