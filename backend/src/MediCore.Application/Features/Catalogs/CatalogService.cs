using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Json;
using MediCore.Application.Common.Lookups;
using MediCore.Application.Features.Patients;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Catalogs;

/// <summary>
/// Diagnoses, medicines, tests and templates (spec §6, §7, §11). Removing an entry hides it from the
/// lists; what was already written with it keeps its own copy of the words.
/// </summary>
public sealed class CatalogService(IAppDbContext db, RecordKeeper records)
{
    /* ── Diagnoses ────────────────────────────────────────────────────────── */

    public async Task<DiagnosisDto> SaveDiagnosisAsync(int? id, SaveDiagnosisRequest r, CancellationToken cancellationToken = default)
    {
        var code = r.Code.Trim();
        await FreeAsync(db.Diagnoses.AnyAsync(d => d.Code == code && d.Id != id, cancellationToken), "code", code);
        var one = id is null ? db.Diagnoses.Add(new Diagnosis(r.Code, r.Name, r.Category)).Entity : await FindAsync(db.Diagnoses, id.Value, "Diagnosis", cancellationToken);
        one.Update(r.Code, r.Name, r.Category, r.IsActive);
        await db.SaveChangesAsync(cancellationToken);
        return new DiagnosisDto(one.Id, one.Code, one.Name, one.Category, one.IsActive);
    }

    public Task<LookupResult> DiagnosesAsync(LookupRequest request, CancellationToken cancellationToken = default)
    {
        var term = request.Term;
        var rows = Pick(db.Diagnoses.AsNoTracking(), request, d => d.IsActive);
        if (term is not null)
        {
            rows = rows.Where(d => d.Code.StartsWith(term) || d.Name.Contains(term));
        }

        return Lookup.PageAsync(rows.OrderBy(d => d.Code).ThenBy(d => d.Id), Paged(request), d => new LookupItem(Lookup.Id(d.Id), d.Name, d.Code, d.Category, !d.IsActive), cancellationToken);
    }

    /* ── Medicines ────────────────────────────────────────────────────────── */

    public async Task<MedicineDto> SaveMedicineAsync(int? id, SaveMedicineRequest r, CancellationToken cancellationToken = default)
    {
        var (name, strength, form) = (r.Name.Trim(), Text.Clean(r.Strength), Text.Clean(r.Form));
        await FreeAsync(db.Medicines.AnyAsync(m => m.Name == name && m.Strength == strength && m.Form == form && m.Id != id, cancellationToken), "name", name);
        var one = id is null
            ? db.Medicines.Add(new Medicine(r.Name, r.GenericName, r.Strength, r.Form, r.Route, r.Manufacturer)).Entity
            : await FindAsync(db.Medicines, id.Value, "Medicine", cancellationToken);
        one.Update(r.Name, r.GenericName, r.Strength, r.Form, r.Route, r.Manufacturer, r.IsActive);
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(one);
    }

    /// <summary>Whole medicines rather than a lookup: the prescription builder fills strength, form and route from the choice.</summary>
    public async Task<IReadOnlyList<MedicineDto>> SearchMedicinesAsync(string? search, CancellationToken cancellationToken = default)
    {
        var rows = db.Medicines.AsNoTracking().Where(m => m.IsActive);
        if (Text.Clean(search) is { } term)
        {
            rows = rows.Where(m => m.Name.Contains(term) || m.GenericName!.Contains(term));
        }

        return (await rows.OrderBy(m => m.Name).ThenBy(m => m.Strength).Take(30).ToListAsync(cancellationToken)).Select(ToDto).ToList();
    }

    private static MedicineDto ToDto(Medicine m) => new(m.Id, m.Name, m.GenericName, m.Strength, m.Form, m.Route, m.Manufacturer, m.IsActive);

    /* ── Tests ────────────────────────────────────────────────────────────── */

    public async Task<LabTestDto> SaveLabTestAsync(int? id, SaveLabTestRequest r, CancellationToken cancellationToken = default)
    {
        var code = r.Code.Trim();
        await FreeAsync(db.LabTests.AnyAsync(t => t.Code == code && t.Id != id, cancellationToken), "code", code);
        var one = id is null
            ? db.LabTests.Add(new LabTest(r.Code, r.Name, r.Category, r.Sample, r.Unit, r.RangeLow, r.RangeHigh)).Entity
            : await FindAsync(db.LabTests, id.Value, "Test", cancellationToken);
        one.Update(r.Code, r.Name, r.Category, r.Sample, r.Unit, r.RangeLow, r.RangeHigh, r.RangeText, r.IsActive);
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(one);
    }

    public async Task<LabTestDto> GetLabTestAsync(int id, CancellationToken cancellationToken = default) =>
        ToDto(await FindAsync(db.LabTests, id, "Test", cancellationToken));

    public Task<LookupResult> LabTestsAsync(LookupRequest request, CancellationToken cancellationToken = default)
    {
        var term = request.Term;
        var rows = Pick(db.LabTests.AsNoTracking(), request, t => t.IsActive);
        if (term is not null)
        {
            rows = rows.Where(t => t.Code.StartsWith(term) || t.Name.Contains(term));
        }

        return Lookup.PageAsync(rows.OrderBy(t => t.Name).ThenBy(t => t.Id), Paged(request), t => new LookupItem(Lookup.Id(t.Id), t.Name, t.Code, t.Category, !t.IsActive), cancellationToken);
    }

    private static LabTestDto ToDto(LabTest t) => new(t.Id, t.Code, t.Name, t.Category, t.Sample, t.Unit, t.RangeLow, t.RangeHigh, t.RangeText, t.IsActive);

    /* ── Clinical templates ───────────────────────────────────────────────── */

    public async Task<ClinicalTemplateDto> GetTemplateAsync(int id, CancellationToken cancellationToken = default)
    {
        // A signed consultation still shows the questions of a template that has since been removed.
        var t = await db.ClinicalTemplates.AsNoTracking().IgnoreQueryFilters(QueryFilters.Deleted).SingleOrDefaultAsync(x => x.Id == id, cancellationToken)
            ?? throw NotFoundException.For("Template", id);
        return ToDto(t);
    }

    public async Task<IReadOnlyList<ClinicalTemplateDto>> TemplatesInUseAsync(CancellationToken cancellationToken = default)
    {
        var speciality = (await records.MyDoctorAsync(cancellationToken))?.Speciality;
        var rows = await db.ClinicalTemplates.AsNoTracking().Where(t => t.IsActive && (t.Speciality == null || speciality == null || t.Speciality == speciality)).OrderBy(t => t.Name).ToListAsync(cancellationToken);
        return rows.Select(ToDto).ToList();
    }

    public async Task<ClinicalTemplateDto> SaveTemplateAsync(int? id, SaveClinicalTemplateRequest r, CancellationToken cancellationToken = default)
    {
        var name = r.Name.Trim();
        await FreeAsync(db.ClinicalTemplates.AnyAsync(t => t.Name == name && t.Id != id, cancellationToken), "name", name);
        var fields = TemplateFields.Write(r.Sections);
        var one = id is null ? db.ClinicalTemplates.Add(new ClinicalTemplate(r.Name, r.Kind, r.Speciality, fields)).Entity : await FindAsync(db.ClinicalTemplates, id.Value, "Template", cancellationToken);
        if (id is not null && one.Fields != fields && await db.Encounters.IgnoreQueryFilters().AnyAsync(e => e.TemplateId == id && e.SignedAt != null, cancellationToken))
        {
            // The answers in signed records are read against these questions.
            throw new BusinessRuleException(ErrorCodes.InUse, "Signed consultations were written with this template, so its fields stay as they are. Make a new template and switch this one off.");
        }

        one.Update(r.Name, r.Kind, r.Speciality, fields, r.IsActive);
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(one);
    }

    private static ClinicalTemplateDto ToDto(ClinicalTemplate t) => new(t.Id, t.Name, t.Kind, t.Speciality, TemplateFields.Parse(t.Fields), t.IsActive);

    /* ── Prescription templates ───────────────────────────────────────────── */

    public async Task<IReadOnlyList<PrescriptionTemplateDto>> PrescriptionTemplatesAsync(CancellationToken cancellationToken = default)
    {
        var mine = (await records.MyDoctorAsync(cancellationToken))?.Id;
        var rows = await db.PrescriptionTemplates.AsNoTracking().Where(t => t.DoctorId == null || t.DoctorId == mine).OrderBy(t => t.Name).ToListAsync(cancellationToken);
        return rows.Select(ToDto).ToList();
    }

    public async Task<PrescriptionTemplateDto> SavePrescriptionTemplateAsync(int? id, SavePrescriptionTemplateRequest r, CancellationToken cancellationToken = default)
    {
        var mine = (await records.MyDoctorAsync(cancellationToken))?.Id;
        if (!r.IsShared && mine is null)
        {
            throw ValidationFailedException.ForField("isShared", "Only a doctor can keep a template of their own.");
        }

        var items = JsonSerializer.Serialize(r.Items, MediCoreJson.Default);
        var doctorId = r.IsShared ? null : mine;
        var one = id is null ? db.PrescriptionTemplates.Add(new PrescriptionTemplate(r.Name, doctorId, items)).Entity : await OwnTemplateAsync(id.Value, mine, cancellationToken);
        one.Update(r.Name, doctorId, items);
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(one);
    }

    public async Task RemovePrescriptionTemplateAsync(int id, CancellationToken cancellationToken = default)
    {
        db.PrescriptionTemplates.Remove(await OwnTemplateAsync(id, (await records.MyDoctorAsync(cancellationToken))?.Id, cancellationToken));
        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task<PrescriptionTemplate> OwnTemplateAsync(int id, int? mine, CancellationToken cancellationToken) =>
        await db.PrescriptionTemplates.SingleOrDefaultAsync(t => t.Id == id && (t.DoctorId == null || t.DoctorId == mine), cancellationToken) ?? throw NotFoundException.For("Template", id);

    private static PrescriptionTemplateDto ToDto(PrescriptionTemplate t) =>
        new(t.Id, t.Name, t.DoctorId is null, JsonSerializer.Deserialize<List<PrescriptionLine>>(t.Items, MediCoreJson.Default) ?? []);

    /* ── Any of them ──────────────────────────────────────────────────────── */

    public async Task RemoveAsync(string catalog, int id, CancellationToken cancellationToken = default)
    {
        switch (catalog)
        {
            case "diagnoses": db.Diagnoses.Remove(await FindAsync(db.Diagnoses, id, "Diagnosis", cancellationToken)); break;
            case "medicines": db.Medicines.Remove(await FindAsync(db.Medicines, id, "Medicine", cancellationToken)); break;
            case "lab-tests": db.LabTests.Remove(await FindAsync(db.LabTests, id, "Test", cancellationToken)); break;
            case "templates": db.ClinicalTemplates.Remove(await FindAsync(db.ClinicalTemplates, id, "Template", cancellationToken)); break;
            default: throw new NotFoundException("There is no such catalogue.");
        }

        await db.SaveChangesAsync(cancellationToken);
    }

    private static async Task<T> FindAsync<T>(DbSet<T> set, int id, string name, CancellationToken cancellationToken)
        where T : Entity<int> =>
        await set.SingleOrDefaultAsync(e => e.Id == id, cancellationToken) ?? throw NotFoundException.For(name, id);

    private static async Task FreeAsync(Task<bool> taken, string field, string value)
    {
        if (await taken)
        {
            throw ConflictException.Duplicate(field, $"'{value}' is already in the list.");
        }
    }

    private static IQueryable<T> Pick<T>(IQueryable<T> rows, LookupRequest request, System.Linq.Expressions.Expression<Func<T, bool>> active)
        where T : Entity<int>
    {
        var ids = request.ParseIds();
        return ids.Count > 0 ? rows.Where(e => ids.Contains(e.Id)) : request.IncludeInactive ? rows : rows.Where(active);
    }

    private static LookupRequest Paged(LookupRequest request) =>
        request.ParseIds().Count > 0 ? request with { Page = 1, PageSize = LookupRequest.MaxPageSize } : request;
}
