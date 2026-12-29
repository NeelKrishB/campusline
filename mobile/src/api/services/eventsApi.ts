import { apiRequest, buildQuery, resolveV1Path } from '../http';
import {
  appendFileToFormData,
  downloadAuthenticatedFile,
  IMAGE_UPLOAD_RULE,
  PickedUploadFile,
  uploadMultipart,
  validatePickedFile,
} from '../multipart';
import type {
  AdminEventOverviewOut,
  EventAnalyticsOut,
  EventConflictCheckOut,
  EventCreateRequest,
  EventOut,
  EventTimeFilter,
  EventUpdateRequest,
  RegistrationOut,
  SheetVersionOut,
  TeamOut,
} from '../types';

export interface ListEventsParams {
  q?: string;
  club_id?: string | null;
  category?: string | null;
  time_filter?: EventTimeFilter;
  bookmarked_only?: boolean;
  registered_only?: boolean;
  include_drafts?: boolean;
}

export const eventsApi = {
  listEvents: (params: ListEventsParams = {}, signal?: AbortSignal) => {
    const qs = buildQuery({
      q: params.q?.trim() || undefined,
      club_id: params.club_id || undefined,
      category: params.category || undefined,
      time_filter: params.time_filter && params.time_filter !== 'all' ? params.time_filter : undefined,
      bookmarked_only: params.bookmarked_only ? true : undefined,
      registered_only: params.registered_only ? true : undefined,
      include_drafts: params.include_drafts ? true : undefined,
    });
    return apiRequest<EventOut[]>(`/events${qs}`, { signal });
  },

  getEvent: (eventId: string) =>
    apiRequest<EventOut>(`/events/${encodeURIComponent(eventId)}`),

  checkConflicts: (
    params: {
      club_id: string;
      venue: string;
      start_at: string;
      end_at: string;
      exclude_event_id?: string | null;
      parent_event_id?: string | null;
    },
    signal?: AbortSignal
  ) => {
    const qs = buildQuery({
      club_id: params.club_id,
      venue: params.venue,
      start_at: params.start_at,
      end_at: params.end_at,
      exclude_event_id: params.exclude_event_id || undefined,
      parent_event_id: params.parent_event_id || undefined,
    });
    return apiRequest<EventConflictCheckOut>(`/events/check-conflicts${qs}`, { signal });
  },

  createEvent: (payload: EventCreateRequest) =>
    apiRequest<EventOut>('/events', { method: 'POST', body: payload }),

  updateEvent: (eventId: string, payload: EventUpdateRequest) =>
    apiRequest<EventOut>(`/events/${encodeURIComponent(eventId)}`, {
      method: 'PATCH',
      body: payload,
    }),

  deleteOrCancelEvent: (eventId: string) =>
    apiRequest<{ id: string; result: 'deleted' | 'cancelled' }>(`/events/${encodeURIComponent(eventId)}`, {
      method: 'DELETE',
    }),

  bookmarkEvent: (eventId: string) =>
    apiRequest(`/events/${encodeURIComponent(eventId)}/bookmark`, { method: 'POST' }),

  unbookmarkEvent: (eventId: string) =>
    apiRequest(`/events/${encodeURIComponent(eventId)}/bookmark`, { method: 'DELETE' }),

  /**
   * Registers the current student for an event.
   * Per Backend V1 contract, full events automatically return `status: "waitlisted"`.
   * Paid events return `status: "pending_payment"` with `payment_order` & `reservation_expires_at`.
   */
  register: (eventId: string, body: { answers_json?: Record<string, any>; team_id?: string | null } = {}) =>
    apiRequest<RegistrationOut>(`/events/${encodeURIComponent(eventId)}/register`, {
      method: 'POST',
      body: {
        answers_json: body.answers_json ?? {},
        ...(body.team_id ? { team_id: body.team_id } : {}),
      },
    }),

  cancelRegistration: (eventId: string, regId: string) =>
    apiRequest<RegistrationOut>(
      `/events/${encodeURIComponent(eventId)}/registrations/${encodeURIComponent(regId)}/cancel`,
      { method: 'POST' }
    ),

  acceptWaitlistOffer: (eventId: string) =>
    apiRequest<RegistrationOut>(`/events/${encodeURIComponent(eventId)}/waitlist/accept`, {
      method: 'POST',
    }),

  // Teams
  listTeams: (eventId: string) =>
    apiRequest<TeamOut[]>(`/events/${encodeURIComponent(eventId)}/teams`),

  createTeam: (eventId: string, name: string) =>
    apiRequest<TeamOut>(`/events/${encodeURIComponent(eventId)}/teams`, {
      method: 'POST',
      body: { name: name.trim() },
    }),

  joinTeam: (eventId: string, inviteCode: string) =>
    apiRequest<TeamOut>(`/events/${encodeURIComponent(eventId)}/teams/join`, {
      method: 'POST',
      body: { invite_code: inviteCode.trim() },
    }),

  leaveTeam: (eventId: string, teamId: string) =>
    apiRequest(`/events/${encodeURIComponent(eventId)}/teams/${encodeURIComponent(teamId)}/leave`, {
      method: 'DELETE',
    }),

  // Registration Sheet, Snapshots & Authenticated Exports
  listRegistrations: (eventId: string, q?: string, signal?: AbortSignal) => {
    const qs = buildQuery({ q: q?.trim() || undefined });
    return apiRequest<RegistrationOut[]>(`/events/${encodeURIComponent(eventId)}/registrations${qs}`, {
      signal,
    });
  },

  updateRegistrationRow: (
    eventId: string,
    regId: string,
    payload: { sheet_notes?: string | null; od_marked?: boolean }
  ) =>
    apiRequest<RegistrationOut>(
      `/events/${encodeURIComponent(eventId)}/registrations/${encodeURIComponent(regId)}`,
      { method: 'PATCH', body: payload }
    ),

  createSheetSnapshot: (eventId: string, note?: string) => {
    const qs = buildQuery({ note: note?.trim() || undefined });
    return apiRequest<SheetVersionOut>(`/events/${encodeURIComponent(eventId)}/sheet/snapshot${qs}`, {
      method: 'POST',
    });
  },

  listSheetVersions: (eventId: string) =>
    apiRequest<SheetVersionOut[]>(`/events/${encodeURIComponent(eventId)}/sheet/versions`),

  restoreSheetVersion: (eventId: string, versionId: string) =>
    apiRequest<SheetVersionOut>(
      `/events/${encodeURIComponent(eventId)}/sheet/versions/${encodeURIComponent(versionId)}/restore`,
      { method: 'POST' }
    ),

  exportRegistrationsCsv: (eventId: string, titleSlug = 'event') =>
    downloadAuthenticatedFile(
      `/events/${encodeURIComponent(eventId)}/registrations/export`,
      `${titleSlug}_registrations.csv`,
      'text/csv'
    ),

  exportRegistrationsXlsx: (eventId: string, titleSlug = 'event') =>
    downloadAuthenticatedFile(
      `/events/${encodeURIComponent(eventId)}/registrations/export.xlsx`,
      `${titleSlug}_registrations.xlsx`,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    ),

  exportOdCsv: (eventId: string, titleSlug = 'event') =>
    downloadAuthenticatedFile(
      `/events/${encodeURIComponent(eventId)}/od/export`,
      `${titleSlug}_od_sheet.csv`,
      'text/csv'
    ),

  // Analytics & Overviews (count-only in Backend V1)
  getAnalytics: (eventId: string) =>
    apiRequest<EventAnalyticsOut>(`/events/${encodeURIComponent(eventId)}/analytics`),

  getFacultyActivityOverview: () =>
    apiRequest<any>('/events/faculty/activity-overview'),

  getAdminOverview: () =>
    apiRequest<AdminEventOverviewOut[]>('/events/admin/overview'),

  // Media Poster
  uploadPoster: (eventId: string, file: PickedUploadFile) => {
    validatePickedFile(file, IMAGE_UPLOAD_RULE);
    const fd = new FormData();
    appendFileToFormData(fd, 'file', file);
    return uploadMultipart<{ poster_file_id: string; content_type: string }>(
      `/events/${encodeURIComponent(eventId)}/poster`,
      fd
    );
  },

  getPosterPath: (eventId: string): string =>
    resolveV1Path(`/events/${encodeURIComponent(eventId)}/poster`),
};
