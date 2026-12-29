using MediCore.Api.Authorization;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Features.Catalogs;
using MediCore.Application.Features.LetterPads;
using Microsoft.AspNetCore.Mvc;
using P = MediCore.Application.Common.Security.Permissions;

namespace MediCore.Api.Controllers;

/// <summary>The clinic's lists: diagnoses, medicines, laboratory tests, templates.</summary>
[ApiController]
[Route("api/catalog")]
public sealed class CatalogController(CatalogService catalog, GridService grids) : ControllerBase
{
    [HttpGet("diagnoses")]
    [HasPermission(P.Clinical.View, P.Catalog.Manage)]
    public Task<GridResult> Diagnoses(CancellationToken cancellationToken) => grids.QueryAsync("diagnoses", Request.ToGridRequest(), cancellationToken);

    [HttpGet("diagnoses/lookup")]
    [HasPermission(P.Clinical.View, P.Catalog.Manage)]
    public Task<LookupResult> FindDiagnoses([FromQuery] LookupRequest request, CancellationToken cancellationToken) => catalog.DiagnosesAsync(request, cancellationToken);

    [HttpPost("diagnoses")]
    [HasPermission(P.Catalog.Manage)]
    public Task<DiagnosisDto> AddDiagnosis(SaveDiagnosisRequest request, CancellationToken cancellationToken) => catalog.SaveDiagnosisAsync(null, request, cancellationToken);

    [HttpPut("diagnoses/{id:int}")]
    [HasPermission(P.Catalog.Manage)]
    public Task<DiagnosisDto> SaveDiagnosis(int id, SaveDiagnosisRequest request, CancellationToken cancellationToken) => catalog.SaveDiagnosisAsync(id, request, cancellationToken);

    [HttpGet("medicines")]
    [HasPermission(P.Prescription.View, P.Catalog.Manage)]
    public Task<GridResult> Medicines(CancellationToken cancellationToken) => grids.QueryAsync("medicines", Request.ToGridRequest(), cancellationToken);

    /// <summary>Whole medicines, not names: choosing one fills the prescription's line.</summary>
    [HttpGet("medicines/search")]
    [HasPermission(P.Prescription.View, P.Catalog.Manage)]
    public Task<IReadOnlyList<MedicineDto>> FindMedicines([FromQuery] string? search, CancellationToken cancellationToken) => catalog.SearchMedicinesAsync(search, cancellationToken);

    [HttpPost("medicines")]
    [HasPermission(P.Catalog.Manage)]
    public Task<MedicineDto> AddMedicine(SaveMedicineRequest request, CancellationToken cancellationToken) => catalog.SaveMedicineAsync(null, request, cancellationToken);

    [HttpPut("medicines/{id:int}")]
    [HasPermission(P.Catalog.Manage)]
    public Task<MedicineDto> SaveMedicine(int id, SaveMedicineRequest request, CancellationToken cancellationToken) => catalog.SaveMedicineAsync(id, request, cancellationToken);

    [HttpGet("lab-tests")]
    [HasPermission(P.Lab.View, P.Catalog.Manage)]
    public Task<GridResult> LabTests(CancellationToken cancellationToken) => grids.QueryAsync("lab-tests", Request.ToGridRequest(), cancellationToken);

    [HttpGet("lab-tests/lookup")]
    [HasPermission(P.Lab.View, P.Catalog.Manage)]
    public Task<LookupResult> FindLabTests([FromQuery] LookupRequest request, CancellationToken cancellationToken) => catalog.LabTestsAsync(request, cancellationToken);

    [HttpGet("lab-tests/{id:int}")]
    [HasPermission(P.Lab.View, P.Catalog.Manage)]
    public Task<LabTestDto> LabTest(int id, CancellationToken cancellationToken) => catalog.GetLabTestAsync(id, cancellationToken);

    [HttpPost("lab-tests")]
    [HasPermission(P.Catalog.Manage)]
    public Task<LabTestDto> AddLabTest(SaveLabTestRequest request, CancellationToken cancellationToken) => catalog.SaveLabTestAsync(null, request, cancellationToken);

    [HttpPut("lab-tests/{id:int}")]
    [HasPermission(P.Catalog.Manage)]
    public Task<LabTestDto> SaveLabTest(int id, SaveLabTestRequest request, CancellationToken cancellationToken) => catalog.SaveLabTestAsync(id, request, cancellationToken);

    [HttpDelete("{list:regex(^(diagnoses|medicines|lab-tests)$)}/{id:int}")]
    [HasPermission(P.Catalog.Manage)]
    public async Task<NoContentResult> Remove(string list, int id, CancellationToken cancellationToken)
    {
        await catalog.RemoveAsync(list, id, cancellationToken);
        return NoContent();
    }

    [HttpGet("templates")]
    [HasPermission(P.Encounter.Write, P.Catalog.Templates)]
    public Task<GridResult> Templates(CancellationToken cancellationToken) => grids.QueryAsync("clinical-templates", Request.ToGridRequest(), cancellationToken);

    [HttpGet("templates/in-use")]
    [HasPermission(P.Clinical.View, P.Catalog.Templates)]
    public Task<IReadOnlyList<ClinicalTemplateDto>> TemplatesInUse(CancellationToken cancellationToken) => catalog.TemplatesInUseAsync(cancellationToken);

    [HttpGet("templates/{id:int}")]
    [HasPermission(P.Clinical.View, P.Catalog.Templates)]
    public Task<ClinicalTemplateDto> Template(int id, CancellationToken cancellationToken) => catalog.GetTemplateAsync(id, cancellationToken);

    [HttpPost("templates")]
    [HasPermission(P.Catalog.Templates)]
    public Task<ClinicalTemplateDto> AddTemplate(SaveClinicalTemplateRequest request, CancellationToken cancellationToken) => catalog.SaveTemplateAsync(null, request, cancellationToken);

    [HttpPut("templates/{id:int}")]
    [HasPermission(P.Catalog.Templates)]
    public Task<ClinicalTemplateDto> SaveTemplate(int id, SaveClinicalTemplateRequest request, CancellationToken cancellationToken) => catalog.SaveTemplateAsync(id, request, cancellationToken);

    [HttpDelete("templates/{id:int}")]
    [HasPermission(P.Catalog.Templates)]
    public async Task<NoContentResult> RemoveTemplate(int id, CancellationToken cancellationToken)
    {
        await catalog.RemoveAsync("templates", id, cancellationToken);
        return NoContent();
    }

    [HttpGet("prescription-templates")]
    [HasPermission(P.Prescription.Write)]
    public Task<IReadOnlyList<PrescriptionTemplateDto>> PrescriptionTemplates(CancellationToken cancellationToken) => catalog.PrescriptionTemplatesAsync(cancellationToken);

    [HttpPost("prescription-templates")]
    [HasPermission(P.Prescription.Write)]
    public Task<PrescriptionTemplateDto> AddPrescriptionTemplate(SavePrescriptionTemplateRequest request, CancellationToken cancellationToken) => catalog.SavePrescriptionTemplateAsync(null, request, cancellationToken);

    [HttpPut("prescription-templates/{id:int}")]
    [HasPermission(P.Prescription.Write)]
    public Task<PrescriptionTemplateDto> SavePrescriptionTemplate(int id, SavePrescriptionTemplateRequest request, CancellationToken cancellationToken) => catalog.SavePrescriptionTemplateAsync(id, request, cancellationToken);

    [HttpDelete("prescription-templates/{id:int}")]
    [HasPermission(P.Prescription.Write)]
    public async Task<NoContentResult> RemovePrescriptionTemplate(int id, CancellationToken cancellationToken)
    {
        await catalog.RemovePrescriptionTemplateAsync(id, cancellationToken);
        return NoContent();
    }
}

[ApiController]
[Route("api/doctors")]
public sealed class DoctorsController(DoctorService doctors, GridService grids) : ControllerBase
{
    private const long MaxSignature = 2 * 1024 * 1024;

    [HttpGet]
    [HasPermission(P.Doctor.Manage)]
    public Task<GridResult> List(CancellationToken cancellationToken) => grids.QueryAsync("doctors", Request.ToGridRequest(), cancellationToken);

    /// <summary>Names only: every screen that books, writes or filters picks a doctor.</summary>
    [HttpGet("lookup")]
    [Authenticated]
    public Task<LookupResult> Lookup([FromQuery] LookupRequest request, CancellationToken cancellationToken) => doctors.LookupAsync(request, cancellationToken);

    [HttpGet("mine")]
    [Authenticated]
    public Task<DoctorDto?> Mine(CancellationToken cancellationToken) => doctors.MineAsync(cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Doctor.Manage)]
    public Task<DoctorDto> Get(int id, CancellationToken cancellationToken) => doctors.GetAsync(id, cancellationToken);

    [HttpPost]
    [HasPermission(P.Doctor.Manage)]
    public Task<DoctorDto> Create(SaveDoctorRequest request, CancellationToken cancellationToken) => doctors.SaveAsync(null, request, cancellationToken);

    [HttpPut("{id:int}")]
    [HasPermission(P.Doctor.Manage)]
    public Task<DoctorDto> Save(int id, SaveDoctorRequest request, CancellationToken cancellationToken) => doctors.SaveAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/activate")]
    [HasPermission(P.Doctor.Manage)]
    public Task<DoctorDto> Activate(int id, CancellationToken cancellationToken) => doctors.SetActiveAsync(id, true, cancellationToken);

    [HttpPost("{id:int}/deactivate")]
    [HasPermission(P.Doctor.Manage)]
    public Task<DoctorDto> Deactivate(int id, CancellationToken cancellationToken) => doctors.SetActiveAsync(id, false, cancellationToken);

    /// <summary>A signature is its doctor's: the service refuses everybody else, administrators too.</summary>
    [HttpPost("{id:int}/signature")]
    [HasPermission(P.Encounter.Sign, P.Prescription.Sign)]
    [RequestSizeLimit(MaxSignature)]
    [RequestFormLimits(MultipartBodyLengthLimit = MaxSignature)]
    public async Task<DoctorDto> SetSignature(int id, IFormFile file, CancellationToken cancellationToken)
    {
        await using var content = file.OpenReadStream();
        return await doctors.SetSignatureAsync(id, content, file.Length, cancellationToken);
    }

    [HttpDelete("{id:int}/signature")]
    [HasPermission(P.Encounter.Sign, P.Prescription.Sign)]
    public Task<DoctorDto> RemoveSignature(int id, CancellationToken cancellationToken) => doctors.SetSignatureAsync(id, null, 0, cancellationToken);
}

[ApiController]
[Route("api/letter-pads")]
public sealed class LetterPadsController(LetterPadService pads) : ControllerBase
{
    private const long MaxPicture = 3 * 1024 * 1024;

    [HttpGet]
    [HasPermission(P.Catalog.LetterPads, P.Doctor.Manage)]
    public Task<IReadOnlyList<LetterPadDto>> List(CancellationToken cancellationToken) => pads.ListAsync(cancellationToken);

    [HttpGet("{id:int}")]
    [HasPermission(P.Catalog.LetterPads)]
    public Task<LetterPadDto> Get(int id, CancellationToken cancellationToken) => pads.GetAsync(id, cancellationToken);

    [HttpPost]
    [HasPermission(P.Catalog.LetterPads)]
    public Task<LetterPadDto> Create(SaveLetterPadRequest request, CancellationToken cancellationToken) => pads.SaveAsync(null, request, cancellationToken);

    [HttpPut("{id:int}")]
    [HasPermission(P.Catalog.LetterPads)]
    public Task<LetterPadDto> Save(int id, SaveLetterPadRequest request, CancellationToken cancellationToken) => pads.SaveAsync(id, request, cancellationToken);

    [HttpPost("{id:int}/default")]
    [HasPermission(P.Catalog.LetterPads)]
    public Task<LetterPadDto> SetDefault(int id, CancellationToken cancellationToken) => pads.SetDefaultAsync(id, cancellationToken);

    [HttpDelete("{id:int}")]
    [HasPermission(P.Catalog.LetterPads)]
    public async Task<NoContentResult> Delete(int id, CancellationToken cancellationToken)
    {
        await pads.RemoveAsync(id, cancellationToken);
        return NoContent();
    }

    [HttpPost("pictures")]
    [HasPermission(P.Catalog.LetterPads)]
    [RequestSizeLimit(MaxPicture)]
    [RequestFormLimits(MultipartBodyLengthLimit = MaxPicture)]
    public async Task<PadPictureDto> AddPicture(IFormFile file, CancellationToken cancellationToken)
    {
        await using var content = file.OpenReadStream();
        return await pads.AddPictureAsync(content, file.Length, cancellationToken);
    }
}
