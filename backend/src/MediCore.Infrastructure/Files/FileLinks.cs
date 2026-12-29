using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using MediCore.Application.Common.Abstractions;
using MediCore.Infrastructure.Identity;
using Microsoft.Extensions.Options;

namespace MediCore.Infrastructure.Files;

/// <summary>
/// The addresses private files open at: what the link opens and until when, sealed with a key derived
/// from the signing key, and bound to the clinic it was made in. Nothing about it can be read, changed
/// or carried to another clinic.
/// </summary>
public sealed class FileLinks(IOptions<JwtOptions> jwt, ITenantContext tenant, TimeProvider time) : IFileLinks
{
    private const int NonceSize = 12;
    private const int TagSize = 16;

    public string Url(FileLink link)
    {
        var payload = Encoding.UTF8.GetBytes(string.Create(CultureInfo.InvariantCulture, $"{(int)link.Kind}|{link.Id}|{link.UserId}|{link.PatientId}|{link.ExpiresAt.Ticks}"));
        var token = new byte[NonceSize + TagSize + payload.Length];
        var nonce = token.AsSpan(0, NonceSize);
        RandomNumberGenerator.Fill(nonce);
        using var cipher = new AesGcm(Key(), TagSize);
        cipher.Encrypt(nonce, payload, token.AsSpan(NonceSize + TagSize), token.AsSpan(NonceSize, TagSize), Clinic());
        return "/api/files/" + Convert.ToHexStringLower(token);
    }

    public FileLink? Open(string token)
    {
        byte[] bytes;
        try
        {
            bytes = Convert.FromHexString(token);
        }
        catch (FormatException)
        {
            return null;
        }

        if (bytes.Length <= NonceSize + TagSize)
        {
            return null;
        }

        var payload = new byte[bytes.Length - NonceSize - TagSize];
        try
        {
            using var cipher = new AesGcm(Key(), TagSize);
            cipher.Decrypt(bytes.AsSpan(0, NonceSize), bytes.AsSpan(NonceSize + TagSize), bytes.AsSpan(NonceSize, TagSize), payload, Clinic());
        }
        catch (CryptographicException)
        {
            return null;
        }

        static int? Optional(string part) => part.Length == 0 ? null : int.Parse(part, CultureInfo.InvariantCulture);
        var parts = Encoding.UTF8.GetString(payload).Split('|');
        var expires = new DateTime(long.Parse(parts[4], CultureInfo.InvariantCulture), DateTimeKind.Utc);
        return expires <= time.GetUtcNow().UtcDateTime
            ? null
            : new FileLink((LinkedFile)int.Parse(parts[0], CultureInfo.InvariantCulture), int.Parse(parts[1], CultureInfo.InvariantCulture), Optional(parts[2]), Optional(parts[3]), expires);
    }

    private byte[] Clinic() => Encoding.UTF8.GetBytes(tenant.Scope);

    private byte[] Key() => HKDF.DeriveKey(HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(jwt.Value.SigningKey), 32, info: "medicore-file-links"u8.ToArray());
}
