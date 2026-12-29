using MediCore.Domain.Common;

namespace MediCore.Domain.Settings;

/// <summary>
/// One row per settings group; <see cref="Value"/> is the group serialized as JSON. Changes are
/// audited explicitly as <c>SettingsChanged</c> with the parsed old/new group (a raw JSON-string
/// diff would be unreadable).
/// </summary>
public class Setting : IHasRowVersion
{
    public const int KeyMaxLength = 100;

    private Setting()
    {
    }

    public Setting(string key, string value, DateTime updatedAt, int? updatedBy)
    {
        Key = key;
        Value = value;
        UpdatedAt = updatedAt;
        UpdatedBy = updatedBy;
    }

    public string Key { get; private set; } = null!;
    public string Value { get; private set; } = null!;
    public DateTime UpdatedAt { get; private set; }
    public int? UpdatedBy { get; private set; }
    public byte[] RowVersion { get; private set; } = [];

    public void SetValue(string value, DateTime updatedAt, int? updatedBy)
    {
        Value = value;
        UpdatedAt = updatedAt;
        UpdatedBy = updatedBy;
    }
}

/// <summary>Per-user (or, with a null user, system-default) UI preferences: grid column settings, favorites…</summary>
public class UserPreference : Entity<int>
{
    public const int KeyMaxLength = 200;

    private UserPreference()
    {
    }

    public UserPreference(int? userId, string key, string value, DateTime updatedAt)
    {
        UserId = userId;
        Key = key;
        Value = value;
        UpdatedAt = updatedAt;
    }

    /// <summary>Null = the system default for <see cref="Key"/>, set by an admin.</summary>
    public int? UserId { get; private set; }

    public string Key { get; private set; } = null!;
    public string Value { get; private set; } = null!;
    public DateTime UpdatedAt { get; private set; }

    public void SetValue(string value, DateTime updatedAt)
    {
        Value = value;
        UpdatedAt = updatedAt;
    }
}
