using System.Security.Cryptography;

namespace MediCore.Application.Common.Security;

/// <summary>
/// Passwords handed to a person once — a new clinic's Super Admin, a new platform user — and
/// changed at their first sign-in. Easy to read out (no 0/O or 1/l/I), with every kind of
/// character any password policy asks for.
/// </summary>
public static class OneTimePasswords
{
    private const string Upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    private const string Lower = "abcdefghijkmnopqrstuvwxyz";
    private const string Digits = "23456789";
    private const string Symbols = "!#%*+-=?@_";

    public static string New(int length = 16)
    {
        const string all = Upper + Lower + Digits + Symbols;
        while (true)
        {
            var chars = new char[length];
            for (var i = 0; i < length; i++)
            {
                chars[i] = all[RandomNumberGenerator.GetInt32(all.Length)];
            }

            var password = new string(chars);
            if (password.Any(c => Upper.Contains(c, StringComparison.Ordinal))
                && password.Any(c => Lower.Contains(c, StringComparison.Ordinal))
                && password.Any(c => Digits.Contains(c, StringComparison.Ordinal))
                && password.Any(c => Symbols.Contains(c, StringComparison.Ordinal)))
            {
                return password;
            }
        }
    }
}
