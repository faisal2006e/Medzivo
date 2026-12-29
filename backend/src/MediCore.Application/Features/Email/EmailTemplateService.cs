using System.Text.Json;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Models;
using MediCore.Domain.Common;
using MediCore.Domain.Email;
using Microsoft.EntityFrameworkCore;

namespace MediCore.Application.Features.Email;

public sealed record EmailTemplateDto(
    int Id,
    string Name,
    EmailTemplateKind Kind,
    string Subject,
    EmailTemplateBody Body,
    bool IsDefault,
    bool IsActive,
    DateTime CreatedAt,
    string RowVersion);

public sealed record SaveEmailTemplateRequest(
    string Name,
    EmailTemplateKind Kind,
    EmailTemplateBody Body,
    bool IsActive = true,
    string? RowVersion = null);

/// <summary>What a kind of message may say, for the designer's list of fields.</summary>
public sealed record EmailTemplateKindDto(EmailTemplateKind Kind, IReadOnlyList<MergeField> Fields);

public sealed record PreviewEmailTemplateRequest(EmailTemplateKind Kind, EmailTemplateBody Body);

public sealed record EmailPreviewDto(string Subject, string Html, string Text);

/// <summary>
/// The clinic's own email templates (docs/33).
///
/// <para>
/// A template is checked when it is saved and again before it is sent: every block is a kind the
/// server declared, and every merge field is a name that kind of message actually provides. A
/// template that asks for <c>{{invoice.total}}</c> in a report is refused where it is written,
/// rather than arriving in somebody's inbox with a hole in it.
/// </para>
/// </summary>
public sealed class EmailTemplateService(IAppDbContext db, TimeProvider time)
{
    public static readonly JsonSerializerOptions Json = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull,
    };

    /// <summary>What each kind of message may say.</summary>
    public static IReadOnlyList<EmailTemplateKindDto> Kinds() =>
    [
        .. Enum.GetValues<EmailTemplateKind>().Select(kind => new EmailTemplateKindDto(kind, MergeFields.For(kind))),
    ];

    public async Task<IReadOnlyList<EmailTemplateDto>> ListAsync(CancellationToken cancellationToken = default) =>
    [
        .. (await db.EmailTemplates.AsNoTracking().OrderBy(one => one.Kind).ThenBy(one => one.Name).ToListAsync(cancellationToken))
            .Select(Describe),
    ];

    public async Task<EmailTemplateDto> GetAsync(int id, CancellationToken cancellationToken = default) =>
        Describe(await LoadAsync(id, cancellationToken));

    public async Task<EmailTemplateDto> CreateAsync(SaveEmailTemplateRequest request, CancellationToken cancellationToken = default)
    {
        var body = Checked(request.Kind, request.Body);
        var template = new EmailTemplate(request.Name, request.Kind, body.Subject, JsonSerializer.Serialize(body, Json));
        template.SetActive(request.IsActive);
        db.EmailTemplates.Add(template);

        // The first of its kind is the one everything uses, so a clinic that designs one is using it.
        if (!await db.EmailTemplates.AnyAsync(one => one.Kind == request.Kind && one.IsDefault, cancellationToken))
        {
            template.SetDefault(true);
        }

        await db.SaveChangesAsync(cancellationToken);
        return Describe(template);
    }

    public async Task<EmailTemplateDto> UpdateAsync(int id, SaveEmailTemplateRequest request, CancellationToken cancellationToken = default)
    {
        var template = await LoadAsync(id, cancellationToken);
        db.ExpectRowVersion(template, request.RowVersion);
        var body = Checked(template.Kind, request.Body);
        template.Update(request.Name, body.Subject, JsonSerializer.Serialize(body, Json));
        template.SetActive(request.IsActive);
        await db.SaveChangesAsync(cancellationToken);
        return Describe(template);
    }

    /// <summary>Hands the default over, so a kind always has exactly one.</summary>
    public async Task<EmailTemplateDto> MakeDefaultAsync(int id, CancellationToken cancellationToken = default)
    {
        var template = await LoadAsync(id, cancellationToken);
        var others = await db.EmailTemplates.Where(one => one.Kind == template.Kind && one.Id != id && one.IsDefault).ToListAsync(cancellationToken);
        foreach (var other in others)
        {
            other.SetDefault(false);
        }

        template.SetDefault(true);
        await db.SaveChangesAsync(cancellationToken);
        return Describe(template);
    }

    public async Task DeleteAsync(int id, CancellationToken cancellationToken = default)
    {
        var template = await LoadAsync(id, cancellationToken);
        if (template.IsDefault)
        {
            throw new BusinessRuleException(ErrorCodes.InvalidState, "Make another template of this kind the default one first.");
        }

        db.EmailTemplates.Remove(template);
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>What it would look like, filled in with the examples the fields carry.</summary>
    public EmailPreviewDto Preview(PreviewEmailTemplateRequest request)
    {
        var body = Checked(request.Kind, request.Body);
        var (subject, html, text) = EmailRenderer.Render(body, Sample(request.Kind, time.GetUtcNow().UtcDateTime));
        return new EmailPreviewDto(subject, html, text);
    }

    /// <summary>
    /// The template that was chosen for one message, falling back to the clinic's default and then to
    /// the plain built-in layout.
    ///
    /// <para>
    /// A template that has since been deleted or switched off <b>falls back</b> rather than stopping
    /// the post: a schedule should not go quiet because somebody tidied up the email designs.
    /// </para>
    /// </summary>
    public async Task<EmailTemplateBody?> ChosenAsync(int? id, EmailTemplateKind kind, CancellationToken cancellationToken = default)
    {
        if (id is not { } chosen)
        {
            return await DefaultAsync(kind, cancellationToken);
        }

        var template = await db.EmailTemplates.AsNoTracking()
            .FirstOrDefaultAsync(one => one.Id == chosen && one.Kind == kind && one.IsActive, cancellationToken);
        return template is null ? await DefaultAsync(kind, cancellationToken) : Read(template);
    }

    /// <summary>The template a message of this kind uses, or null for the plain built-in layout.</summary>
    public async Task<EmailTemplateBody?> DefaultAsync(EmailTemplateKind kind, CancellationToken cancellationToken = default)
    {
        var template = await db.EmailTemplates.AsNoTracking()
            .FirstOrDefaultAsync(one => one.Kind == kind && one.IsDefault && one.IsActive, cancellationToken);
        return template is null ? null : Read(template);
    }

    /// <summary>Made-up content of the right shape, so the designer shows a real message.</summary>
    public static EmailContent Sample(EmailTemplateKind kind, DateTime now)
    {
        var fields = MergeFields.For(kind).ToDictionary(field => field.Name, field => field.Example, StringComparer.Ordinal);
        string[] headers = ["Day", "Consultations", "Patients"];
        string[][] rows = [["05/10/2026", "37", "34"], ["06/10/2026", "41", "39"]];
        string[] totals = ["Total", "78", "73"];

        var numbers = Enumerable.Range(1, headers.Length - 1).ToHashSet();
        return new EmailContent
        {
            Fields = fields,
            Lines = new EmailLines(headers, [.. rows.Select(row => (IReadOnlyList<string>)row)], totals) { NumberColumns = numbers },
            Figures = [new EmailFigure("Consultations", "78"), new EmailFigure("Not signed", "3")],
            Footer = "Sent by Greenfield Clinic.",
        };
    }

    /* ── The small print ─────────────────────────────────────────────────── */

    /// <summary>A template this kind of message can actually fill in, or a message saying why not.</summary>
    public static EmailTemplateBody Checked(EmailTemplateKind kind, EmailTemplateBody body)
    {
        if (string.IsNullOrWhiteSpace(body.Subject))
        {
            throw ValidationFailedException.ForField("subject", "An email needs a subject.");
        }

        if (body.Subject.Length > EmailTemplate.SubjectMaxLength)
        {
            throw ValidationFailedException.ForField("subject", $"A subject is at most {EmailTemplate.SubjectMaxLength} characters.");
        }

        if (body.Blocks.Count == 0)
        {
            throw ValidationFailedException.ForField("blocks", "An email needs something in it.");
        }

        if (body.Blocks.Count > 40)
        {
            throw ValidationFailedException.ForField("blocks", "An email has at most 40 blocks.");
        }

        for (var index = 0; index < body.Blocks.Count; index++)
        {
            var block = body.Blocks[index];
            if (!EmailBlockKinds.All.Contains(block.Kind))
            {
                throw ValidationFailedException.ForField($"blocks[{index}].kind", $"“{block.Kind}” is not something an email can hold.");
            }

            if (block.Kind is EmailBlockKinds.Image or EmailBlockKinds.Button && !IsSafeUrl(block.Url))
            {
                throw ValidationFailedException.ForField(
                    $"blocks[{index}].url",
                    "A web address starting http:// or https://.");
            }
        }

        var allowed = MergeFields.For(kind).Select(field => field.Name).ToHashSet(StringComparer.Ordinal);
        foreach (var used in EmailRenderer.FieldsUsed(body).Where(name => !allowed.Contains(name)))
        {
            throw ValidationFailedException.ForField("blocks", $"“{used}” is not something this kind of message knows.");
        }

        return body;
    }

    /// <summary>
    /// Only the two schemes an email client will follow. <c>javascript:</c> and <c>data:</c> are how a
    /// link or a picture becomes something else entirely.
    /// </summary>
    private static bool IsSafeUrl(string? url) =>
        Uri.TryCreate(url, UriKind.Absolute, out var parsed)
        && (parsed.Scheme == Uri.UriSchemeHttp || parsed.Scheme == Uri.UriSchemeHttps);

    private static EmailTemplateBody Read(EmailTemplate template) =>
        JsonSerializer.Deserialize<EmailTemplateBody>(template.Body, Json)
        ?? throw ValidationFailedException.ForField("body", "This template cannot be read.");

    private async Task<EmailTemplate> LoadAsync(int id, CancellationToken cancellationToken) =>
        await db.EmailTemplates.FirstOrDefaultAsync(one => one.Id == id, cancellationToken)
        ?? throw new NotFoundException("There is no such template.");

    private static EmailTemplateDto Describe(EmailTemplate template) => new(
        template.Id,
        template.Name,
        template.Kind,
        template.Subject,
        Read(template),
        template.IsDefault,
        template.IsActive,
        template.CreatedAt,
        RowVersions.Encode(template.RowVersion));
}
