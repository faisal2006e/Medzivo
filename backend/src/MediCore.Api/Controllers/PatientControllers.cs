using MediCore.Api.Authorization;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Features.Appointments;
using MediCore.Application.Features.Encounters;
using MediCore.Application.Features.Patients;
using Microsoft.AspNetCore.Mvc;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Api.Controllers;

[ApiController]
[Route("api/patients")]
public sealed class PatientsController(PatientService patients, PatientRecordService records, VitalsService vitals, GridService grids) : ControllerBase
{
    private const long MaxPhotoRequest = 6 * 1024 * 1024;

    [HttpGet]
    [HasPermission(P.Patient.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(PatientsGrid.Id, Request.ToGridRequest(), cancellationToken);

    [HttpGet("lookup")]
    [HasPermission(P.Patient.View)]
    public Task<LookupResult> Lookup([FromQuery] LookupRequest request, CancellationToken cancellationToken) => patients.LookupAsync(request, cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Patient.View)]
    public Task<PatientDto> Get(int id, CancellationToken cancellationToken) => patients.GetAsync(id, cancellationToken);

    [HttpPost]
    [HasPermission(P.Patient.Create)]
    public async Task<CreatedAtActionResult> Create(SavePatientRequest request, CancellationToken cancellationToken)
    {
        var patient = await patients.CreateAsync(request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = patient.Id }, patient);
    }

    [HttpPut("{id:int}")]
    [HasPermission(P.Patient.Update)]
    public Task<PatientDto> Update(int id, SavePatientRequest request, CancellationToken cancellationToken) => patients.UpdateAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/activate")]
    [HasPermission(P.Patient.Update)]
    public Task<PatientDto> Activate(int id, CancellationToken cancellationToken) => patients.SetActiveAsync(id, true, cancellationToken);

    [HttpPost("{id:int}/deactivate")]
    [HasPermission(P.Patient.Update)]
    public Task<PatientDto> Deactivate(int id, CancellationToken cancellationToken) => patients.SetActiveAsync(id, false, cancellationToken);

    [HttpDelete("{id:int}")]
    [HasPermission(P.Patient.Delete)]
    public async Task<NoContentResult> Delete(int id, CancellationToken cancellationToken)
    {
        await patients.DeleteAsync(id, cancellationToken);
        return NoContent();
    }

    [HttpPost("{id:int}/photo")]
    [HasPermission(P.Patient.Update)]
    [RequestSizeLimit(MaxPhotoRequest)]
    [RequestFormLimits(MultipartBodyLengthLimit = MaxPhotoRequest)]
    public async Task<PatientDto> SetPhoto(int id, IFormFile file, CancellationToken cancellationToken)
    {
        await using var content = file.OpenReadStream();
        return await patients.SetPhotoAsync(id, content, file.Length, cancellationToken);
    }

    [HttpDelete("{id:int}/photo")]
    [HasPermission(P.Patient.Update)]
    public Task<PatientDto> RemovePhoto(int id, CancellationToken cancellationToken) => patients.RemovePhotoAsync(id, cancellationToken);

    /* ── The clinical background ──────────────────────────────────────────── */

    [HttpGet("{id:int}/background")]
    [HasPermission(P.Clinical.View)]
    public Task<PatientBackgroundDto> Background(int id, CancellationToken cancellationToken) => records.BackgroundAsync(id, cancellationToken);

    /// <summary>For whoever writes a prescription, books a test or gives care: allergies alone, not the history.</summary>
    [HttpGet("{id:int}/allergies")]
    [HasPermission(P.Clinical.View, P.Prescription.View, P.Lab.View)]
    public Task<IReadOnlyList<AllergyDto>> Allergies(int id, CancellationToken cancellationToken) => records.AllergiesAsync(id, cancellationToken);

    [HttpGet("{id:int}/timeline")]
    [HasPermission(P.Clinical.View)]
    public Task<IReadOnlyList<TimelineItemDto>> Timeline(int id, [FromQuery] int? encounterId, CancellationToken cancellationToken) => records.TimelineAsync(id, encounterId, cancellationToken);

    [HttpGet("{id:int}/vitals")]
    [HasPermission(P.Clinical.View, P.Clinical.Vitals)]
    public Task<IReadOnlyList<VitalSetDto>> Vitals(int id, CancellationToken cancellationToken) => vitals.ForPatientAsync(id, cancellationToken);

    [HttpPost("{id:int}/history")]
    [HasPermission(P.Clinical.Update)]
    public Task<PatientBackgroundDto> AddHistory(int id, SaveHistoryEntryRequest request, CancellationToken cancellationToken) => ThenAsync(id, records.SaveHistoryAsync(id, null, request, cancellationToken), cancellationToken);

    [HttpPut("{id:int}/history/{entryId:int}")]
    [HasPermission(P.Clinical.Update)]
    public Task<PatientBackgroundDto> SaveHistory(int id, int entryId, SaveHistoryEntryRequest request, CancellationToken cancellationToken) => ThenAsync(id, records.SaveHistoryAsync(id, entryId, request, cancellationToken), cancellationToken);

    [HttpPost("{id:int}/allergies")]
    [HasPermission(P.Clinical.Update)]
    public Task<PatientBackgroundDto> AddAllergy(int id, SaveAllergyRequest request, CancellationToken cancellationToken) => ThenAsync(id, records.SaveAllergyAsync(id, null, request, cancellationToken), cancellationToken);

    [HttpPut("{id:int}/allergies/{entryId:int}")]
    [HasPermission(P.Clinical.Update)]
    public Task<PatientBackgroundDto> SaveAllergy(int id, int entryId, SaveAllergyRequest request, CancellationToken cancellationToken) => ThenAsync(id, records.SaveAllergyAsync(id, entryId, request, cancellationToken), cancellationToken);

    [HttpPost("{id:int}/conditions")]
    [HasPermission(P.Clinical.Update)]
    public Task<PatientBackgroundDto> AddCondition(int id, SaveConditionRequest request, CancellationToken cancellationToken) => ThenAsync(id, records.SaveConditionAsync(id, null, request, cancellationToken), cancellationToken);

    [HttpPut("{id:int}/conditions/{entryId:int}")]
    [HasPermission(P.Clinical.Update)]
    public Task<PatientBackgroundDto> SaveCondition(int id, int entryId, SaveConditionRequest request, CancellationToken cancellationToken) => ThenAsync(id, records.SaveConditionAsync(id, entryId, request, cancellationToken), cancellationToken);

    [HttpDelete("{id:int}/{kind:regex(^(history|allergies|conditions)$)}/{entryId:int}")]
    [HasPermission(P.Clinical.Update)]
    public Task<PatientBackgroundDto> Remove(int id, string kind, int entryId, CancellationToken cancellationToken) => ThenAsync(id, records.RemoveAsync(id, kind, entryId, cancellationToken), cancellationToken);

    /* ── Consent, emergency access, the portal ────────────────────────────── */

    [HttpGet("{id:int}/consents")]
    [HasPermission(P.Patient.View)]
    public Task<IReadOnlyList<ConsentDto>> Consents(int id, CancellationToken cancellationToken) => patients.ConsentsAsync(id, cancellationToken);

    [HttpPost("{id:int}/consents")]
    [HasPermission(P.Patient.Consent)]
    public Task<IReadOnlyList<ConsentDto>> GiveConsent(int id, GiveConsentRequest request, CancellationToken cancellationToken) => patients.GiveConsentAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/consents/{consentId:int}/withdraw")]
    [HasPermission(P.Patient.Consent)]
    public Task<IReadOnlyList<ConsentDto>> WithdrawConsent(int id, int consentId, ReasonRequest request, CancellationToken cancellationToken) => patients.WithdrawConsentAsync(id, consentId, request.Reason, cancellationToken);

    [HttpPost("{id:int}/emergency-access")]
    [HasPermission(P.Patient.Emergency)]
    public Task<PatientDto> Emergency(int id, ReasonRequest request, CancellationToken cancellationToken) => patients.OpenInEmergencyAsync(id, request.Reason, cancellationToken);

    [HttpGet("{id:int}/portal")]
    [HasPermission(P.Patient.Portal)]
    public Task<PortalAccessDto> Portal(int id, CancellationToken cancellationToken) => patients.PortalAsync(id, cancellationToken);

    [HttpPost("{id:int}/portal")]
    [HasPermission(P.Patient.Portal)]
    public Task<PortalPasswordDto> IssuePortal(int id, PortalLoginRequest request, CancellationToken cancellationToken) => patients.IssuePortalAsync(id, request.Login, cancellationToken);

    [HttpDelete("{id:int}/portal")]
    [HasPermission(P.Patient.Portal)]
    public Task<PortalAccessDto> ClosePortal(int id, CancellationToken cancellationToken) => patients.ClosePortalAsync(id, cancellationToken);

    private async Task<PatientBackgroundDto> ThenAsync(int id, Task change, CancellationToken cancellationToken)
    {
        await change;
        return await records.BackgroundAsync(id, cancellationToken);
    }
}

[ApiController]
[Route("api/record-accesses")]
public sealed class RecordAccessesController(GridService grids) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.AuditLog.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(RecordAccessGrid.Id, Request.ToGridRequest(), cancellationToken);
}

[ApiController]
[Route("api/appointments")]
public sealed class AppointmentsController(AppointmentService appointments, GridService grids) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Appointment.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(AppointmentsGrid.Id, Request.ToGridRequest(), cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Appointment.View)]
    public Task<AppointmentDto> Get(int id, CancellationToken cancellationToken) => appointments.GetAsync(id, cancellationToken);

    [HttpPost]
    [HasPermission(P.Appointment.Manage)]
    public Task<AppointmentDto> Book(BookAppointmentRequest request, CancellationToken cancellationToken) => appointments.BookAsync(request, cancellationToken);

    [HttpPut("{id:int}")]
    [HasPermission(P.Appointment.Manage)]
    public Task<AppointmentDto> Move(int id, BookAppointmentRequest request, CancellationToken cancellationToken) => appointments.MoveAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/check-in")]
    [HasPermission(P.Appointment.Manage)]
    public Task<AppointmentDto> CheckIn(int id, CancellationToken cancellationToken) => appointments.CheckInAsync(id, cancellationToken);

    [HttpPost("{id:int}/cancel")]
    [HasPermission(P.Appointment.Manage)]
    public Task<AppointmentDto> Cancel(int id, CancelAppointmentRequest request, CancellationToken cancellationToken) => appointments.CancelAsync(id, request, cancellationToken);
}
