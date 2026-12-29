using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using MediCore.Application.Common.Abstractions;
using MediCore.Application.Common.Security;
using MediCore.Application.Features.Platform;
using MediCore.Domain.Platform;
using MediCore.Infrastructure.Platform;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.JsonWebTokens;
using Microsoft.IdentityModel.Tokens;

namespace MediCore.Infrastructure.Identity;

/// <summary>Claim names in the admin portal's tokens.</summary>
public static class PlatformClaims
{
    public const string Subject = JwtRegisteredClaimNames.Sub;
    public const string Email = "email";
    public const string SecurityStamp = "stamp";
    public const string Session = JwtRegisteredClaimNames.Sid;
    public const string Purpose = "purpose";

    /// <summary>The clinic an ordinary access token belongs to (docs/20 §4); portal tokens never have one.</summary>
    public const string Clinic = "tid";
}

/// <summary>
/// The admin portal's tokens (docs/20 §8): signed with the same key as the clinics', but for their
/// own audience — so a clinic refuses them, and the portal refuses a clinic's.
/// </summary>
public sealed class PlatformTokenService(IOptions<JwtOptions> jwtOptions, IOptions<PlatformOptions> platformOptions, TimeProvider time) : IPlatformTokenService
{
    private static readonly TimeSpan StepLifetime = TimeSpan.FromMinutes(5);
    private readonly JwtOptions _jwt = jwtOptions.Value;
    private readonly JsonWebTokenHandler _handler = new();

    public string Audience => platformOptions.Value.Audience;

    public string StepAudience => platformOptions.Value.Audience + "-step";

    public TimeSpan SessionMaxAge => TimeSpan.FromDays(_jwt.SessionMaxDays);

    public AccessToken CreateAccessToken(PlatformUser user, Guid sessionId, DateTime utcNow, bool passwordOnly)
    {
        var expires = utcNow.AddMinutes(_jwt.AccessTokenMinutes);
        var claims = new Dictionary<string, object>
        {
            [PlatformClaims.Subject] = user.Id.ToString(CultureInfo.InvariantCulture),
            [PlatformClaims.Email] = user.Email,
            [PlatformClaims.SecurityStamp] = user.SecurityStamp,
            [PlatformClaims.Session] = sessionId.ToString("N"),
        };
        if (passwordOnly)
        {
            claims[PasswordOnlySession.Claim] = "1";
        }

        var token = _handler.CreateToken(new SecurityTokenDescriptor
        {
            Issuer = _jwt.Issuer,
            Audience = Audience,
            IssuedAt = utcNow,
            NotBefore = utcNow,
            Expires = expires,
            Claims = claims,
            SigningCredentials = new SigningCredentials(_jwt.Key(), SecurityAlgorithms.HmacSha256),
        });
        return new AccessToken(token, expires);
    }

    public IssuedRefreshToken CreateRefreshToken(DateTime utcNow, DateTime sessionStartedAt, bool passwordOnly)
    {
        var token = Base64UrlEncoder.Encode(RandomNumberGenerator.GetBytes(32));
        if (passwordOnly)
        {
            token = PasswordOnlySession.MarkRefreshToken(token);
        }

        var sliding = utcNow.AddDays(_jwt.RefreshTokenDays);
        var absolute = sessionStartedAt.AddDays(_jwt.SessionMaxDays);
        return new IssuedRefreshToken(token, HashRefreshToken(token), sliding < absolute ? sliding : absolute);
    }

    public string HashRefreshToken(string token) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    public string CreateStepToken(PlatformUser user, string purpose, DateTime utcNow) =>
        _handler.CreateToken(new SecurityTokenDescriptor
        {
            Issuer = _jwt.Issuer,
            Audience = StepAudience,
            IssuedAt = utcNow,
            NotBefore = utcNow,
            Expires = utcNow.Add(StepLifetime),
            Claims = new Dictionary<string, object>
            {
                [PlatformClaims.Subject] = user.Id.ToString(CultureInfo.InvariantCulture),
                [PlatformClaims.SecurityStamp] = user.SecurityStamp,
                [PlatformClaims.Purpose] = purpose,
            },
            SigningCredentials = new SigningCredentials(_jwt.Key(), SecurityAlgorithms.HmacSha256),
        });

    public (int UserId, string Stamp)? ReadStepToken(string token, string purpose)
    {
        var result = _handler.ValidateTokenAsync(token, new TokenValidationParameters
        {
            ValidIssuer = _jwt.Issuer,
            ValidAudience = StepAudience,
            IssuerSigningKey = _jwt.Key(),
            ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
            ClockSkew = TimeSpan.Zero,
            LifetimeValidator = (notBefore, expires, _, _) =>
            {
                var now = time.GetUtcNow().UtcDateTime;
                return (notBefore is null || notBefore <= now) && expires > now;
            },
        }).GetAwaiter().GetResult();

        if (!result.IsValid
            || !result.Claims.TryGetValue(PlatformClaims.Purpose, out var tokenPurpose) || !Equals(tokenPurpose, purpose)
            || !result.Claims.TryGetValue(PlatformClaims.Subject, out var subject) || !int.TryParse(subject?.ToString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out var userId)
            || !result.Claims.TryGetValue(PlatformClaims.SecurityStamp, out var stamp) || stamp is null)
        {
            return null;
        }

        return (userId, stamp.ToString()!);
    }
}

/// <summary>
/// Authenticator apps (RFC 6238, HMAC-SHA1, 6 digits, 30-second steps, one step of drift). The
/// secret is stored encrypted with AES-256-GCM under a key derived from the signing key (HKDF,
/// its own label), so a copy of the database alone does not give it away.
/// </summary>
public sealed class AuthenticatorService(IOptions<JwtOptions> jwtOptions) : IAuthenticatorService
{
    public const int Digits = 6;
    public const int StepSeconds = 30;
    private const string Base32Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    private readonly byte[] _key = HKDF.DeriveKey(HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(jwtOptions.Value.SigningKey), 32, info: Encoding.UTF8.GetBytes("medicore-authenticator-secret-v1"));

    public string NewSecret() => Base32Encode(RandomNumberGenerator.GetBytes(20));

    public string Protect(string secret)
    {
        var plain = Encoding.UTF8.GetBytes(secret);
        var nonce = RandomNumberGenerator.GetBytes(12);
        var cipher = new byte[plain.Length];
        var tag = new byte[16];
        using (var aes = new AesGcm(_key, tag.Length))
        {
            aes.Encrypt(nonce, plain, cipher, tag);
        }

        return Convert.ToBase64String([.. nonce, .. cipher, .. tag]);
    }

    public string Unprotect(string protectedSecret)
    {
        var all = Convert.FromBase64String(protectedSecret);
        var nonce = all.AsSpan(0, 12);
        var tag = all.AsSpan(all.Length - 16);
        var cipher = all.AsSpan(12, all.Length - 28);
        var plain = new byte[cipher.Length];
        using (var aes = new AesGcm(_key, 16))
        {
            aes.Decrypt(nonce, cipher, tag, plain);
        }

        return Encoding.UTF8.GetString(plain);
    }

    public long? Verify(string secret, string code, DateTime utcNow, long lastStep)
    {
        if (code.Length != Digits || !code.All(char.IsAsciiDigit))
        {
            return null;
        }

        var key = Base32Decode(secret);
        var step = new DateTimeOffset(DateTime.SpecifyKind(utcNow, DateTimeKind.Utc)).ToUnixTimeSeconds() / StepSeconds;
        for (var drift = -1; drift <= 1; drift++)
        {
            var candidate = step + drift;
            if (candidate > lastStep && CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(Code(key, candidate)), Encoding.ASCII.GetBytes(code)))
            {
                return candidate;
            }
        }

        return null;
    }

    public string OtpAuthUri(string secret, string accountName) =>
        $"otpauth://totp/Medzivo:{Uri.EscapeDataString(accountName)}?secret={secret}&issuer=Medzivo&algorithm=SHA1&digits={Digits}&period={StepSeconds}";

    /// <summary>The code for one time step (RFC 4226 dynamic truncation).</summary>
    public static string Code(byte[] key, long step)
    {
        Span<byte> counter = stackalloc byte[8];
        System.Buffers.Binary.BinaryPrimitives.WriteInt64BigEndian(counter, step);
        Span<byte> hash = stackalloc byte[20];
#pragma warning disable CA5350 // RFC 6238 authenticators use HMAC-SHA1; its security does not rest on SHA-1's collision resistance.
        HMACSHA1.HashData(key, counter, hash);
#pragma warning restore CA5350
        var offset = hash[^1] & 0x0F;
        var binary = ((hash[offset] & 0x7F) << 24) | (hash[offset + 1] << 16) | (hash[offset + 2] << 8) | hash[offset + 3];
        return (binary % 1_000_000).ToString("D6", CultureInfo.InvariantCulture);
    }

    public static string Base32Encode(ReadOnlySpan<byte> data)
    {
        var output = new StringBuilder((data.Length * 8 + 4) / 5);
        int buffer = 0, bits = 0;
        foreach (var b in data)
        {
            buffer = (buffer << 8) | b;
            bits += 8;
            while (bits >= 5)
            {
                output.Append(Base32Alphabet[(buffer >> (bits - 5)) & 31]);
                bits -= 5;
            }
        }

        if (bits > 0)
        {
            output.Append(Base32Alphabet[(buffer << (5 - bits)) & 31]);
        }

        return output.ToString();
    }

    public static byte[] Base32Decode(string text)
    {
        var clean = text.TrimEnd('=').ToUpperInvariant();
        var output = new List<byte>(clean.Length * 5 / 8);
        int buffer = 0, bits = 0;
        foreach (var c in clean)
        {
            var value = Base32Alphabet.IndexOf(c, StringComparison.Ordinal);
            if (value < 0)
            {
                throw new FormatException("Not a Base32 secret.");
            }

            buffer = (buffer << 5) | value;
            bits += 5;
            if (bits >= 8)
            {
                output.Add((byte)((buffer >> (bits - 8)) & 0xFF));
                bits -= 8;
            }
        }

        return [.. output];
    }
}

/// <summary>A platform user's standing and sessions, checked on every portal request; cached briefly.</summary>
public sealed class PlatformSessions(PlatformDbContext db, IMemoryCache cache, TimeProvider time) : IPlatformSessions
{
    private static readonly TimeSpan UserLifetime = TimeSpan.FromMinutes(1);
    private static readonly TimeSpan SessionLifetime = TimeSpan.FromSeconds(30);

    public async Task<PlatformUserState?> GetUserAsync(int userId, CancellationToken cancellationToken = default)
    {
        if (cache.TryGetValue(UserKey(userId), out PlatformUserState? cached) && cached is not null)
        {
            return cached;
        }

        var state = await db.PlatformUsers.AsNoTracking()
            .Where(u => u.Id == userId)
            .Select(u => new PlatformUserState(u.Id, u.Email, u.IsActive, u.SecurityStamp, u.MustChangePassword))
            .SingleOrDefaultAsync(cancellationToken);
        if (state is not null)
        {
            cache.Set(UserKey(userId), state, UserLifetime);
        }

        return state;
    }

    public async Task<bool> IsSessionActiveAsync(Guid sessionId, CancellationToken cancellationToken = default)
    {
        if (cache.TryGetValue(SessionKey(sessionId), out bool cached))
        {
            return cached;
        }

        var now = time.GetUtcNow().UtcDateTime;
        var active = await db.PlatformRefreshTokens.AsNoTracking().AnyAsync(t => t.FamilyId == sessionId && t.RevokedAt == null && t.ExpiresAt > now, cancellationToken);
        cache.Set(SessionKey(sessionId), active, SessionLifetime);
        return active;
    }

    public void Forget(int userId, Guid? sessionId = null)
    {
        cache.Remove(UserKey(userId));
        if (sessionId is { } id)
        {
            cache.Remove(SessionKey(id));
        }
    }

    private static string UserKey(int userId) => $"platform:user:{userId}";

    private static string SessionKey(Guid sessionId) => $"platform:session:{sessionId:N}";
}
