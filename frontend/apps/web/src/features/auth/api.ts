import { apiGet, apiPost } from '@/api/client';
import { API } from '@/api/endpoints';
import type {
  ChangePasswordRequest,
  LoginRequest,
  MeDto,
  PublicRegionalDto,
  SessionDto,
} from '@/types/auth';

/** The auth endpoints (docs/11 §1). Refresh lives in the API client, where it must be single-flight. */

export function loginRequest(body: LoginRequest): Promise<SessionDto> {
  return apiPost<SessionDto>(API.AUTH.LOGIN, body);
}

/** Opens a Medzivo Support visit with the code from the link the admin portal made (docs/27). */
export function enterSupportRequest(code: string): Promise<SessionDto> {
  return apiPost<SessionDto>(API.AUTH.SUPPORT, { code });
}

export function logoutRequest(): Promise<void> {
  return apiPost<void>(API.AUTH.LOGOUT);
}

export function fetchMe(): Promise<MeDto> {
  return apiGet<MeDto>(API.AUTH.ME);
}

export function changePasswordRequest(body: ChangePasswordRequest): Promise<SessionDto> {
  return apiPost<SessionDto>(API.AUTH.CHANGE_PASSWORD, body);
}

/** Anonymous: the business's name and how it writes things, for the sign-in page. */
export function fetchPublicRegional(signal?: AbortSignal): Promise<PublicRegionalDto> {
  return apiGet<PublicRegionalDto>(API.PUBLIC.REGIONAL, undefined, signal);
}
