using MediCore.Api.Authorization;
using MediCore.Application.Common.Grid;
using MediCore.Application.Features.Documents;
using MediCore.Application.Features.Encounters;
using MediCore.Application.Features.Laboratory;
using MediCore.Application.Features.Patients;
using MediCore.Application.Features.Prescriptions;
using MediCore.Application.Features.Printing;
using MediCore.Domain.Clinical;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Api.Controllers;

[ApiController]
[Route("api/encounters")]
public sealed class EncountersController(EncounterService encounters, GridService grids) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Clinical.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(EncountersGrid.Id, Request.ToGridRequest(), cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Clinical.View)]
    public Task<EncounterDto> Get(int id, CancellationToken cancellationToken) => encounters.GetAsync(id, cancellationToken);

    [HttpPost]
    [HasPermission(P.Encounter.Write)]
    public Task<EncounterDto> Start(StartEncounterRequest request, CancellationToken cancellationToken) => encounters.StartAsync(request, cancellationToken);

    [HttpPut("{id:int}")]
    [HasPermission(P.Encounter.Write)]
    public Task<EncounterDto> Save(int id, SaveEncounterRequest request, CancellationToken cancellationToken) => encounters.SaveAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/submit")]
    [HasPermission(P.Encounter.Write)]
    public Task<EncounterDto> Submit(int id, CancellationToken cancellationToken) => encounters.SubmitAsync(id, cancellationToken);

    [HttpPost("{id:int}/sign")]
    [HasPermission(P.Encounter.Sign)]
    public Task<EncounterDto> Sign(int id, CancellationToken cancellationToken) => encounters.SignAsync(id, cancellationToken);

    [HttpPost("{id:int}/amend")]
    [HasPermission(P.Encounter.Sign)]
    public Task<EncounterDto> Amend(int id, AmendEncounterRequest request, CancellationToken cancellationToken) => encounters.AmendAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/release")]
    [HasPermission(P.Encounter.Release)]
    public Task<EncounterDto> Release(int id, CancellationToken cancellationToken) => encounters.ReleaseAsync(id, true, cancellationToken);

    [HttpPost("{id:int}/withhold")]
    [HasPermission(P.Encounter.Release)]
    public Task<EncounterDto> Withhold(int id, CancellationToken cancellationToken) => encounters.ReleaseAsync(id, false, cancellationToken);

    [HttpPost("{id:int}/cancel")]
    [HasPermission(P.Encounter.Write)]
    public Task<EncounterDto> Cancel(int id, ReasonRequest request, CancellationToken cancellationToken) => encounters.CancelAsync(id, request.Reason, cancellationToken);
}

[ApiController]
[Route("api/vitals")]
public sealed class VitalsController(VitalsService vitals, GridService grids) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Clinical.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(VitalsGrid.Id, Request.ToGridRequest(), cancellationToken);

    [HttpPost]
    [HasPermission(P.Clinical.Vitals)]
    public Task<IReadOnlyList<VitalSetDto>> Record(RecordVitalsRequest request, CancellationToken cancellationToken) => vitals.RecordAsync(request, cancellationToken);

    [HttpPost("{id:int}/void")]
    [HasPermission(P.Clinical.Vitals)]
    public Task<IReadOnlyList<VitalSetDto>> Void(int id, ReasonRequest request, CancellationToken cancellationToken) => vitals.VoidAsync(id, request.Reason, cancellationToken);
}

[ApiController]
[Route("api/follow-ups")]
public sealed class FollowUpsController(FollowUpService followUps, GridService grids) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Clinical.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(FollowUpsGrid.Id, Request.ToGridRequest(), cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Clinical.View, P.Clinical.FollowUp)]
    public Task<FollowUpDto> Get(int id, CancellationToken cancellationToken) => followUps.GetAsync(id, cancellationToken);

    [HttpPost]
    [HasPermission(P.Clinical.FollowUp)]
    public Task<FollowUpDto> Plan(PlanFollowUpRequest request, CancellationToken cancellationToken) => followUps.PlanAsync(request, cancellationToken);

    [HttpPut("{id:int}")]
    [HasPermission(P.Clinical.FollowUp)]
    public Task<FollowUpDto> Update(int id, PlanFollowUpRequest request, CancellationToken cancellationToken) => followUps.UpdateAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/close")]
    [HasPermission(P.Clinical.FollowUp)]
    public Task<FollowUpDto> Close(int id, CloseFollowUpRequest request, CancellationToken cancellationToken) => followUps.CloseAsync(id, request, cancellationToken);
}

[ApiController]
[Route("api/prescriptions")]
public sealed class PrescriptionsController(PrescriptionService prescriptions, GridService grids) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Prescription.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(PrescriptionsGrid.Id, Request.ToGridRequest(), cancellationToken);

    [HttpGet("writing")]
    [HasPermission(P.Prescription.Write)]
    public Task<PrescriptionWritingDto> Writing(int? doctorId, CancellationToken cancellationToken) => prescriptions.WritingAsync(doctorId, cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Prescription.View)]
    public Task<PrescriptionDto> Get(int id, CancellationToken cancellationToken) => prescriptions.GetAsync(id, cancellationToken);

    [HttpPost]
    [HasPermission(P.Prescription.Write)]
    public Task<PrescriptionDto> Create(SavePrescriptionRequest request, CancellationToken cancellationToken) => prescriptions.SaveAsync(null, request, cancellationToken);

    [HttpPut("{id:int}")]
    [HasPermission(P.Prescription.Write)]
    public Task<PrescriptionDto> Save(int id, SavePrescriptionRequest request, CancellationToken cancellationToken) => prescriptions.SaveAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/sign")]
    [HasPermission(P.Prescription.Sign)]
    public Task<PrescriptionDto> Sign(int id, SignPrescriptionRequest request, CancellationToken cancellationToken) => prescriptions.SignAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/dispense")]
    [HasPermission(P.Prescription.Dispense)]
    public Task<PrescriptionDto> Dispense(int id, CancellationToken cancellationToken) => prescriptions.DispenseAsync(id, cancellationToken);

    [HttpPost("{id:int}/release")]
    [HasPermission(P.Prescription.Sign)]
    public Task<PrescriptionDto> Release(int id, CancellationToken cancellationToken) => prescriptions.ReleaseAsync(id, true, cancellationToken);

    [HttpPost("{id:int}/withhold")]
    [HasPermission(P.Prescription.Sign)]
    public Task<PrescriptionDto> Withhold(int id, CancellationToken cancellationToken) => prescriptions.ReleaseAsync(id, false, cancellationToken);

    [HttpPost("{id:int}/cancel")]
    [HasPermission(P.Prescription.Write)]
    public Task<PrescriptionDto> Cancel(int id, ReasonRequest request, CancellationToken cancellationToken) => prescriptions.CancelAsync(id, request.Reason, cancellationToken);
}

[ApiController]
[Route("api/lab-orders")]
public sealed class LabOrdersController(LabOrderService orders, GridService grids) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Lab.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(LabOrdersGrid.Id, Request.ToGridRequest(), cancellationToken);

    /// <summary>Verified results the caller asked for and has not opened: the bell.</summary>
    [HttpGet("notices")]
    [HasPermission(P.Lab.View)]
    public Task<IReadOnlyList<LabNoticeDto>> Notices(CancellationToken cancellationToken) => orders.NoticesAsync(cancellationToken);

    [HttpGet("trend")]
    [HasPermission(P.Lab.View)]
    public Task<IReadOnlyList<LabTrendPointDto>> Trend([FromQuery] int patientId, [FromQuery] int testId, CancellationToken cancellationToken) => orders.TrendAsync(patientId, testId, cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Lab.View)]
    public Task<LabOrderDto> Get(int id, CancellationToken cancellationToken) => orders.GetAsync(id, cancellationToken);

    [HttpPost]
    [HasPermission(P.Lab.Request)]
    public Task<LabOrderDto> Create(RequestLabRequest request, CancellationToken cancellationToken) => orders.RequestAsync(request, cancellationToken);

    [HttpPost("{id:int}/collect")]
    [HasPermission(P.Lab.Process)]
    public Task<LabOrderDto> Collect(int id, CollectSampleRequest request, CancellationToken cancellationToken) => orders.CollectAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/start")]
    [HasPermission(P.Lab.Process)]
    public Task<LabOrderDto> Start(int id, CancellationToken cancellationToken) => orders.StartAsync(id, cancellationToken);

    [HttpPut("{id:int}/results")]
    [HasPermission(P.Lab.Process)]
    public Task<LabOrderDto> Results(int id, EnterResultsRequest request, CancellationToken cancellationToken) => orders.EnterAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/verify")]
    [HasPermission(P.Lab.Verify)]
    public Task<LabOrderDto> Verify(int id, CancellationToken cancellationToken) => orders.VerifyAsync(id, true, cancellationToken);

    [HttpPost("{id:int}/reject")]
    [HasPermission(P.Lab.Verify)]
    public Task<LabOrderDto> Reject(int id, CancellationToken cancellationToken) => orders.VerifyAsync(id, false, cancellationToken);

    [HttpPost("{id:int}/release")]
    [HasPermission(P.Lab.Release)]
    public Task<LabOrderDto> Release(int id, CancellationToken cancellationToken) => orders.ReleaseAsync(id, cancellationToken);

    [HttpPost("{id:int}/cancel")]
    [HasPermission(P.Lab.Request)]
    public Task<LabOrderDto> Cancel(int id, ReasonRequest request, CancellationToken cancellationToken) => orders.CancelAsync(id, request.Reason, cancellationToken);
}

/// <summary>What is told about a file as it is uploaded, beside the file itself.</summary>
public sealed record UploadDocumentForm(int PatientId, int? EncounterId, int? LabOrderId, int? BranchId, string Title, DocumentType Type, DocumentAccess Access);

[ApiController]
[Route("api/documents")]
public sealed class DocumentsController(DocumentService documents, GridService grids) : ControllerBase
{
    private const long MaxRequest = DocumentService.MaxBytes + (1024 * 1024);

    [HttpGet]
    [HasPermission(P.Document.View)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync(DocumentsGrid.Id, Request.ToGridRequest(), cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Document.View)]
    public Task<DocumentDto> Get(int id, CancellationToken cancellationToken) => documents.GetAsync(id, cancellationToken);

    [HttpPost]
    [HasPermission(P.Document.Upload)]
    [RequestSizeLimit(MaxRequest)]
    [RequestFormLimits(MultipartBodyLengthLimit = MaxRequest)]
    public async Task<DocumentDto> Upload([FromForm] UploadDocumentForm form, IFormFile file, CancellationToken cancellationToken)
    {
        await using var content = file.OpenReadStream();
        return await documents.UploadAsync(new UploadDocument(form.PatientId, form.EncounterId, form.LabOrderId, form.BranchId, form.Title, form.Type, form.Access, file.FileName), content, file.Length, cancellationToken);
    }

    [HttpPut("{id:int}")]
    [HasPermission(P.Document.Upload)]
    public Task<DocumentDto> Describe(int id, DescribeDocumentRequest request, CancellationToken cancellationToken) => documents.DescribeAsync(id, request, cancellationToken);

    /// <summary>A POST: it is recorded, and what it answers with opens the file.</summary>
    [HttpPost("{id:int}/link")]
    [HasPermission(P.Document.View)]
    public Task<DocumentLinkDto> Link(int id, CancellationToken cancellationToken) => documents.LinkAsync(id, cancellationToken);

    [HttpPost("{id:int}/verify")]
    [HasPermission(P.Document.Release)]
    public Task<DocumentDto> Verify(int id, CancellationToken cancellationToken) => documents.VerifyAsync(id, cancellationToken);

    [HttpPost("{id:int}/release")]
    [HasPermission(P.Document.Release)]
    public Task<DocumentDto> Release(int id, CancellationToken cancellationToken) => documents.ReleaseAsync(id, true, cancellationToken);

    [HttpPost("{id:int}/withhold")]
    [HasPermission(P.Document.Release)]
    public Task<DocumentDto> Withhold(int id, CancellationToken cancellationToken) => documents.ReleaseAsync(id, false, cancellationToken);

    [HttpDelete("{id:int}")]
    [HasPermission(P.Document.Delete)]
    public async Task<NoContentResult> Delete(int id, CancellationToken cancellationToken)
    {
        await documents.DeleteAsync(id, cancellationToken);
        return NoContent();
    }
}

/// <summary>
/// Private files, by a sealed link made for somebody who was allowed the file a moment ago. The link
/// is the guard: an <c>img</c> tag and a new tab send no access token.
/// </summary>
[ApiController]
[Route("api/files")]
public sealed class FilesController(LinkedFileService files) : ControllerBase
{
    [HttpGet("{token}")]
    [AllowAnonymous]
    public async Task<IActionResult> Open(string token, CancellationToken cancellationToken)
    {
        if (await files.OpenAsync(token, cancellationToken) is not { } file)
        {
            return NotFound();
        }

        // Shown by the browser, never run: whatever the file holds, it gets no script and no origin.
        Response.Headers.ContentSecurityPolicy = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'";
        Response.Headers.CacheControl = "private, no-store";
        var disposition = new Microsoft.Net.Http.Headers.ContentDispositionHeaderValue("inline");
        disposition.SetHttpFileName(file.FileName);
        Response.Headers.ContentDisposition = disposition.ToString();
        return File(file.Content, file.ContentType, enableRangeProcessing: file.Content.CanSeek);
    }
}

[ApiController]
[Route("api/letters")]
public sealed class LettersController(LetterService letters) : ControllerBase
{
    [HttpGet]
    [HasPermission(P.Clinical.View)]
    public Task<IReadOnlyList<LetterDto>> List([FromQuery] int patientId, CancellationToken cancellationToken) => letters.ForPatientAsync(patientId, cancellationToken);

    [HttpPost]
    [HasPermission(P.Encounter.Sign)]
    public Task<LetterDto> Write(WriteLetterRequest request, CancellationToken cancellationToken) => letters.WriteAsync(request, cancellationToken);

    [HttpPost("{id:int}/withdraw")]
    [HasPermission(P.Encounter.Sign)]
    public Task<LetterDto> Withdraw(int id, ReasonRequest request, CancellationToken cancellationToken) => letters.WithdrawAsync(id, request.Reason, cancellationToken);
}

/// <summary>What each printed document says (spec §12). Asking is noted as a print; the page is laid out by the browser.</summary>
[ApiController]
[Route("api/print")]
public sealed class PrintController(PrintService print) : ControllerBase
{
    [HttpGet("consultation/{id:int}")]
    [HasPermission(P.Clinical.View)]
    public Task<PrintDocumentDto> Consultation(int id, CancellationToken cancellationToken) => print.ConsultationAsync(id, cancellationToken: cancellationToken);

    [HttpGet("prescription/{id:int}")]
    [HasPermission(P.Prescription.View)]
    public Task<PrintDocumentDto> Prescription(int id, CancellationToken cancellationToken) => print.PrescriptionAsync(id, cancellationToken: cancellationToken);

    [HttpGet("labRequest/{id:int}")]
    [HasPermission(P.Lab.View)]
    public Task<PrintDocumentDto> LabRequest(int id, CancellationToken cancellationToken) => print.LabRequestAsync(id, cancellationToken);

    [HttpGet("labReport/{id:int}")]
    [HasPermission(P.Lab.View)]
    public Task<PrintDocumentDto> LabReport(int id, CancellationToken cancellationToken) => print.LabReportAsync(id, cancellationToken: cancellationToken);

    [HttpGet("patientSummary/{id:int}")]
    [HasPermission(P.Clinical.View)]
    public Task<PrintDocumentDto> PatientSummary(int id, CancellationToken cancellationToken) => print.PatientSummaryAsync(id, cancellationToken);

    [HttpGet("letter/{id:int}")]
    [HasPermission(P.Clinical.View)]
    public Task<PrintDocumentDto> Letter(int id, CancellationToken cancellationToken) => print.LetterAsync(id, cancellationToken);

    [HttpGet("followUp/{id:int}")]
    [HasPermission(P.Clinical.View, P.Clinical.FollowUp)]
    public Task<PrintDocumentDto> FollowUp(int id, CancellationToken cancellationToken) => print.FollowUpAsync(id, cancellationToken: cancellationToken);
}
