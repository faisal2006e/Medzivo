namespace MediCore.Application.Common.Abstractions;

public enum LinkedFile
{
    Document,
    PatientPhoto,
    Signature,
}

/// <summary>What a file link opens, for whom, until when — sealed, so none of it can be changed or guessed.</summary>
public sealed record FileLink(LinkedFile Kind, int Id, int? UserId, int? PatientId, DateTime ExpiresAt);

/// <summary>
/// Short-lived links to private files (spec §9, §15). The permission is checked when the link is
/// made; the link itself opens one file, in one clinic, for a few minutes.
/// </summary>
public interface IFileLinks
{
    string Url(FileLink link);

    /// <summary>The link a token holds, or null when it was altered, expired or belongs to another clinic.</summary>
    FileLink? Open(string token);
}
