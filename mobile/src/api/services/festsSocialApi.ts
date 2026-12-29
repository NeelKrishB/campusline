import { apiRequest, buildQuery, resolveV1Path } from '../http';
import {
  appendFileToFormData,
  downloadAuthenticatedFile,
  IMAGE_UPLOAD_RULE,
  INSTITUTION_DOC_RULE,
  PickedUploadFile,
  uploadMultipart,
  validatePickedFile,
} from '../multipart';
import type { FestPassPurchaseOut, InstitutionApplicationOut } from '../types';

export const festsSocialApi = {
  // ---------------- Profile & Avatar ----------------
  getMyProfile: () => apiRequest<any>('/profile/me'),

  updateMyProfile: (payload: {
    headline?: string | null;
    bio?: string | null;
    skills?: string[];
    certifications?: string[];
    experience?: string[];
    internships?: string[];
    github_url?: string | null;
    linkedin_url?: string | null;
  }) =>
    apiRequest<any>('/profile/me', { method: 'PUT', body: payload }),

  uploadMyAvatar: (file: PickedUploadFile) => {
    validatePickedFile(file, IMAGE_UPLOAD_RULE);
    const fd = new FormData();
    appendFileToFormData(fd, 'file', file);
    return uploadMultipart<{ avatar_file_id: string; content_type: string }>('/profile/avatar', fd);
  },

  getAvatarPath: (userId?: string): string =>
    resolveV1Path(userId ? `/profile/avatar/${encodeURIComponent(userId)}` : '/profile/avatar'),

  // ---------------- Calendar ----------------
  getCalendar: (scope: 'personal' | 'bookmarked' | 'college' | 'fests' | 'responsibilities' = 'college') =>
    apiRequest<any[]>(`/calendar${buildQuery({ scope })}`),

  // ---------------- Teammates ----------------
  listTeammates: (eventId?: string) =>
    apiRequest<any[]>(`/teammates${buildQuery({ event_id: eventId })}`),

  createTeammatePost: (payload: {
    event_id: string;
    title: string;
    description: string;
    needed_skills: string[];
    slots_needed: number;
  }) =>
    apiRequest('/teammates', { method: 'POST', body: payload }),

  closeTeammatePost: (postId: string) =>
    apiRequest(`/teammates/${encodeURIComponent(postId)}/close`, { method: 'PATCH' }),

  listMyTeammateRequests: () =>
    apiRequest<any[]>('/teammates/requests'),

  sendTeammateRequest: (postId: string, message: string) =>
    apiRequest(`/teammates/${encodeURIComponent(postId)}/requests`, {
      method: 'POST',
      body: { message },
    }),

  decideTeammateRequest: (requestId: string, decision: 'accepted' | 'rejected') =>
    apiRequest(`/teammates/requests/${encodeURIComponent(requestId)}/decision`, {
      method: 'POST',
      body: { decision },
    }),

  // ---------------- Fests (excludes /coordinators due to BL-01 PG RLS bug) ----------------
  listFests: () => apiRequest<any[]>('/fests'),

  createFest: (payload: Record<string, any>) =>
    apiRequest('/fests', { method: 'POST', body: payload }),

  updateFest: (festId: string, payload: Record<string, any>) =>
    apiRequest(`/fests/${encodeURIComponent(festId)}`, { method: 'PATCH', body: payload }),

  checkFestConflicts: (params: { start_at: string; end_at: string; exclude_fest_id?: string }) =>
    apiRequest<any>(`/fests/check-conflicts${buildQuery(params)}`),

  getFestAnalytics: (festId: string) =>
    apiRequest<any>(`/fests/${encodeURIComponent(festId)}/analytics`),

  linkFestSubEvent: (festId: string, eventId: string) =>
    apiRequest(`/fests/${encodeURIComponent(festId)}/sub-events/${encodeURIComponent(eventId)}`, {
      method: 'POST',
    }),

  exportFestOdCsv: (festId: string, slug = 'fest') =>
    downloadAuthenticatedFile(
      `/fests/${encodeURIComponent(festId)}/od/export`,
      `${slug}_od_sheet.csv`,
      'text/csv'
    ),

  listMyFestPasses: () =>
    apiRequest<FestPassPurchaseOut[]>('/fests/my-passes'),

  purchaseFestPass: (passId: string, selectedEventIds: string[] = []) =>
    apiRequest<any>(`/fests/passes/${encodeURIComponent(passId)}/purchase`, {
      method: 'POST',
      body: { selected_event_ids: selectedEventIds },
    }),

  cancelFestPassPurchase: (purchaseId: string) =>
    apiRequest(`/fests/passes/purchases/${encodeURIComponent(purchaseId)}/cancel`, {
      method: 'POST',
    }),

  // ---------------- Public Institution Onboarding (uses X-Status-Token header) ----------------
  submitInstitutionApplication: (payload: Record<string, any>) =>
    apiRequest<{ application: InstitutionApplicationOut; status_token: string }>(
      '/institutions/applications',
      { method: 'POST', auth: false, body: payload }
    ),

  uploadInstitutionDocument: (
    appId: string,
    statusToken: string,
    docKind: string,
    file: PickedUploadFile
  ) => {
    validatePickedFile(file, INSTITUTION_DOC_RULE);
    const fd = new FormData();
    appendFileToFormData(fd, 'file', file);
    fd.append('doc_kind', docKind);
    return uploadMultipart(`/institutions/applications/${encodeURIComponent(appId)}/documents`, fd, {
      auth: false,
      headers: { 'X-Status-Token': statusToken.trim() },
    });
  },

  getInstitutionApplicationStatus: (statusToken: string) =>
    apiRequest<InstitutionApplicationOut>('/institutions/applications/status', {
      auth: false,
      headers: { 'X-Status-Token': statusToken.trim() },
    }),
};
