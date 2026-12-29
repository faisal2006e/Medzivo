using System.Security.Cryptography;
using FluentValidation;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Files;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Patients;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Documents;

public sealed record DocumentDto(
    int Id, int PatientId, string PatientName, int BranchId, int? EncounterId, int? LabOrderId, string Title, DocumentType Type, DocumentAccess Access,
    string FileName, string ContentType, long Size, DateTime CreatedAt, string? UploadedBy, DateTime? VerifiedAt, DateTime? ReleasedAt);

/// <summary>An address that opens one document until <paramref name="ExpiresAt"/>, for the person who asked.</summary>
public sealed record DocumentLinkDto(string Url, DateTime ExpiresAt, string ContentType);

public sealed record DescribeDocumentRequest(string Title, DocumentType Type, DocumentAccess Access);

public sealed record UploadDocument(int PatientId, int? EncounterId, int? LabOrderId, int? BranchId, string Title, DocumentType Type, DocumentAccess Access, string FileName);

public sealed class DescribeDocumentRequestValidator : AbstractValidator<DescribeDocumentRequest>
{
    public DescribeDocumentRequestValidator()
    {
        RuleFor(x => x.Title).NotEmpty().MaximumLength(200);
        RuleFor(x => x.Type).IsInEnum();
        RuleFor(x => x.Access).IsInEnum();
    }
}

public sealed class DocumentRow
{
    public int Id { get; set; }
    public DateTime CreatedAt { get; set; }
    public string Title { get; set; } = string.Empty;
    public DocumentType Type { get; set; }
    public DocumentAccess Access { get; set; }
    public int PatientId { get; set; }
    public string PatientCode { get; set; } = string.Empty;
    public string PatientName { get; set; } = string.Empty;
    public string FileName { get; set; } = string.Empty;
    public string ContentType { get; set; } = string.Empty;
    public long Size { get; set; }
    public string? UploadedBy { get; set; }
    public bool IsVerified { get; set; }
    public bool IsReleased { get; set; }
}

public static class DocumentsGrid
{
    public const string Id = "documents";

    public static GridDefinition<DocumentRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.Document.View],
        DefaultSort = new GridSort("createdAt", GridSort.Descending),
        SearchColumns = ["title", "patientName", "patientCode", "fileName"],
        Params = new Dictionary<string, GridParam> { ["patientId"] = new(GridParamType.Number) },
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.DateTime("createdAt", "Added"),
            GridColumn.Text("title", "Document"),
            GridColumn.Enum("type", "Type"),
            GridColumn.Enum("access", "Access") with { AlwaysInclude = true },
            GridColumn.Number("patientId", "Patient id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("patientCode", "Record no."),
            GridColumn.Text("patientName", "Patient"),
            GridColumn.Text("fileName", "File") with { HiddenByDefault = true },
            GridColumn.Text("contentType", "Format") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Number("size", "Size (bytes)") with { HiddenByDefault = true },
            GridColumn.Text("uploadedBy", "Added by"),
            GridColumn.Boolean("isVerified", "Verified") with { AlwaysInclude = true },
            GridColumn.Boolean("isReleased", "Released") with { AlwaysInclude = true },
        ],
        Source = ctx =>
        {
            var restricted = ctx.Caller.Can(Permissions.Document.Restricted);
            return ctx.Db.ClinicalDocuments.Where(d => restricted || d.Access == DocumentAccess.Clinical).Select(d => new DocumentRow
            {
                Id = d.Id, CreatedAt = d.CreatedAt, Title = d.Title, Type = d.Type, Access = d.Access, PatientId = d.PatientId, PatientCode = d.Patient.Code, PatientName = d.Patient.FullName,
                FileName = d.FileName, ContentType = d.ContentType, Size = d.Size, UploadedBy = ctx.Db.Users.Where(u => u.Id == d.CreatedBy).Select(u => u.FullName).FirstOrDefault(),
                IsVerified = d.VerifiedAt != null, IsReleased = d.ReleasedAt != null,
            });
        },
    };
}

public sealed class DocumentService(IAppDbContext db, IPrivateFileStorage files, IFileLinks links, ICurrentUser user, ICurrentPermissions permissions, RecordKeeper records)
{
    public const int MaxBytes = 25 * 1024 * 1024;

    /// <summary>Long enough to open a file, too short to pass the address on.</summary>
    public static readonly TimeSpan LinkLasts = TimeSpan.FromMinutes(5);

    public async Task<DocumentDto> GetAsync(int id, CancellationToken cancellationToken = default) => await ToDtoAsync(await FindAsync(id, cancellationToken), cancellationToken);

    public async Task<DocumentDto> UploadAsync(UploadDocument r, Stream content, long length, CancellationToken cancellationToken = default)
    {
        await records.RequirePatientAsync(r.PatientId, cancellationToken);
        var visit = await records.VisitAsync(r.EncounterId, r.PatientId, cancellationToken);
        var branchId = await records.BranchAsync(visit?.BranchId ?? r.BranchId, cancellationToken);
        if (r.LabOrderId is { } order && !await db.LabOrders.AnyAsync(o => o.Id == order && o.PatientId == r.PatientId, cancellationToken))
        {
            throw NotFoundException.For("Laboratory order", order);
        }

        await RequireAccessAsync(r.Access, cancellationToken);
        var (buffer, extension) = await Uploads.ReadDocumentAsync(content, length, MaxBytes, cancellationToken);
        await using (buffer)
        {
            var hash = Convert.ToHexString(await SHA256.HashDataAsync(buffer, cancellationToken));
            buffer.Position = 0;
            var reference = await files.SaveAsync(buffer, "documents", extension, cancellationToken);
            var name = Path.GetFileName(r.FileName);
            var document = new ClinicalDocument(
                r.PatientId, branchId, visit?.Id, r.LabOrderId, reference, name.Length is 0 or > 200 ? "document" + extension : name, FileContentTypes.Of(extension), length, hash);
            document.Describe(r.Title, r.Type, r.Access);
            db.ClinicalDocuments.Add(document);
            await db.SaveChangesAsync(cancellationToken);
            return await ToDtoAsync(await FindAsync(document.Id, cancellationToken), cancellationToken);
        }
    }

    public async Task<DocumentDto> DescribeAsync(int id, DescribeDocumentRequest r, CancellationToken cancellationToken = default)
    {
        await RequireAccessAsync(r.Access, cancellationToken);
        return await ChangeAsync(id, d => d.Describe(r.Title, r.Type, r.Access), cancellationToken);
    }

    public Task<DocumentDto> VerifyAsync(int id, CancellationToken cancellationToken = default) => ChangeAsync(id, d => d.Verify(records.UserId, records.Now), cancellationToken);

    public Task<DocumentDto> ReleaseAsync(int id, bool release, CancellationToken cancellationToken = default) => ChangeAsync(id, d => d.SetReleased(release, records.Now), cancellationToken);

    /// <summary>Hidden from every list; the row and the file are kept, because a clinical record is not destroyed by a click.</summary>
    public async Task DeleteAsync(int id, CancellationToken cancellationToken = default)
    {
        db.ClinicalDocuments.Remove(await FindAsync(id, cancellationToken));
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>The permission is checked here and the opening noted; the link then opens this one file for five minutes.</summary>
    public async Task<DocumentLinkDto> LinkAsync(int id, CancellationToken cancellationToken = default)
    {
        var d = await FindAsync(id, cancellationToken);
        records.Note(d.PatientId, AccessActions.Downloaded, "Document", id, d.BranchId);
        await db.SaveChangesAsync(cancellationToken);
        var expires = records.Now + LinkLasts;
        return new DocumentLinkDto(links.Url(new FileLink(LinkedFile.Document, id, user.UserId, null, expires)), expires, d.ContentType);
    }

    private async Task<DocumentDto> ChangeAsync(int id, Action<ClinicalDocument> change, CancellationToken cancellationToken)
    {
        var document = await FindAsync(id, cancellationToken);
        change(document);
        await db.SaveChangesAsync(cancellationToken);
        return await ToDtoAsync(document, cancellationToken);
    }

    /// <summary>A restricted document does not exist for somebody who may not open it.</summary>
    private async Task<ClinicalDocument> FindAsync(int id, CancellationToken cancellationToken)
    {
        var restricted = (await permissions.GetAsync(cancellationToken)).Has(Permissions.Document.Restricted);
        return await db.ClinicalDocuments.Include(d => d.Patient).SingleOrDefaultAsync(d => d.Id == id && (restricted || d.Access == DocumentAccess.Clinical), cancellationToken)
            ?? throw NotFoundException.For("Document", id);
    }

    private async Task RequireAccessAsync(DocumentAccess access, CancellationToken cancellationToken)
    {
        if (access == DocumentAccess.Restricted && !(await permissions.GetAsync(cancellationToken)).Has(Permissions.Document.Restricted))
        {
            throw new ForbiddenException("You may not open restricted documents, so you cannot make one.");
        }
    }

    private async Task<DocumentDto> ToDtoAsync(ClinicalDocument d, CancellationToken cancellationToken) => new(
        d.Id, d.PatientId, d.Patient.FullName, d.BranchId, d.EncounterId, d.LabOrderId, d.Title, d.Type, d.Access, d.FileName, d.ContentType, d.Size, d.CreatedAt,
        await db.Users.IgnoreQueryFilters(QueryFilters.Deleted).Where(u => u.Id == d.CreatedBy).Select(u => u.FullName).SingleOrDefaultAsync(cancellationToken), d.VerifiedAt, d.ReleasedAt);
}

/// <summary>
/// Opens what a sealed link names. The link carries no session, so what could have changed since it
/// was made is asked again: whether its maker may still sign in, and whether the file still stands.
/// </summary>
public sealed class LinkedFileService(IAppDbContext db, IPrivateFileStorage files, IFileLinks links, BranchScope scope)
{
    public async Task<(Stream Content, string ContentType, string FileName)?> OpenAsync(string token, CancellationToken cancellationToken = default)
    {
        if (links.Open(token) is not { } link)
        {
            return null;
        }

        if (link.UserId is { } userId && !await db.Users.AnyAsync(u => u.Id == userId && u.IsActive, cancellationToken))
        {
            return null;
        }

        scope.OpenAll(); // the branch was checked when the link was made; the link names one row and nothing else
        var (reference, name) = link.Kind switch
        {
            LinkedFile.Document => await db.ClinicalDocuments.AsNoTracking()
                .Where(d => d.Id == link.Id && (link.PatientId == null || (d.PatientId == link.PatientId && d.ReleasedAt != null)))
                .Select(d => new ValueTuple<string?, string>(d.FileReference, d.FileName)).SingleOrDefaultAsync(cancellationToken),
            LinkedFile.PatientPhoto => (await db.Patients.AsNoTracking().Where(p => p.Id == link.Id).Select(p => p.PhotoPath).SingleOrDefaultAsync(cancellationToken), "photo"),
            LinkedFile.Signature => (await db.Doctors.AsNoTracking().IgnoreQueryFilters(QueryFilters.Deleted).Where(d => d.Id == link.Id).Select(d => d.SignaturePath).SingleOrDefaultAsync(cancellationToken), "signature"),
            _ => (null, string.Empty),
        };
        return reference is not null && await files.OpenReadAsync(reference, cancellationToken) is { } content ? (content, FileContentTypes.Of(reference), name) : null;
    }
}
