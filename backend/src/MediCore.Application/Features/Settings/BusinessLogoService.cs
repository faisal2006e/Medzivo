using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Files;
using MediCore.Domain.Common;
using MediCore.Domain.Settings;

namespace MediCore.Application.Features.Settings;

/// <summary>
/// The business logo (docs/16 §5): a JPEG, PNG or WebP image — recognised by its first bytes —
/// stored with the public media (it prints on letter pads). Replacing it deletes the
/// old file once the new one is in the settings.
/// </summary>
public sealed class BusinessLogoService(SettingsService settings, IFileStorage files)
{
    public const int MaxLogoBytes = 1024 * 1024;
    public const string Folder = "business";

    public async Task<BusinessSettings> SetAsync(Stream content, long length, CancellationToken cancellationToken = default)
    {
        if (length <= 0 || length > MaxLogoBytes)
        {
            throw ValidationFailedException.ForField("file", $"The logo must be between 1 byte and {MaxLogoBytes / 1024 / 1024} MB.");
        }

        await using var buffer = new MemoryStream();
        await content.CopyToAsync(buffer, cancellationToken);
        var extension = ImageSniffer.ExtensionOf(buffer.GetBuffer().AsSpan(0, (int)buffer.Length))
            ?? throw ValidationFailedException.ForField("file", "Only JPEG, PNG or WebP images are accepted.");

        buffer.Position = 0;
        var path = await files.SaveAsync(buffer, Folder, extension, cancellationToken);
        var current = await settings.GetAsync<BusinessSettings>(cancellationToken);
        BusinessSettings saved;
        try
        {
            saved = await settings.ReplaceAsync(current with { LogoPath = path }, cancellationToken);
        }
        catch
        {
            await files.DeleteAsync(path, CancellationToken.None);
            throw;
        }

        if (current.LogoPath is { } previous)
        {
            await files.DeleteAsync(previous, cancellationToken);
        }

        return saved;
    }

    public async Task<BusinessSettings> RemoveAsync(CancellationToken cancellationToken = default)
    {
        var current = await settings.GetAsync<BusinessSettings>(cancellationToken);
        if (current.LogoPath is not { } previous)
        {
            return current;
        }

        var saved = await settings.ReplaceAsync(current with { LogoPath = null }, cancellationToken);
        await files.DeleteAsync(previous, cancellationToken);
        return saved;
    }
}
