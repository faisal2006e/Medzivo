using System.Diagnostics.CodeAnalysis;
using System.Globalization;
using System.Text.RegularExpressions;

namespace MediCore.Application.Common.Files;

/// <summary>Where a file is kept (docs/26 §3).</summary>
public enum FilePlace : byte
{
    /// <summary>On this server's disk — every file before storage was set up.</summary>
    Server = 0,

    /// <summary>In one of the platform's storage connectors.</summary>
    Connector = 1,

    /// <summary>In the clinic's own bucket.</summary>
    ClinicStore = 2,
}

/// <summary>Who may reach a file: anyone at the clinic's address (the logo), or only through the API (a patient's document).</summary>
public enum FileVisibility : byte
{
    Public = 0,
    Private = 1,
}

/// <summary>
/// How a stored file is written down (docs/26 §3), in the column that holds it — a product's image,
/// the logo, a patient's document — and after <c>/media/</c> in its address:
/// <list type="bullet">
/// <item><c>products/{name}</c> — on this server;</item>
/// <item><c>_c3/products/{name}</c> — in storage connector 3;</item>
/// <item><c>_s1/products/{name}</c> — in the clinic's own bucket 1.</item>
/// </list>
/// So every file says where it was written, and is always read from there: a new default connector,
/// or a clinic's own bucket, changes where new files go and never where old ones are found. A
/// reference is only ever built here, from parts checked here — nothing from a request reaches a key.
/// </summary>
public readonly partial record struct FileReference(FilePlace Place, int PlaceId, string Folder, string Name)
{
    public const int MaxLength = 128;

    /// <summary>
    /// What a reference to a file kept in storage starts with; one on this server never does.
    /// </summary>
    public static readonly string StoredElsewhere = "_";

    /// <summary>The folder and name, as they were written on the server: <c>products/{name}</c>.</summary>
    public string RelativePath => $"{Folder}/{Name}";

    public static FileReference OnServer(string folder, string name) => Checked(FilePlace.Server, 0, folder, name);

    public static FileReference At(FilePlace place, int placeId, string folder, string name) => Checked(place, placeId, folder, name);

    /// <summary>The same file, written down as kept somewhere else.</summary>
    public FileReference MovedTo(FilePlace place, int placeId) => Checked(place, placeId, Folder, Name);

    /// <summary>
    /// The object's key: <paramref name="prefix"/>, then <c>media</c> or <c>private</c>, then the folder
    /// and name — <c>customers/demo/media/products/{name}</c>. The visibility is part of the key, so a
    /// public address can never be made to name a private file.
    /// </summary>
    public string ObjectKey(string prefix, FileVisibility visibility)
    {
        var area = visibility == FileVisibility.Public ? "media" : "private";
        return prefix.Length == 0 ? $"{area}/{Folder}/{Name}" : $"{prefix}/{area}/{Folder}/{Name}";
    }

    public override string ToString() => Place switch
    {
        FilePlace.Connector => string.Create(CultureInfo.InvariantCulture, $"_c{PlaceId}/{Folder}/{Name}"),
        FilePlace.ClinicStore => string.Create(CultureInfo.InvariantCulture, $"_s{PlaceId}/{Folder}/{Name}"),
        _ => RelativePath,
    };

    public static bool TryParse([NotNullWhen(true)] string? value, out FileReference reference)
    {
        reference = default;
        if (value is null || value.Length > MaxLength || Pattern().Match(value) is not { Success: true } match)
        {
            return false;
        }

        var place = match.Groups["place"].Value switch
        {
            "c" => FilePlace.Connector,
            "s" => FilePlace.ClinicStore,
            _ => FilePlace.Server,
        };
        var id = 0;
        if (place != FilePlace.Server && !int.TryParse(match.Groups["id"].Value, NumberStyles.None, CultureInfo.InvariantCulture, out id))
        {
            return false;
        }

        reference = new FileReference(place, id, match.Groups["folder"].Value, match.Groups["name"].Value);
        return true;
    }

    /// <summary>A new file's name: random, so it is never guessed from the product and never collides with a cached one.</summary>
    public static string NewName(string extension) => $"{Guid.NewGuid():N}{extension.ToLowerInvariant()}";

    public static bool IsFolder(string folder) => FolderPattern().IsMatch(folder);

    public static bool IsExtension(string extension) => ExtensionPattern().IsMatch(extension);

    private static FileReference Checked(FilePlace place, int placeId, string folder, string name)
    {
        if (!FolderPattern().IsMatch(folder))
        {
            throw new ArgumentException($"'{folder}' is not a valid storage folder.", nameof(folder));
        }

        if (!NamePattern().IsMatch(name))
        {
            throw new ArgumentException($"'{name}' is not a valid stored file name.", nameof(name));
        }

        if (place != FilePlace.Server && placeId <= 0)
        {
            throw new ArgumentOutOfRangeException(nameof(placeId), "A connector or a clinic's bucket has an id.");
        }

        return new FileReference(place, place == FilePlace.Server ? 0 : placeId, folder, name);
    }

    [GeneratedRegex(@"^(?:_(?<place>[cs])(?<id>[1-9][0-9]{0,9})/)?(?<folder>[a-z0-9-]{1,40})/(?<name>[a-z0-9]{1,64}\.[a-z0-9]{1,8})$")]
    private static partial Regex Pattern();

    [GeneratedRegex("^[a-z0-9-]{1,40}$")]
    private static partial Regex FolderPattern();

    [GeneratedRegex(@"^[a-z0-9]{1,64}\.[a-z0-9]{1,8}$")]
    private static partial Regex NamePattern();

    [GeneratedRegex(@"^\.[a-zA-Z0-9]{1,8}$")]
    private static partial Regex ExtensionPattern();
}
