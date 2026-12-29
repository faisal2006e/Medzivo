using System.Text.Json;
using MediCore.Application.Common.Json;
using MediCore.Domain.Common;

namespace MediCore.Application.Features.Catalogs;

public sealed record TemplateField(string Key, string Label, string Type, bool Required, IReadOnlyList<string>? Options = null, string? Unit = null);

public sealed record TemplateSection(string Key, string Title, IReadOnlyList<TemplateField> Fields);

/// <summary>The fields of a clinical template (spec §11), and the answers a consultation keeps for them.</summary>
public static class TemplateFields
{
    public static readonly IReadOnlySet<string> Types = new HashSet<string>(StringComparer.Ordinal) { "text", "longText", "number", "date", "yesno", "choice" };

    public static IReadOnlyList<TemplateSection> Parse(string json) => JsonSerializer.Deserialize<List<TemplateSection>>(json, MediCoreJson.Default) ?? [];

    public static string Write(IReadOnlyList<TemplateSection> sections) => JsonSerializer.Serialize(sections, MediCoreJson.Default);

    /// <summary>Answers are a flat object of field key → text.</summary>
    public static Dictionary<string, string?> ParseValues(string json)
    {
        try
        {
            return JsonSerializer.Deserialize<Dictionary<string, string?>>(json, MediCoreJson.Default) ?? [];
        }
        catch (JsonException)
        {
            throw ValidationFailedException.ForField("templateValues", "The template's answers could not be read.");
        }
    }
}
