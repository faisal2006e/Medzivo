using System.Security.Cryptography;
using System.Text;
using MediCore.Application.Common.Abstractions;
using Isopoh.Cryptography.Argon2;
using Microsoft.Extensions.Options;

namespace MediCore.Infrastructure.Identity;

public sealed class PasswordHashingOptions
{
    public const string Section = "PasswordHashing";

    /// <summary>Argon2id memory in KiB (64 MiB by default).</summary>
    public int MemoryKib { get; set; } = 65_536;

    public int Iterations { get; set; } = 3;

    public int Parallelism { get; set; } = 4;
}

/// <summary>
/// Argon2id in PHC string format (<c>$argon2id$v=19$m=65536,t=3,p=4$salt$hash</c>), ported from
/// NSS and compatible with its hashes. A hash made with weaker parameters still verifies and is
/// flagged for a silent re-hash (a gap in NSS, closed here).
/// </summary>
public sealed class Argon2PasswordHasher : IPasswordHasher
{
    private readonly PasswordHashingOptions _options;
    private readonly string _currentPrefix;
    private readonly Lazy<string> _dummyHash;

    public Argon2PasswordHasher(IOptions<PasswordHashingOptions> options)
    {
        _options = options.Value;
        _currentPrefix = $"$argon2id$v=19$m={_options.MemoryKib},t={_options.Iterations},p={_options.Parallelism}$";
        _dummyHash = new Lazy<string>(() => Hash("timing-equaliser-" + Convert.ToHexString(RandomNumberGenerator.GetBytes(8))));
    }

    public string Hash(string password)
    {
        var config = new Argon2Config
        {
            Type = Argon2Type.HybridAddressing,
            Version = Argon2Version.Nineteen,
            MemoryCost = _options.MemoryKib,
            TimeCost = _options.Iterations,
            Lanes = _options.Parallelism,
            Threads = _options.Parallelism,
            Password = Encoding.UTF8.GetBytes(password),
            Salt = RandomNumberGenerator.GetBytes(16),
            HashLength = 32,
        };
        using var argon2 = new Argon2(config);
        using var hash = argon2.Hash();
        return config.EncodeString(hash.Buffer);
    }

    public PasswordCheck Verify(string password, string encodedHash)
    {
        try
        {
            if (!Argon2.Verify(encodedHash, password))
            {
                return PasswordCheck.Failed;
            }
        }
        catch (Exception ex) when (ex is FormatException or ArgumentException)
        {
            // A corrupt stored hash is a failed sign-in, not a 500.
            return PasswordCheck.Failed;
        }

        return encodedHash.StartsWith(_currentPrefix, StringComparison.Ordinal)
            ? PasswordCheck.Success
            : PasswordCheck.SuccessRehashNeeded;
    }

    public void VerifyAgainstDummy(string password) => _ = Argon2.Verify(_dummyHash.Value, password);
}
