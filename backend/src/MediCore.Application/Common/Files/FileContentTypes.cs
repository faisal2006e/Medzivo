namespace MediCore.Application.Common.Files;

/// <summary>The content type a stored file is served with, from the extension its first bytes earned it.</summary>
public static class FileContentTypes
{
    public static string Of(string pathOrExtension) => Path.GetExtension(pathOrExtension).ToLowerInvariant() switch
    {
        ".jpg" or ".jpeg" => "image/jpeg",
        ".png" => "image/png",
        ".webp" => "image/webp",
        ".pdf" => "application/pdf",
        _ => "application/octet-stream",
    };
}
