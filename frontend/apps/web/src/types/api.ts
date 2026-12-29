/* Written by scripts/generate-api-types.mjs from the C# records — do not edit; run `pnpm types`. */

import type { PasswordPolicyDto } from './auth';

export type ClinicalTemplateKind = 'consultation' | 'followUp' | 'nursing' | 'procedure';
export type LetterKind = 'referral' | 'general';
export type AppointmentStatus = 'scheduled' | 'checkedIn' | 'inConsultation' | 'completed' | 'cancelled' | 'noShow';
export type EncounterStatus = 'draft' | 'inProgress' | 'pendingReview' | 'signed' | 'amended' | 'cancelled';
export type FollowUpStatus = 'planned' | 'booked' | 'completed' | 'cancelled';
export type PrescriptionStatus = 'draft' | 'signed' | 'dispensed' | 'cancelled';
export type MealTiming = 'any' | 'beforeMeal' | 'withMeal' | 'afterMeal' | 'emptyStomach';
export type LabOrderStatus = 'requested' | 'scheduled' | 'sampleCollected' | 'inProgress' | 'resultEntered' | 'verified' | 'released' | 'cancelled';
export type DocumentType = 'medicalReport' | 'labReport' | 'xRay' | 'ultrasound' | 'imaging' | 'referral' | 'discharge' | 'consent' | 'other';
export type DocumentAccess = 'clinical' | 'restricted';
export type Gender = 'unknown' | 'male' | 'female' | 'other';
export type HistoryKind = 'medical' | 'surgical' | 'family' | 'medication' | 'immunization' | 'social';
export type AllergyCategory = 'drug' | 'food' | 'environment' | 'other';
export type AllergySeverity = 'mild' | 'moderate' | 'severe';
export type ConsentType = 'treatment' | 'dataProcessing' | 'portalAccess' | 'informationSharing' | 'procedure';
export type BranchType = 'clinic' | 'laboratory';

export interface AppointmentDto {
  id: number;
  number: string;
  patientId: number;
  patientName: string;
  patientCode: string;
  doctorId: number;
  doctorName: string;
  branchId: number;
  branchName: string;
  startsAt: string;
  endsAt: string;
  reason: string | null;
  status: AppointmentStatus;
  checkedInAt: string | null;
  cancelReason: string | null;
  encounterId: number | null;
}

export interface BookAppointmentRequest {
  patientId: number;
  doctorId: number;
  branchId: number | null;
  startsAt: string;
  minutes: number | null;
  reason: string | null;
  followUpId?: number | null;
}

export interface CancelAppointmentRequest {
  reason: string | null;
  noShow: boolean;
}

export interface DiagnosisDto {
  id: number;
  code: string;
  name: string;
  category: string | null;
  isActive: boolean;
}

export interface SaveDiagnosisRequest {
  code: string;
  name: string;
  category: string | null;
  isActive?: boolean;
}

export interface MedicineDto {
  id: number;
  name: string;
  genericName: string | null;
  strength: string | null;
  form: string | null;
  route: string | null;
  manufacturer: string | null;
  isActive: boolean;
}

export interface SaveMedicineRequest {
  name: string;
  genericName: string | null;
  strength: string | null;
  form: string | null;
  route: string | null;
  manufacturer: string | null;
  isActive?: boolean;
}

export interface LabTestDto {
  id: number;
  code: string;
  name: string;
  category: string | null;
  sample: string | null;
  unit: string | null;
  rangeLow: string | null;
  rangeHigh: string | null;
  rangeText: string | null;
  isActive: boolean;
}

export interface SaveLabTestRequest {
  code: string;
  name: string;
  category: string | null;
  sample: string | null;
  unit: string | null;
  rangeLow: string | null;
  rangeHigh: string | null;
  rangeText: string | null;
  isActive?: boolean;
}

export interface ClinicalTemplateDto {
  id: number;
  name: string;
  kind: ClinicalTemplateKind;
  speciality: string | null;
  sections: TemplateSection[];
  isActive: boolean;
}

export interface SaveClinicalTemplateRequest {
  name: string;
  kind: ClinicalTemplateKind;
  speciality: string | null;
  sections: TemplateSection[];
  isActive?: boolean;
}

export interface PrescriptionTemplateDto {
  id: number;
  name: string;
  isShared: boolean;
  items: PrescriptionLine[];
}

export interface SavePrescriptionTemplateRequest {
  name: string;
  isShared: boolean;
  items: PrescriptionLine[];
}

export interface DoctorDto {
  id: number;
  userId: number | null;
  username: string | null;
  displayName: string;
  speciality: string | null;
  qualifications: string | null;
  registrationNumber: string | null;
  phone: string | null;
  email: string | null;
  visitMinutes: number;
  letterPadId: number | null;
  signatureUrl: string | null;
  isActive: boolean;
}

export interface SaveDoctorRequest {
  userId: number | null;
  displayName: string;
  speciality: string | null;
  qualifications: string | null;
  registrationNumber: string | null;
  phone: string | null;
  email: string | null;
  visitMinutes: number;
  letterPadId: number | null;
}

export interface TemplateField {
  key: string;
  label: string;
  type: string;
  required: boolean;
  options?: string[] | null;
  unit?: string | null;
}

export interface TemplateSection {
  key: string;
  title: string;
  fields: TemplateField[];
}

export interface DocumentDto {
  id: number;
  patientId: number;
  patientName: string;
  branchId: number;
  encounterId: number | null;
  labOrderId: number | null;
  title: string;
  type: DocumentType;
  access: DocumentAccess;
  fileName: string;
  contentType: string;
  size: number;
  createdAt: string;
  uploadedBy: string | null;
  verifiedAt: string | null;
  releasedAt: string | null;
}

export interface DocumentLinkDto {
  url: string;
  expiresAt: string;
  contentType: string;
}

export interface DescribeDocumentRequest {
  title: string;
  type: DocumentType;
  access: DocumentAccess;
}

export interface LetterDto {
  id: number;
  patientId: number;
  patientName: string;
  doctorId: number;
  doctorName: string;
  encounterId: number | null;
  kind: LetterKind;
  recipient: string;
  subject: string;
  body: string;
  writtenOn: string;
  withdrawnAt: string | null;
  withdrawnReason: string | null;
}

export interface WriteLetterRequest {
  patientId: number;
  branchId: number | null;
  encounterId: number | null;
  kind: LetterKind;
  recipient: string;
  subject: string;
  body: string;
}

export interface StartEncounterRequest {
  patientId: number | null;
  doctorId: number | null;
  branchId: number | null;
  appointmentId: number | null;
}

export interface DiagnosisLine {
  diagnosisId: number | null;
  code: string | null;
  name: string;
  isPrimary: boolean;
  isConfirmed: boolean;
  notes: string | null;
}

export interface SaveEncounterRequest {
  chiefComplaint: string | null;
  symptoms: string | null;
  historyOfPresentIllness: string | null;
  pastHistory: string | null;
  examination: string | null;
  findings: string | null;
  assessment: string | null;
  treatmentPlan: string | null;
  advice: string | null;
  doctorNotes: string | null;
  followUpOn: string | null;
  templateId: number | null;
  templateValues: string | null;
  diagnoses: DiagnosisLine[];
  rowVersion: string;
}

export interface AmendEncounterRequest {
  section: string;
  text: string | null;
  reason: string;
}

export interface AmendmentDto {
  id: number;
  section: string;
  before: string | null;
  after: string | null;
  reason: string;
  userName: string;
  at: string;
}

export interface EncounterDto {
  id: number;
  number: string;
  patientId: number;
  patientName: string;
  patientCode: string;
  doctorId: number;
  doctorName: string;
  branchId: number;
  branchName: string;
  appointmentId: number | null;
  startedAt: string;
  visitDate: string;
  status: EncounterStatus;
  chiefComplaint: string | null;
  symptoms: string | null;
  historyOfPresentIllness: string | null;
  pastHistory: string | null;
  examination: string | null;
  findings: string | null;
  assessment: string | null;
  treatmentPlan: string | null;
  advice: string | null;
  doctorNotes: string | null;
  followUpOn: string | null;
  templateId: number | null;
  templateValues: string | null;
  diagnoses: DiagnosisLine[];
  amendments: AmendmentDto[];
  signedAt: string | null;
  releasedAt: string | null;
  cancelReason: string | null;
  rowVersion: string;
  isMine: boolean;
  isIntact: boolean | null;
}

export interface FollowUpDto {
  id: number;
  patientId: number;
  patientName: string;
  doctorId: number;
  doctorName: string;
  branchId: number;
  encounterId: number | null;
  appointmentId: number | null;
  dueOn: string;
  goals: string | null;
  instructions: string | null;
  status: FollowUpStatus;
  outcome: string | null;
}

export interface PlanFollowUpRequest {
  patientId: number;
  doctorId: number | null;
  branchId: number | null;
  encounterId: number | null;
  dueOn: string;
  goals: string | null;
  instructions: string | null;
}

export interface CloseFollowUpRequest {
  completed: boolean;
  outcome: string | null;
}

export interface RecordVitalsRequest {
  patientId: number;
  encounterId: number | null;
  branchId: number | null;
  measuredAt: string | null;
  systolic: number | null;
  diastolic: number | null;
  pulse: number | null;
  temperatureC: string | null;
  respiratoryRate: number | null;
  spo2: number | null;
  weightKg: string | null;
  heightCm: string | null;
  glucoseMgDl: string | null;
  painScore: number | null;
  notes: string | null;
}

export interface VitalSetDto {
  id: number;
  measuredAt: string;
  systolic: number | null;
  diastolic: number | null;
  pulse: number | null;
  temperatureC: string | null;
  respiratoryRate: number | null;
  spo2: number | null;
  weightKg: string | null;
  heightCm: string | null;
  bmi: string | null;
  glucoseMgDl: string | null;
  painScore: number | null;
  notes: string | null;
  recordedBy: string | null;
  voidedAt: string | null;
  voidReason: string | null;
}

export interface LabItemDto {
  id: number;
  labTestId: number;
  testCode: string;
  testName: string;
  unit: string | null;
  rangeLow: string | null;
  rangeHigh: string | null;
  rangeText: string | null;
  result: string | null;
  resultNotes: string | null;
  flag: string | null;
}

export interface LabOrderDto {
  id: number;
  number: string;
  patientId: number;
  patientName: string;
  patientCode: string;
  doctorId: number;
  doctorName: string;
  branchId: number;
  encounterId: number | null;
  laboratory: string | null;
  isUrgent: boolean;
  notes: string | null;
  status: LabOrderStatus;
  requestedAt: string;
  scheduledFor: string | null;
  collectedAt: string | null;
  sampleInfo: string | null;
  enteredAt: string | null;
  enteredBy: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  releasedAt: string | null;
  cancelReason: string | null;
  items: LabItemDto[];
  isMine: boolean;
  enteredByMe: boolean;
  rowVersion: string;
}

export interface RequestLabRequest {
  patientId: number;
  doctorId: number | null;
  branchId: number | null;
  encounterId: number | null;
  laboratory: string | null;
  isUrgent: boolean;
  notes: string | null;
  scheduledFor: string | null;
  testIds: number[];
}

export interface CollectSampleRequest {
  sampleInfo: string | null;
}

export interface LabResultLine {
  itemId: number;
  result: string | null;
  notes: string | null;
}

export interface EnterResultsRequest {
  results: LabResultLine[];
  rowVersion: string;
}

export interface LabNoticeDto {
  id: number;
  number: string;
  patientId: number;
  patientName: string;
  verifiedAt: string;
  hasFlags: boolean;
  isUrgent: boolean;
}

export interface LabTrendPointDto {
  at: string;
  value: string;
  unit: string | null;
  flag: string | null;
}

export interface PadElementDto {
  kind: string;
  field: string;
  text: string | null;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  fontPt: number;
  bold: boolean;
  italic: boolean;
  align: string;
  color: string;
  preprinted?: boolean;
}

export interface PadBodyDto {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
  fontPt: number;
  font: string;
  layout?: string;
  sideMm?: number;
  urdu?: boolean;
}

export interface LetterPadDto {
  id: number;
  name: string;
  widthMm: number;
  heightMm: number;
  body: PadBodyDto;
  elements: PadElementDto[];
  isDefault: boolean;
  isActive: boolean;
  rowVersion: string;
}

export interface SaveLetterPadRequest {
  name: string;
  widthMm: number;
  heightMm: number;
  body: PadBodyDto;
  elements: PadElementDto[];
  rowVersion?: string | null;
}

export interface PadPictureDto {
  reference: string;
}

export interface SavePatientRequest {
  fullName: string;
  dateOfBirth: string | null;
  gender: Gender;
  bloodGroup: string | null;
  phone: string | null;
  email: string | null;
  nationalId: string | null;
  address: string | null;
  city: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelation: string | null;
  branchId: number | null;
  notes: string | null;
  allowEmail: boolean;
  allowSms: boolean;
  rowVersion?: string | null;
  confirmedNew?: boolean;
}

export interface PatientDto {
  id: number;
  code: string;
  fullName: string;
  dateOfBirth: string | null;
  gender: Gender;
  bloodGroup: string | null;
  phone: string | null;
  email: string | null;
  nationalId: string | null;
  address: string | null;
  city: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelation: string | null;
  branchId: number | null;
  branchName: string | null;
  notes: string | null;
  allowEmail: boolean;
  allowSms: boolean;
  isActive: boolean;
  createdAt: string;
  rowVersion: string;
  photoUrl: string | null;
  emergencyUntil: string | null;
}

export interface HistoryEntryDto {
  id: number;
  kind: HistoryKind;
  title: string;
  details: string | null;
  relation: string | null;
  occurredOn: string | null;
  isCurrent: boolean;
  createdAt: string;
}

export interface SaveHistoryEntryRequest {
  kind: HistoryKind;
  title: string;
  details: string | null;
  relation: string | null;
  occurredOn: string | null;
  isCurrent: boolean;
}

export interface AllergyDto {
  id: number;
  substance: string;
  category: AllergyCategory;
  severity: AllergySeverity;
  reaction: string | null;
  notedOn: string | null;
  isActive: boolean;
}

export interface SaveAllergyRequest {
  substance: string;
  category: AllergyCategory;
  severity: AllergySeverity;
  reaction: string | null;
  notedOn: string | null;
  isActive: boolean;
}

export interface ConditionDto {
  id: number;
  diagnosisId: number | null;
  code: string | null;
  name: string;
  onsetOn: string | null;
  resolvedOn: string | null;
  notes: string | null;
}

export interface SaveConditionRequest {
  diagnosisId: number | null;
  name: string;
  onsetOn: string | null;
  resolvedOn: string | null;
  notes: string | null;
}

export interface PatientBackgroundDto {
  allergies: AllergyDto[];
  conditions: ConditionDto[];
  history: HistoryEntryDto[];
  medicines: CurrentMedicineDto[];
}

export interface CurrentMedicineDto {
  name: string;
  dose: string | null;
  frequency: string | null;
  duration: string | null;
  issuedOn: string;
  doctorName: string;
}

export interface ConsentDto {
  id: number;
  type: ConsentType;
  givenBy: string;
  notes: string | null;
  givenAt: string;
  withdrawnAt: string | null;
  withdrawnReason: string | null;
}

export interface GiveConsentRequest {
  type: ConsentType;
  givenBy: string;
  notes: string | null;
}

export interface ReasonRequest {
  reason: string;
}

export interface TimelineItemDto {
  kind: string;
  id: number;
  at: string;
  title: string;
  detail: string | null;
  status: string | null;
  doctorName: string | null;
  branchName: string | null;
}

export interface PortalAccessDto {
  hasAccount: boolean;
  isActive: boolean;
  login: string | null;
  lastLoginAt: string | null;
  hasConsent: boolean;
}

export interface PortalPasswordDto {
  login: string;
  oneTimePassword: string;
}

export interface PortalLoginRequest {
  login: string;
}

export interface PortalLogin {
  login: string;
  password: string;
}

export interface PortalChangePassword {
  currentPassword: string;
  newPassword: string;
}

export interface PortalMeDto {
  fullName: string;
  code: string;
  dateOfBirth: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  allowEmail: boolean;
  allowSms: boolean;
  mustChangePassword: boolean;
  clinicName: string;
  password: PasswordPolicyDto;
}

export interface SavePortalContact {
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  allowEmail: boolean;
  allowSms: boolean;
}

export interface PortalRecordDto {
  kind: string;
  id: number;
  at: string;
  title: string;
  detail: string | null;
  doctorName: string | null;
}

export interface PortalAppointmentDto {
  id: number;
  startsAt: string;
  doctorName: string;
  branchName: string;
  status: AppointmentStatus;
  reason: string | null;
}

export interface PortalOverviewDto {
  appointments: PortalAppointmentDto[];
  records: PortalRecordDto[];
}

export interface PrescriptionDto {
  id: number;
  number: string;
  patientId: number;
  patientName: string;
  patientCode: string;
  doctorId: number;
  doctorName: string;
  branchId: number;
  encounterId: number | null;
  issuedOn: string;
  status: PrescriptionStatus;
  notes: string | null;
  items: PrescriptionLine[];
  signedAt: string | null;
  releasedAt: string | null;
  dispensedAt: string | null;
  cancelReason: string | null;
  allergyOverride: string | null;
  rowVersion: string;
  isMine: boolean;
  alerts: AllergyAlertDto[];
  notesUrdu: string | null;
}

export interface AllergyAlertDto {
  medicine: string;
  substance: string;
  severity: AllergySeverity;
  reaction: string | null;
}

export interface SavePrescriptionRequest {
  patientId: number;
  doctorId: number | null;
  branchId: number | null;
  encounterId: number | null;
  notes: string | null;
  items: PrescriptionLine[];
  rowVersion?: string | null;
  notesUrdu?: string | null;
}

export interface PrescriptionWritingDto {
  urdu: boolean;
}

export interface SignPrescriptionRequest {
  allergyOverride: string | null;
}

export interface PrintTableDto {
  columns: string[];
  rows: ((string | null)[])[];
}

export interface PrintSectionDto {
  heading: string | null;
  text?: string | null;
  table?: PrintTableDto | null;
}

export interface PrintMedicineDto {
  form: string | null;
  name: string;
  generic: string | null;
  strength: string | null;
  dose: string | null;
  taken: string | null;
  urdu: string | null;
}

export interface PrintPairDto {
  english: string;
  urdu: string | null;
}

export interface PrintRxDto {
  diagnoses: string[];
  vitals: string[];
  examination: string | null;
  medicines: PrintMedicineDto[];
  advice: PrintPairDto[];
  followUp: PrintPairDto | null;
}

export interface PrintDocumentDto {
  kind: string;
  title: string;
  watermark: string | null;
  pad: LetterPadDto;
  tokens: Record<string, string | null>;
  logoPath: string | null;
  signatureUrl: string | null;
  sections: PrintSectionDto[];
  rx?: PrintRxDto | null;
}

export interface DashboardPeriodDto {
  from: string;
  to: string;
  previousFrom: string;
  previousTo: string;
  branchId: number | null;
  granularity: string;
}

export interface DashboardTodayDto {
  date: string;
  appointments: number;
  waiting: number;
  inConsultation: number;
  completed: number;
}

export interface DashboardPatientsDto {
  total: number;
  new: number;
  previousNew: number;
}

export interface DashboardClinicalDto {
  consultations: number;
  previousConsultations: number;
  unsigned: number;
  myUnsigned: number;
  followUpsDue: number;
  followUpsOverdue: number;
}

export interface DashboardLabDto {
  open: number;
  awaitingVerification: number;
  urgent: number;
  myUnseen: number;
}

export interface DashboardSummaryDto {
  period: DashboardPeriodDto;
  today: DashboardTodayDto | null;
  patients: DashboardPatientsDto | null;
  clinical: DashboardClinicalDto | null;
  laboratory: DashboardLabDto | null;
}

export interface DashboardPointDto {
  period: string;
  count: number;
}

export interface DashboardSliceDto {
  name: string;
  count: number;
}

export interface DashboardChartsDto {
  period: DashboardPeriodDto;
  consultations: DashboardPointDto[] | null;
  appointments: DashboardSliceDto[] | null;
  diagnoses: DashboardSliceDto[] | null;
  doctors: DashboardSliceDto[] | null;
}

export interface BranchDto {
  id: number;
  code: string;
  name: string;
  type: BranchType;
  address: string | null;
  phone: string | null;
  isDefault: boolean;
  isActive: boolean;
  createdAt: string;
}

export interface SaveBranchRequest {
  code: string;
  name: string;
  type: BranchType;
  address: string | null;
  phone: string | null;
}

export interface PortalUrlDto {
  url: string;
}

export interface PrescriptionLine {
  medicineId: number | null;
  medicineName: string;
  genericName: string | null;
  strength: string | null;
  form: string | null;
  dose: string | null;
  route: string | null;
  frequency: string | null;
  duration: string | null;
  quantity: string | null;
  meal: MealTiming;
  instructions: string | null;
  instructionsUrdu?: string | null;
}
