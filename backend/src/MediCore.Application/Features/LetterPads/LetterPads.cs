using System.Text.Json;
using System.Text.RegularExpressions;
using FluentValidation;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Grid;
using MediCore.Application.Common.Json;
using MediCore.Application.Common.Models;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Patients;
using MediCore.Domain.Clinical;
using MediCore.Domain.Common;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.LetterPads;

/// <summary>What a letter pad can show around the clinical text. A token is filled in when the page is printed.</summary>
public static class PadFields
{
    public static readonly IReadOnlySet<string> Kinds = new HashSet<string>(StringComparer.Ordinal) { "text", "image", "line", "box", "barcode" };

    public static readonly IReadOnlySet<string> Texts = new HashSet<string>(StringComparer.Ordinal)
    {
        "text",
        "clinicName", "clinicAddress", "clinicPhone", "clinicEmail", "branchName", "branchAddress", "branchPhone",
        "doctorName", "doctorSpeciality", "doctorQualifications", "doctorRegistration", "doctorPhone", "doctorEmail",
        "patientName", "patientCode", "patientAge", "patientGender", "patientPhone", "patientAddress",
        "documentTitle", "documentNumber", "date", "signedAt",
    };

    public static readonly IReadOnlySet<string> Images = new HashSet<string>(StringComparer.Ordinal) { "logo", "signature", "picture" };

    public static readonly IReadOnlySet<string> Barcodes = new HashSet<string>(StringComparer.Ordinal) { "patientCode", "documentNumber" };

    public static readonly IReadOnlySet<string> Alignments = new HashSet<string>(StringComparer.Ordinal) { "start", "center", "end" };

    /// <summary>How a prescription is set out: the medicines in a table, or the findings beside an Rx list.</summary>
    public static readonly IReadOnlySet<string> Layouts = new HashSet<string>(StringComparer.Ordinal) { "table", "columns" };

    public static readonly IReadOnlySet<string> Fonts = new HashSet<string>(StringComparer.Ordinal) { "sans", "serif", "times" };
}

/// <summary>One thing on the page, in the page's own millimetres from its top-left corner — as on Varnivo's labels.</summary>
public sealed record PadElementDto(
    string Kind,
    string Field,
    /// <summary>The words of a <c>text</c>, what goes in front of any other field, or the reference of a <c>picture</c>.</summary>
    string? Text,
    double XMm,
    double YMm,
    double WidthMm,
    double HeightMm,
    double FontPt,
    bool Bold,
    bool Italic,
    string Align,
    string Color,
    /// <summary>Already on the clinic's printed paper: drawn on screen, left out of the print.</summary>
    bool Preprinted = false);

/// <summary>Where the prescription, summary or letter is written.</summary>
public sealed record PadBodyDto(
    double XMm, double YMm, double WidthMm, double HeightMm, double FontPt, string Font,
    string Layout = "table",
    /// <summary>How wide the left column is, in the <c>columns</c> layout.</summary>
    double SideMm = 47,
    /// <summary>Doctors who print on this pad write the instructions in Urdu too.</summary>
    bool Urdu = false);

public sealed record LetterPadDto(
    int Id, string Name, double WidthMm, double HeightMm, PadBodyDto Body, IReadOnlyList<PadElementDto> Elements, bool IsDefault, bool IsActive, string RowVersion);

public sealed record SaveLetterPadRequest(string Name, double WidthMm, double HeightMm, PadBodyDto Body, IReadOnlyList<PadElementDto> Elements, string? RowVersion = null);

public sealed record PadPictureDto(string Reference);

public static class LetterPadJson
{
    private static readonly PadBodyDto StandardBody = new(15, 62, 180, 190, 10.5, "sans");

    private static readonly IReadOnlyList<PadElementDto> StandardElements =
    [
        new("image", "logo", null, 15, 10, 24, 24, 10, false, false, "start", "#111827"),
        new("text", "clinicName", null, 42, 10, 88, 8, 16, true, false, "start", "#0f4c5c"),
        new("text", "branchAddress", null, 42, 19, 88, 9, 8.5, false, false, "start", "#4b5563"),
        new("text", "branchPhone", "Tel: ", 42, 28, 88, 5, 8.5, false, false, "start", "#4b5563"),
        new("text", "doctorName", null, 132, 10, 63, 7, 12, true, false, "end", "#111827"),
        new("text", "doctorQualifications", null, 132, 17, 63, 9, 8.5, false, false, "end", "#4b5563"),
        new("text", "doctorSpeciality", null, 132, 26, 63, 5, 8.5, false, false, "end", "#4b5563"),
        new("text", "doctorRegistration", "Reg. no. ", 132, 31, 63, 5, 8.5, false, false, "end", "#4b5563"),
        new("line", "text", null, 15, 39, 180, 0.6, 10, false, false, "start", "#0f4c5c"),
        new("text", "patientName", null, 15, 42, 90, 6, 10.5, true, false, "start", "#111827"),
        new("text", "patientAge", null, 105, 42, 45, 6, 9.5, false, false, "start", "#111827"),
        new("text", "date", "Date: ", 150, 42, 45, 6, 9.5, false, false, "end", "#111827"),
        new("text", "patientCode", "Record no. ", 15, 48, 90, 5, 8.5, false, false, "start", "#4b5563"),
        new("text", "documentNumber", "No. ", 150, 48, 45, 5, 8.5, false, false, "end", "#4b5563"),
        new("line", "text", null, 15, 56, 180, 0.3, 10, false, false, "start", "#9ca3af"),
        new("image", "signature", null, 145, 255, 50, 16, 10, false, false, "end", "#111827"),
        new("line", "text", null, 145, 272, 50, 0.3, 10, false, false, "start", "#6b7280"),
        new("text", "doctorName", null, 145, 273, 50, 5, 8.5, false, false, "center", "#111827"),
        new("text", "text", "Not valid without the doctor's signature.", 15, 283, 180, 5, 7.5, false, true, "center", "#6b7280"),
    ];

    /// <summary>The pad every clinic starts with: A4, letterhead across the top, signature at the foot.</summary>
    public static (decimal Width, decimal Height, string Body, string Elements) Standard() => (210m, 297m, Write(StandardBody), Write(StandardElements));

    /// <summary>The files the drawing names: its own pictures, not the logo or a signature.</summary>
    public static IEnumerable<string> Pictures(string elements) => Elements(elements).Where(IsPicture).Select(e => e.Text!);

    /// <summary>The same drawing, naming <paramref name="newReference"/> where it named <paramref name="reference"/>.</summary>
    public static string Repoint(string elements, string reference, string newReference) =>
        Write(Elements(elements).Select(e => IsPicture(e) && e.Text == reference ? e with { Text = newReference } : e).ToList());

    private static bool IsPicture(PadElementDto e) => e is { Kind: "image", Field: "picture", Text.Length: > 0 };

    private static List<PadElementDto> Elements(string json) => JsonSerializer.Deserialize<List<PadElementDto>>(json, MediCoreJson.Default) ?? [];

    public static string Write<T>(T value) => JsonSerializer.Serialize(value, MediCoreJson.Default);

    public static LetterPadDto ToDto(LetterPad p) => new(
        p.Id, p.Name, (double)p.WidthMm, (double)p.HeightMm,
        JsonSerializer.Deserialize<PadBodyDto>(p.Body, MediCoreJson.Default) ?? StandardBody,
        Elements(p.Elements),
        p.IsDefault, p.IsActive, RowVersions.Encode(p.RowVersion));
}

/// <summary>Everything a drawing may hold is checked before it is kept, so the printer meets no surprises.</summary>
public sealed partial class SaveLetterPadRequestValidator : AbstractValidator<SaveLetterPadRequest>
{
    public const int MaxElements = 60;
    private const double Slack = 0.5;

    public SaveLetterPadRequestValidator()
    {
        RuleFor(x => x.Name).NotEmpty().MaximumLength(LetterPad.NameMaxLength);
        RuleFor(x => x.WidthMm).InclusiveBetween((double)LetterPad.MinSideMm, (double)LetterPad.MaxSideMm);
        RuleFor(x => x.HeightMm).InclusiveBetween((double)LetterPad.MinSideMm, (double)LetterPad.MaxSideMm);
        RuleFor(x => x.Body).NotNull();
        RuleFor(x => x.Body)
            .Must((pad, b) => b.WidthMm >= 40 && b.HeightMm >= 30 && Fits(pad, b.XMm, b.YMm, b.WidthMm, b.HeightMm)).WithMessage("The writing area must fit on the page, at least 40 by 30 mm.")
            .Must(b => b.FontPt is >= 6 and <= 24 && PadFields.Fonts.Contains(b.Font)).WithMessage("The text is between 6 and 24 points.")
            .Must(b => PadFields.Layouts.Contains(b.Layout)).WithMessage("Not a layout a prescription has.")
            .Must(b => b.Layout != "columns" || (b.SideMm >= 25 && b.WidthMm - b.SideMm >= 60)).WithMessage("The left column is at least 25 mm wide, and leaves 60 mm for the medicines.")
            .When(x => x.Body is not null);
        RuleFor(x => x.Elements).NotNull().Must(e => e.Count <= MaxElements).WithMessage($"A letter pad holds up to {MaxElements} things.");
        Element((_, e) => PadFields.Kinds.Contains(e.Kind), "Not something a letter pad can show.");
        Element((_, e) => e.Kind switch
        {
            "text" => PadFields.Texts.Contains(e.Field),
            "image" => PadFields.Images.Contains(e.Field),
            "barcode" => PadFields.Barcodes.Contains(e.Field),
            _ => true,
        }, "Not a field a letter pad has.");
        Element((_, e) => PadFields.Alignments.Contains(e.Align), "Use start, center or end.");
        Element((_, e) => (e.Text?.Length ?? 0) <= 1000, "Up to 1,000 characters.");
        Element((_, e) => e.FontPt is >= 4 and <= 96, "Text is between 4 and 96 points.");
        Element((_, e) => e.Color is not null && Hex().IsMatch(e.Color), "A colour is written #rrggbb.");
        Element((_, e) => e is not { Kind: "image", Field: "picture" } || (e.Text is not null && Picture().IsMatch(e.Text)), "Upload the picture first.");
        Element((_, e) => e.WidthMm >= 0.1 && e.HeightMm >= 0.1, "This is too small to print.");
        Element((pad, e) => Fits(pad, e.XMm, e.YMm, e.WidthMm, e.HeightMm), "This does not fit on the page.");
    }

    private void Element(Func<SaveLetterPadRequest, PadElementDto, bool> rule, string message) =>
        RuleForEach(x => x.Elements).Must((pad, element) => rule(pad, element)).WithMessage(message).OverridePropertyName("elements");

    private static bool Fits(SaveLetterPadRequest pad, double x, double y, double width, double height) =>
        x >= 0 && y >= 0 && x + width <= pad.WidthMm + Slack && y + height <= pad.HeightMm + Slack;

    [GeneratedRegex("^#[0-9a-fA-F]{6}$")]
    private static partial Regex Hex();

    /// <summary>Only a file this server stored for a letter pad: never an address somewhere else.</summary>
    [GeneratedRegex(@"^(?!.*\.\.)[A-Za-z0-9:_/-]*letterpads/[A-Za-z0-9_/-]+\.(jpg|png|webp)$")]
    private static partial Regex Picture();
}

public sealed class LetterPadRow
{
    public int Id { get; set; }
    public string Name { get; set; } = string.Empty;
    public decimal WidthMm { get; set; }
    public decimal HeightMm { get; set; }
    public int Doctors { get; set; }
    public bool IsDefault { get; set; }
    public DateTime CreatedAt { get; set; }
}

public static class LetterPadsGrid
{
    public const string Id = "letter-pads";

    public static GridDefinition<LetterPadRow> Definition { get; } = new()
    {
        Id = Id,
        ViewPermissions = [Permissions.Catalog.LetterPads],
        DefaultSort = new GridSort("name", GridSort.Ascending),
        SearchColumns = ["name"],
        Columns =
        [
            GridColumn.Number("id", "Id") with { HiddenByDefault = true, AlwaysInclude = true },
            GridColumn.Text("name", "Letter pad"),
            GridColumn.Number("widthMm", "Width (mm)"),
            GridColumn.Number("heightMm", "Height (mm)"),
            GridColumn.Number("doctors", "Doctors using it"),
            GridColumn.Boolean("isDefault", "Default") with { AlwaysInclude = true },
            GridColumn.DateTime("createdAt", "Created"),
        ],
        Source = ctx => ctx.Db.LetterPads.Select(p => new LetterPadRow
        {
            Id = p.Id, Name = p.Name, WidthMm = p.WidthMm, HeightMm = p.HeightMm, IsDefault = p.IsDefault, CreatedAt = p.CreatedAt,
            Doctors = ctx.Db.Doctors.Count(d => d.LetterPadId == p.Id),
        }),
    };
}

public sealed class LetterPadService(IAppDbContext db, IFileStorage storage)
{
    public const int MaxPictureBytes = 4 * 1024 * 1024;

    public async Task<IReadOnlyList<LetterPadDto>> ListAsync(CancellationToken cancellationToken = default) =>
        (await db.LetterPads.AsNoTracking().OrderByDescending(p => p.IsDefault).ThenBy(p => p.Name).ToListAsync(cancellationToken)).Select(LetterPadJson.ToDto).ToList();

    public async Task<LetterPadDto> GetAsync(int id, CancellationToken cancellationToken = default) =>
        LetterPadJson.ToDto(await FindAsync(id, cancellationToken));

    /// <summary>The pad a doctor prints on: their own, else the default, else the one every clinic starts with.</summary>
    public async Task<LetterPadDto> ForDoctorAsync(int? doctorId, CancellationToken cancellationToken = default)
    {
        var own = await db.Doctors.AsNoTracking().Where(d => d.Id == doctorId).Select(d => d.LetterPadId).SingleOrDefaultAsync(cancellationToken);
        var pad = await db.LetterPads.AsNoTracking().Where(p => p.Id == own || p.IsDefault).OrderBy(p => p.IsDefault).FirstOrDefaultAsync(cancellationToken);
        if (pad is not null)
        {
            return LetterPadJson.ToDto(pad);
        }

        var (width, height, body, elements) = LetterPadJson.Standard();
        return LetterPadJson.ToDto(new LetterPad("Standard A4", width, height, body, elements));
    }

    public async Task<LetterPadDto> SaveAsync(int? id, SaveLetterPadRequest r, CancellationToken cancellationToken = default)
    {
        var name = r.Name.Trim();
        if (await db.LetterPads.AnyAsync(p => p.Name == name && p.Id != id, cancellationToken))
        {
            throw ConflictException.Duplicate("name", $"There is already a letter pad called '{name}'.");
        }

        var (body, elements) = (LetterPadJson.Write(r.Body), LetterPadJson.Write(r.Elements));
        LetterPad pad;
        if (id is null)
        {
            pad = new LetterPad(name, (decimal)r.WidthMm, (decimal)r.HeightMm, body, elements);
            pad.SetDefault(!await db.LetterPads.AnyAsync(p => p.IsDefault, cancellationToken));
            db.LetterPads.Add(pad);
        }
        else
        {
            pad = await FindAsync(id.Value, cancellationToken);
            db.ExpectRowVersion(pad, r.RowVersion);
            pad.Update(name, (decimal)r.WidthMm, (decimal)r.HeightMm, body, elements);
        }

        await db.SaveChangesAsync(cancellationToken);
        return LetterPadJson.ToDto(pad);
    }

    public async Task<LetterPadDto> SetDefaultAsync(int id, CancellationToken cancellationToken = default)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var pad = await FindAsync(id, cancellationToken);
        foreach (var other in await db.LetterPads.Where(p => p.IsDefault && p.Id != id).ToListAsync(cancellationToken))
        {
            other.SetDefault(false);
        }

        await db.SaveChangesAsync(cancellationToken);
        pad.SetDefault(true);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
        return LetterPadJson.ToDto(pad);
    }

    public async Task RemoveAsync(int id, CancellationToken cancellationToken = default)
    {
        var pad = await FindAsync(id, cancellationToken);
        if (pad.IsDefault)
        {
            throw new BusinessRuleException(ErrorCodes.BusinessRuleViolation, "Make another letter pad the default first.");
        }

        if (await db.Doctors.AnyAsync(d => d.LetterPadId == id, cancellationToken))
        {
            throw new BusinessRuleException(ErrorCodes.InUse, "A doctor prints on this letter pad. Give them another one first.");
        }

        db.LetterPads.Remove(pad);
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>A picture for a letterhead. Public like the logo: it goes on paper handed to anybody.</summary>
    public async Task<PadPictureDto> AddPictureAsync(Stream content, long length, CancellationToken cancellationToken = default)
    {
        var (buffer, extension) = await Uploads.ReadImageAsync(content, length, MaxPictureBytes, cancellationToken);
        await using (buffer)
        {
            return new PadPictureDto(await storage.SaveAsync(buffer, "letterpads", extension, cancellationToken));
        }
    }

    private async Task<LetterPad> FindAsync(int id, CancellationToken cancellationToken) =>
        await db.LetterPads.SingleOrDefaultAsync(p => p.Id == id, cancellationToken) ?? throw NotFoundException.For("Letter pad", id);
}
