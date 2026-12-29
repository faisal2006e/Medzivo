import { apiDelete, apiGet, apiPost, apiPut } from '@/api/client';
import { API } from '@/api/endpoints';
import type {
  EmailPreviewDto,
  EmailTemplateBody,
  EmailTemplateDto,
  EmailTemplateKind,
  EmailTemplateKindDto,
  SaveEmailTemplateRequest,
} from './types';

/** The emails a clinic designs (docs/33). Reading is Settings.View; changing is Settings.Update. */
export const emailApi = {
  kinds: (signal?: AbortSignal) =>
    apiGet<EmailTemplateKindDto[]>(API.EMAIL_TEMPLATES.KINDS, undefined, signal),

  list: (signal?: AbortSignal) =>
    apiGet<EmailTemplateDto[]>(API.EMAIL_TEMPLATES.LIST, undefined, signal),

  get: (id: number, signal?: AbortSignal) =>
    apiGet<EmailTemplateDto>(API.EMAIL_TEMPLATES.ONE(id), undefined, signal),

  create: (body: SaveEmailTemplateRequest) =>
    apiPost<EmailTemplateDto>(API.EMAIL_TEMPLATES.LIST, body),

  update: (id: number, body: SaveEmailTemplateRequest) =>
    apiPut<EmailTemplateDto>(API.EMAIL_TEMPLATES.ONE(id), body),

  makeDefault: (id: number) => apiPost<EmailTemplateDto>(API.EMAIL_TEMPLATES.DEFAULT(id)),

  remove: (id: number) => apiDelete<void>(API.EMAIL_TEMPLATES.ONE(id)),

  /** What it would look like, filled in with the examples the fields carry. */
  preview: (kind: EmailTemplateKind, body: EmailTemplateBody, signal?: AbortSignal) =>
    apiPost<EmailPreviewDto>(API.EMAIL_TEMPLATES.PREVIEW, { kind, body }, { signal }),
};
