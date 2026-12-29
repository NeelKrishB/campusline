import { apiRequest, buildQuery, resolveV1Path } from '../http';
import {
  appendFileToFormData,
  IMAGE_UPLOAD_RULE,
  PickedUploadFile,
  uploadMultipart,
  validatePickedFile,
} from '../multipart';
import type {
  AppointableClubRole,
  ClubApplicationOut,
  ClubDetailOut,
  ClubHandoverOut,
  ClubJoiningMode,
  ClubRoleInvitationOut,
  ClubRoleOut,
  ClubSummaryOut,
  ClubTeamOut,
  PageOut,
} from '../types';

export interface ListClubsParams {
  q?: string;
  category?: string;
  following_only?: boolean;
  member_only?: boolean;
  limit?: number;
  offset?: number;
}

export interface CreateClubPayload {
  name: string;
  slug?: string | null;
  short_tagline?: string | null;
  description?: string;
  category?: string;
  ticket_color?: string | null;
  joining_mode?: ClubJoiningMode;
  application_form_json?: Array<Record<string, any>>;
  faculty_coordinator_ids?: string[];
  faculty_advisor_ids?: string[];
  coordinator_note?: string | null;
}

export const clubsApi = {
  // Student & College Member Discovery
  listClubs: (params: ListClubsParams = {}, signal?: AbortSignal) => {
    const qs = buildQuery({
      q: params.q?.trim() || undefined,
      category: params.category || undefined,
      following_only: params.following_only ? true : undefined,
      member_only: params.member_only ? true : undefined,
      limit: params.limit ?? 100,
      offset: params.offset ?? 0,
    });
    return apiRequest<PageOut<ClubSummaryOut>>(`/clubs${qs}`, { signal });
  },

  getClub: (clubId: string) =>
    apiRequest<ClubDetailOut>(`/clubs/${encodeURIComponent(clubId)}`),

  recordVisit: (clubId: string) =>
    apiRequest<{ club_id: string; last_visited_at: string }>(
      `/clubs/${encodeURIComponent(clubId)}/visit`,
      { method: 'POST' }
    ),

  followClub: (clubId: string) =>
    apiRequest<{ club_id: string; is_following: boolean }>(
      `/clubs/${encodeURIComponent(clubId)}/follow`,
      { method: 'POST' }
    ),

  unfollowClub: (clubId: string) =>
    apiRequest<{ club_id: string; is_following: boolean }>(
      `/clubs/${encodeURIComponent(clubId)}/follow`,
      { method: 'DELETE' }
    ),

  joinOpenClub: (clubId: string) =>
    apiRequest<ClubRoleOut>(`/clubs/${encodeURIComponent(clubId)}/join`, { method: 'POST' }),

  applyToClub: (clubId: string, answersJson: Record<string, any>) =>
    apiRequest<ClubApplicationOut>(`/clubs/${encodeURIComponent(clubId)}/applications`, {
      method: 'POST',
      body: { answers_json: answersJson },
    }),

  listMyApplications: (limit = 50, offset = 0) =>
    apiRequest<PageOut<ClubApplicationOut>>(`/clubs/my/applications${buildQuery({ limit, offset })}`),

  withdrawApplication: (clubId: string, appId: string) =>
    apiRequest(`/clubs/${encodeURIComponent(clubId)}/applications/${encodeURIComponent(appId)}`, {
      method: 'DELETE',
    }),

  listMyMemberships: () =>
    apiRequest<ClubRoleOut[]>('/clubs/my/memberships'),

  // Club Management (`/manage/clubs`)
  /**
   * Creates a club (strictly `college_admin` in Backend V1).
   * BL-10 workaround: Backend V1's `create_club` ignores `joining_mode: "open"` on creation,
   * so if `"open"` was requested we immediately follow up with `PATCH /manage/clubs/{id}`.
   */
  createClub: async (payload: CreateClubPayload): Promise<ClubDetailOut> => {
    const created = await apiRequest<ClubDetailOut>('/manage/clubs', {
      method: 'POST',
      body: payload,
    });
    if (payload.joining_mode === 'open' && created.joining_mode !== 'open') {
      try {
        return await apiRequest<ClubDetailOut>(`/manage/clubs/${encodeURIComponent(created.id)}`, {
          method: 'PATCH',
          body: { joining_mode: 'open' },
        });
      } catch {
        return created;
      }
    }
    return created;
  },

  updateClub: (
    clubId: string,
    payload: Partial<{
      name: string;
      short_tagline: string | null;
      description: string;
      category: string;
      ticket_color: string | null;
      joining_mode: ClubJoiningMode;
      application_form_json: Array<Record<string, any>>;
      is_active: boolean;
    }>
  ) =>
    apiRequest<ClubDetailOut>(`/manage/clubs/${encodeURIComponent(clubId)}`, {
      method: 'PATCH',
      body: payload,
    }),

  updateApplicationForm: (clubId: string, applicationFormJson: Array<Record<string, any>>) =>
    apiRequest<ClubDetailOut>(`/manage/clubs/${encodeURIComponent(clubId)}/application-form`, {
      method: 'PUT',
      body: { application_form_json: applicationFormJson },
    }),

  togglePayments: (clubId: string, paymentsDisabled: boolean) =>
    apiRequest<ClubDetailOut>(`/manage/clubs/${encodeURIComponent(clubId)}/payments`, {
      method: 'PATCH',
      body: { payments_disabled: paymentsDisabled },
    }),

  listMembers: (clubId: string, limit = 100, offset = 0) =>
    apiRequest<PageOut<ClubRoleOut>>(
      `/manage/clubs/${encodeURIComponent(clubId)}/members${buildQuery({ limit, offset })}`
    ),

  listApplications: (clubId: string, statusFilter?: string, limit = 100, offset = 0) =>
    apiRequest<PageOut<ClubApplicationOut>>(
      `/manage/clubs/${encodeURIComponent(clubId)}/applications${buildQuery({
        status_filter: statusFilter,
        limit,
        offset,
      })}`
    ),

  decideApplication: (clubId: string, appId: string, decision: 'approved' | 'rejected', reviewNote?: string) =>
    apiRequest<ClubApplicationOut>(
      `/manage/clubs/${encodeURIComponent(clubId)}/applications/${encodeURIComponent(appId)}/decision`,
      {
        method: 'POST',
        body: { decision, review_note: reviewNote?.trim() || null },
      }
    ),

  updateRole: (
    clubId: string,
    roleId: string,
    payload: { custom_title?: string | null; permissions_json?: Record<string, boolean> | null }
  ) =>
    apiRequest<ClubRoleOut>(
      `/manage/clubs/${encodeURIComponent(clubId)}/roles/${encodeURIComponent(roleId)}`,
      { method: 'PATCH', body: payload }
    ),

  /** Removes a club role (or lets current user leave a club by passing their own roleId). */
  removeRole: (clubId: string, roleId: string, removalReason?: string) =>
    apiRequest<ClubRoleOut>(
      `/manage/clubs/${encodeURIComponent(clubId)}/roles/${encodeURIComponent(roleId)}`,
      {
        method: 'DELETE',
        body: { removal_reason: removalReason?.trim() || null },
      }
    ),

  updateCoordinatorLimits: (
    clubId: string,
    payload: { max_faculty_coordinators?: number; max_student_coordinators?: number }
  ) =>
    apiRequest(`/manage/clubs/${encodeURIComponent(clubId)}/limits`, {
      method: 'PATCH',
      body: payload,
    }),

  // Consent-based Club Role Invitations (replaces deprecated 409 POST /manage/clubs/{id}/roles)
  listClubInvitations: (clubId: string) =>
    apiRequest<ClubRoleInvitationOut[]>(`/manage/clubs/${encodeURIComponent(clubId)}/invitations`),

  sendRoleInvitation: (
    clubId: string,
    payload: {
      to_user_id: string;
      role: AppointableClubRole;
      custom_title?: string | null;
      note?: string | null;
      permissions_json?: Record<string, boolean>;
    }
  ) =>
    apiRequest<ClubRoleInvitationOut>(`/manage/clubs/${encodeURIComponent(clubId)}/invitations`, {
      method: 'POST',
      body: payload,
    }),

  cancelRoleInvitation: (clubId: string, inviteId: string) =>
    apiRequest(
      `/manage/clubs/${encodeURIComponent(clubId)}/invitations/${encodeURIComponent(inviteId)}/cancel`,
      { method: 'POST' }
    ),

  listMyRoleInvitations: () =>
    apiRequest<ClubRoleInvitationOut[]>('/clubs/my/invitations'),

  respondRoleInvitation: (inviteId: string, decision: 'accepted' | 'declined') =>
    apiRequest(`/clubs/invitations/${encodeURIComponent(inviteId)}/respond`, {
      method: 'POST',
      body: { decision },
    }),

  // Handovers
  listIncomingHandovers: () =>
    apiRequest<ClubHandoverOut[]>('/manage/clubs/handovers/incoming'),

  listClubHandovers: (clubId: string) =>
    apiRequest<ClubHandoverOut[]>(`/manage/clubs/${encodeURIComponent(clubId)}/handovers`),

  createHandover: (clubId: string, toUserId: string, note?: string) =>
    apiRequest<ClubHandoverOut>(`/manage/clubs/${encodeURIComponent(clubId)}/handovers`, {
      method: 'POST',
      body: { to_user_id: toUserId, note: note?.trim() || null },
    }),

  respondHandover: (clubId: string, handoverId: string, decision: 'accepted' | 'declined', note?: string) =>
    apiRequest<ClubHandoverOut>(
      `/manage/clubs/${encodeURIComponent(clubId)}/handovers/${encodeURIComponent(handoverId)}/respond`,
      { method: 'POST', body: { decision, note: note?.trim() || null } }
    ),

  cancelHandover: (clubId: string, handoverId: string, note?: string) =>
    apiRequest<ClubHandoverOut>(
      `/manage/clubs/${encodeURIComponent(clubId)}/handovers/${encodeURIComponent(handoverId)}/cancel`,
      { method: 'POST', body: { note: note?.trim() || null } }
    ),

  // Verticals / Teams
  listTeams: (clubId: string) =>
    apiRequest<ClubTeamOut[]>(`/clubs/${encodeURIComponent(clubId)}/teams`),

  createTeam: (
    clubId: string,
    payload: { name: string; description?: string; parent_vertical_id?: string | null }
  ) =>
    apiRequest<ClubTeamOut>(`/clubs/${encodeURIComponent(clubId)}/teams`, {
      method: 'POST',
      body: payload,
    }),

  inviteTeamMember: (
    teamId: string,
    payload: { user_id: string; position?: string; permissions_json?: Record<string, boolean> }
  ) =>
    apiRequest(`/clubs/teams/${encodeURIComponent(teamId)}/invite`, {
      method: 'POST',
      body: payload,
    }),

  listMyTeamInvitations: () =>
    apiRequest<any[]>('/clubs/my/team-invitations'),

  respondTeamInvitation: (teamId: string, decision: 'accepted' | 'declined') =>
    apiRequest(`/clubs/teams/${encodeURIComponent(teamId)}/respond`, {
      method: 'POST',
      body: { decision },
    }),

  updateTeamMember: (
    teamId: string,
    memberUserId: string,
    payload: { position?: string; permissions_json?: Record<string, boolean> }
  ) =>
    apiRequest(
      `/clubs/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(memberUserId)}`,
      { method: 'PATCH', body: payload }
    ),

  removeTeamMember: (teamId: string, memberUserId: string) =>
    apiRequest(
      `/clubs/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(memberUserId)}`,
      { method: 'DELETE' }
    ),

  // Club Logo Media
  uploadLogo: (clubId: string, file: PickedUploadFile) => {
    validatePickedFile(file, IMAGE_UPLOAD_RULE);
    const fd = new FormData();
    appendFileToFormData(fd, 'file', file);
    return uploadMultipart<{ logo_file_id: string; content_type: string }>(
      `/clubs/${encodeURIComponent(clubId)}/logo`,
      fd
    );
  },

  getLogoPath: (clubId: string): string =>
    resolveV1Path(`/clubs/${encodeURIComponent(clubId)}/logo`),
};
