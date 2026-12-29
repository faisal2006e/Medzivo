using MediCore.Application.Common.Abstractions;
using Microsoft.Extensions.Hosting;

namespace MediCore.Infrastructure.Files;

public sealed class FileStorageOptions
{
    public const string Section = "Storage";

    /// <summary>
    /// Folder for uploaded media on this server (absolute, or relative to the content root): where
    /// letter-pad pictures and the logo are kept until storage is set up (docs/26), and served from under
    /// /media. Back it up with the database.
    /// </summary>
    public string Root { get; set; } = "App_Data/media";

    /// <summary>
    /// Folder for files only the API hands out (patients' photos and documents) on this server. Never inside
    /// <see cref="Root"/>. Back it up with the database.
    /// </summary>
    public string PrivateRoot { get; set; } = "App_Data/private";

    /// <summary>Whether this process moves files kept on this server to storage once it is set up (docs/26 §4).</summary>
    public bool MoveJob { get; set; } = true;
}

/// <summary>This server's disk, for the files kept on it (docs/26 §3): each clinic in a folder of its own.</summary>
internal static class LocalFiles
{
    public static string Resolve(string configured, IHostEnvironment? environment) =>
        Path.GetFullPath(Path.Combine(environment?.ContentRootPath ?? AppContext.BaseDirectory, configured));

    /// <summary>One clinic per installation: the folder itself; many: the clinic's own subfolder, and nothing without a clinic.</summary>
    public static string ForClinic(string root, ITenantContext tenant) =>
        !tenant.IsMultiTenant ? root
        : tenant.Clinic is { } clinic ? Path.Combine(root, clinic.Code)
        : throw new InvalidOperationException("Files belong to a clinic, and this request has none.");

    /// <summary>Writes a new file; the folder and name have been checked by FileReference.</summary>
    public static async Task WriteAsync(string root, string folder, string name, Stream content, CancellationToken cancellationToken)
    {
        var directory = Path.Combine(root, folder);
        Directory.CreateDirectory(directory);
        await using var file = new FileStream(Path.Combine(directory, name), FileMode.CreateNew, FileAccess.Write, FileShare.None, 81_920, useAsync: true);
        await content.CopyToAsync(file, cancellationToken);
    }

    public static void Delete(string root, string relativePath)
    {
        if (FullPath(root, relativePath) is { } fullPath && File.Exists(fullPath))
        {
            File.Delete(fullPath);
        }
    }

    /// <summary>The file's full path when it lies under <paramref name="root"/>; null for anything that escapes it.</summary>
    public static string? FullPath(string root, string relativePath)
    {
        var fullPath = Path.GetFullPath(Path.Combine(root, relativePath));
        return IsInside(fullPath, root) ? fullPath : null;
    }

    public static bool IsInside(string path, string root) =>
        path.StartsWith(root.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)
        || string.Equals(path.TrimEnd(Path.DirectorySeparatorChar), root.TrimEnd(Path.DirectorySeparatorChar), StringComparison.OrdinalIgnoreCase);

    /// <summary>Whether a clinic keeps any file in <paramref name="folder"/> on this server.</summary>
    public static bool HasFiles(string folder) =>
        Directory.Exists(folder) && Directory.EnumerateFiles(folder, "*", SearchOption.AllDirectories).Any();
}
