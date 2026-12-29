namespace MediCore.Application.Common.Security;

/// <summary>
/// The mark on a session that began with the password alone where an authenticator would have been asked for
/// (AuthenticatorOptions switched off). It is in the session's own tokens: a claim in the access token, and the
/// start of the refresh token, whose hash covers it, so nobody can take it off. Such a session ends when the
/// authenticator is switched on again; until then it is like any other.
/// </summary>
public static class PasswordOnlySession
{
    public const string Claim = "pwd_only";

    private const string Mark = "pwd.";

    public static string MarkRefreshToken(string token) => Mark + token;

    public static bool Began(string refreshToken) => refreshToken.StartsWith(Mark, StringComparison.Ordinal);
}
